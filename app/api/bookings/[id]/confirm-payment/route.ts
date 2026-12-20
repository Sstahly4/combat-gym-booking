import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { stripe } from '@/lib/stripe'
import type Stripe from 'stripe'
import { notifyAuthorizedBooking } from '@/lib/bookings/notify-authorized-booking'
import {
  AWAITING_GYM_STATUS,
  needsManualGymContact,
  type FulfillmentGym,
} from '@/lib/bookings/manual-gym-fulfillment'
import { buildBookingStatusUpdate } from '@/lib/bookings/booking-lifecycle'
import { provisionGuestAccountFromBooking } from '@/lib/auth/provision-guest-account-from-booking'
import {
  BOOKING_DATES_EXPIRED_ERROR,
  isBookingStartDateInPast,
} from '@/lib/booking/validate-booking-dates'

async function tryProvisionGuestAccount(bookingId: string, appOrigin: string) {
  try {
    const result = await provisionGuestAccountFromBooking({ bookingId, appOrigin })
    console.log('[confirm-payment] guest account provision:', result)
  } catch (err) {
    console.error('[confirm-payment] guest account provision failed (non-fatal)', err)
  }
}

/**
 * Called after payment is authorized (not captured yet)
 * Updates booking status and sends notifications
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabase = await createClient()
    const bookingId = params.id
    const body = await request.json()
    const { payment_intent } = body

    // Get booking
    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .single()

    if (bookingError || !booking) {
      console.error('Booking not found:', bookingError)
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    if (typeof payment_intent !== 'string' || !payment_intent) {
      return NextResponse.json({ error: 'Payment intent is required' }, { status: 400 })
    }

    if (booking.stripe_payment_intent_id && booking.stripe_payment_intent_id !== payment_intent) {
      return NextResponse.json({ error: 'Invalid payment intent' }, { status: 400 })
    }

    // Idempotency: if already confirmed/paid, don't re-send notifications.
    if (['confirmed', 'paid', AWAITING_GYM_STATUS].includes(booking.status)) {
      console.log(`Booking already ${booking.status} - skipping notify`)
      if (booking.stripe_payment_intent_id === payment_intent) {
        await tryProvisionGuestAccount(bookingId, request.nextUrl.origin)
      }
      return NextResponse.json({ success: true, already_confirmed: true })
    }

    if (booking.status !== 'pending') {
      return NextResponse.json({ error: 'Booking is not in a payable state' }, { status: 400 })
    }

    if (isBookingStartDateInPast(booking.start_date)) {
      return NextResponse.json({ error: BOOKING_DATES_EXPIRED_ERROR }, { status: 410 })
    }

    if (!stripe) return NextResponse.json({ error: 'Payment system is not configured' }, { status: 503 })
    let pi: Stripe.PaymentIntent
    try {
      pi = await stripe.paymentIntents.retrieve(payment_intent)
    } catch (stripeErr) {
      console.error('Stripe PaymentIntent lookup failed:', stripeErr)
      return NextResponse.json({ error: 'Payment verification failed — please try again or contact support.' }, { status: 400 })
    }

    if (pi.status !== 'requires_capture' && pi.status !== 'succeeded') {
      return NextResponse.json(
        { error: `Payment not authorized (status: ${pi.status}). Please complete the payment form.` },
        { status: 400 }
      )
    }

    // Older intents can lack metadata, but must already be linked to this booking.
    if (
      (pi.metadata?.booking_id && pi.metadata.booking_id !== bookingId) ||
      (!booking.stripe_payment_intent_id && pi.metadata?.booking_id !== bookingId) ||
      pi.amount !== Math.round(booking.total_price * 100)
    ) {
      return NextResponse.json({ error: 'Invalid payment intent for this booking' }, { status: 400 })
    }

    // Atomically leave checkout so only ONE request wins when
    // both the payment page and the success page call confirm-payment in parallel
    // (each would otherwise pass the stale "pending" check above and notify twice).
    // Guest bookings have no user_id for the customer UPDATE policy to match.
    // Use the service role only once Stripe confirms the authorization belongs here.
    const admin = createAdminClient()
    const writer = booking.user_id ? supabase : admin
    let status = 'confirmed'
    if (pi.status === 'requires_capture') {
      const { data: gym, error: gymError } = await admin.from('gyms').select(`
        owner_id, is_pre_listed, owner:profiles!gyms_owner_id_fkey(role, placeholder_account, claim_password_set)
      `).eq('id', booking.gym_id).single()
      if (gymError || !gym) {
        return NextResponse.json({ error: 'Could not load the gym. Please retry to finish the booking.' }, { status: 500 })
      }
      if (needsManualGymContact(gym as unknown as FulfillmentGym)) status = AWAITING_GYM_STATUS
    }

    let update = writer
      .from('bookings')
      .update({
        ...buildBookingStatusUpdate(status),
        stripe_payment_intent_id: payment_intent,
      })
      .eq('id', bookingId)
      .eq('status', 'pending')
      .eq('total_price', booking.total_price)
    update = booking.stripe_payment_intent_id
      ? update.eq('stripe_payment_intent_id', payment_intent)
      : update.is('stripe_payment_intent_id', null)
    const { data: transitioned, error: updateError } = await update.select('id').maybeSingle()

    if (updateError) {
      console.error('Error updating booking status:', updateError)
      return NextResponse.json({ error: 'Failed to update booking' }, { status: 500 })
    }

    if (!transitioned) {
      const { data: fresh } = await writer
        .from('bookings')
        .select('status, stripe_payment_intent_id')
        .eq('id', bookingId)
        .maybeSingle()

      const piOk =
        !fresh?.stripe_payment_intent_id || fresh.stripe_payment_intent_id === payment_intent
      if (fresh && ['confirmed', 'paid', AWAITING_GYM_STATUS].includes(fresh.status) && piOk) {
        console.log('Booking already confirmed by concurrent request — skipping notify')
        await tryProvisionGuestAccount(bookingId, request.nextUrl.origin)
        return NextResponse.json({ success: true, already_confirmed: true })
      }

      console.warn('Atomic confirm had no row; unexpected state', fresh)
      return NextResponse.json({ error: 'Could not confirm booking' }, { status: 409 })
    }

    console.log('Booking status updated after card authorization', bookingId, status)

    if (pi.status === 'requires_capture') {
      let card: Stripe.PaymentMethod.Card | undefined
      if (typeof pi.payment_method === 'string') {
        try {
          card = (await stripe.paymentMethods.retrieve(pi.payment_method)).card
        } catch {
          // Card metadata is optional; the verification above is what matters.
        }
      }
      try {
        await notifyAuthorizedBooking({
          bookingId,
          appOrigin: request.nextUrl.origin,
          paymentIntentId: pi.id,
          cardLast4: card?.last4,
          cardBrand: card?.brand,
        })
      } catch (error) {
        console.error('[confirm-payment] booking notifications failed', bookingId, error)
      }
    }

    await tryProvisionGuestAccount(bookingId, request.nextUrl.origin)

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Error confirming payment:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to confirm payment' },
      { status: 500 }
    )
  }
}
