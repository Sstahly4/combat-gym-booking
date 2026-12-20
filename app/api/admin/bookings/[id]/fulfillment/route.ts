import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/require-admin'
import { PLATFORM_COMMISSION_RATE } from '@/lib/affiliates/constants'
import { isBookingStartDateInPast } from '@/lib/booking/validate-booking-dates'
import {
  AWAITING_GYM_STATUS,
  canContactGymForBooking,
  canRecordGymConfirmation,
  gymWhatsAppNumber,
  hasConfiguredGymPayout,
  needsManualGymContact,
  type FulfillmentGym,
} from '@/lib/bookings/manual-gym-fulfillment'
import { buildBookingStatusUpdate } from '@/lib/bookings/booking-lifecycle'
import { sendGymDatesConfirmedEmail } from '@/lib/email'
import { stripe } from '@/lib/stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { mintGymBookingResponseLink } from '@/lib/bookings/gym-booking-response'

async function loadBooking(id: string) {
  const db = createAdminClient()
  const { data: booking, error } = await db
    .from('bookings')
    .select(`
      *,
      gym:gyms(*, owner:profiles!gyms_owner_id_fkey(role, placeholder_account, claim_password_set)),
      package:packages(*),
      variant:package_variants(*)
    `)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  const gym = booking?.gym as (FulfillmentGym & { name: string; country?: string | null }) | null | undefined
  return { db, booking, gym }
}

async function readStripeStatus(intentId: string | null) {
  if (!intentId || !stripe) return null
  try {
    return (await stripe.paymentIntents.retrieve(intentId)).status
  } catch {
    return null
  }
}

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.response
  try {
    const { db, booking, gym } = await loadBooking(params.id)
    if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })

    const manualGym = !!gym && (booking.status === AWAITING_GYM_STATUS || needsManualGymContact(gym))
    const currentDates = !isBookingStartDateInPast(booking.start_date)
    const paid = ['paid', 'completed'].includes(booking.status)
    const awaitingGym = manualGym && !booking.gym_confirmed_at && (currentDates || paid)
    const stripeStatus = awaitingGym && !paid
      ? await readStripeStatus(booking.stripe_payment_intent_id)
      : null
    const canConfirmGym = awaitingGym && canRecordGymConfirmation(booking.status, stripeStatus)
    const canContactGym = manualGym && canContactGymForBooking(booking.status, booking.gym_confirmed_at)
    let responseUrl: string | null = null
    if (canContactGym) {
      try {
        responseUrl = (await mintGymBookingResponseLink(db, booking.id, request.nextUrl.origin))?.url ?? null
      } catch (error) {
        console.warn('[admin booking fulfillment] response link failed', error)
      }
    }
    return NextResponse.json({
      ...booking,
      fulfillment: {
        manualGym,
        canConfirmGym,
        canContactGym,
        responseUrl,
        stripeStatus,
        // A claimed gym can still need a manual payout; don't record one when a payout rail is ready.
        manualPayout: !!gym && !hasConfiguredGymPayout(gym),
        feeRate: PLATFORM_COMMISSION_RATE,
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[admin booking fulfillment] lookup failed', error)
    return NextResponse.json({ error: 'Could not load booking details' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null)
  const action = body?.action
  if (action !== 'confirm_gym' && action !== 'record_payout' && action !== 'save_gym_phone') {
    return NextResponse.json({ error: 'Unknown booking action' }, { status: 400 })
  }

  try {
    const { db, booking, gym } = await loadBooking(params.id)
    if (!booking || !gym) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    const now = new Date().toISOString()

    if (action === 'record_payout') {
      if (booking.platform_paid_out_at) return NextResponse.json({ success: true })
      if (
        hasConfiguredGymPayout(gym) ||
        !['paid', 'completed'].includes(booking.status) ||
        (needsManualGymContact(gym) && !booking.gym_confirmed_at)
      ) {
        return NextResponse.json({ error: 'Manual payout cannot be recorded for this booking yet.' }, { status: 409 })
      }
      const { data: updated, error } = await db.from('bookings')
        .update({ platform_paid_out_at: now, updated_at: now })
        .eq('id', booking.id)
        .in('status', ['paid', 'completed'])
        .is('platform_paid_out_at', null)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!updated) return NextResponse.json({ error: 'Booking changed. Refresh and review it first.' }, { status: 409 })
      return NextResponse.json({ success: true })
    }

    if (action === 'save_gym_phone') {
      const phone = gymWhatsAppNumber(typeof body?.phone === 'string' ? body.phone : '', gym.country)
      if (!phone) {
        return NextResponse.json({ error: 'Enter the gym WhatsApp number with its country code.' }, { status: 400 })
      }
      const { error } = await db.from('gyms')
        .update({ public_contact_phone: `+${phone}`, updated_at: now })
        .eq('id', booking.gym_id)
      if (error) throw error
      return NextResponse.json({ success: true, phone })
    }

    if (booking.gym_confirmed_at) return NextResponse.json({ success: true, already_confirmed: true })
    const paid = ['paid', 'completed'].includes(booking.status)
    if (
      (booking.status !== AWAITING_GYM_STATUS && !needsManualGymContact(gym)) ||
      (!paid && isBookingStartDateInPast(booking.start_date))
    ) {
      return NextResponse.json({ error: 'This booking is not awaiting manual gym confirmation.' }, { status: 409 })
    }
    const stripeStatus = ['pending', 'confirmed', AWAITING_GYM_STATUS].includes(booking.status)
      ? await readStripeStatus(booking.stripe_payment_intent_id)
      : null
    if (!canRecordGymConfirmation(booking.status, stripeStatus)) {
      return NextResponse.json({ error: 'The guest payment must be authorized or paid before confirming.' }, { status: 409 })
    }

    // Compare against the state reviewed above; only the first confirmation sends an email.
    let update = db.from('bookings')
      .update({
        ...(['pending', AWAITING_GYM_STATUS].includes(booking.status) ? buildBookingStatusUpdate('confirmed') : {}),
        gym_confirmed_at: now,
        gym_responded_at: now,
        updated_at: now,
      })
      .eq('id', booking.id)
      .eq('status', booking.status)
      .eq('start_date', booking.start_date)
      .eq('end_date', booking.end_date)
      .is('gym_confirmed_at', null)
    update = booking.stripe_payment_intent_id
      ? update.eq('stripe_payment_intent_id', booking.stripe_payment_intent_id)
      : update.is('stripe_payment_intent_id', null)
    const { data: updated, error } = await update.select('id').maybeSingle()
    if (error) throw error
    if (!updated) return NextResponse.json({ error: 'Booking changed. Refresh and review it first.' }, { status: 409 })

    const emailNeeded = !paid && !!booking.guest_email
    const emailSent = emailNeeded && await sendGymDatesConfirmedEmail({
      bookingReference: booking.booking_reference || booking.id,
      guestEmail: booking.guest_email,
      gymName: gym.name,
      startDate: booking.start_date,
      endDate: booking.end_date,
    })
    return NextResponse.json({ success: true, email_needed: emailNeeded, email_sent: emailSent })
  } catch (error) {
    console.error('[admin booking fulfillment] action failed', error)
    return NextResponse.json({ error: 'Could not update booking' }, { status: 500 })
  }
}
