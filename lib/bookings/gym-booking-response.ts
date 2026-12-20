import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { stripe } from '@/lib/stripe'
import { sendBookingRequestDeclinedEmail, sendGymDatesConfirmedEmail } from '@/lib/email'
import { runBookingPaymentCapture } from '@/lib/bookings/run-capture'
import {
  BOOKING_STATUS_CANCELLED_BY_GYM,
  buildBookingStatusUpdate,
} from '@/lib/bookings/booking-lifecycle'
import { AWAITING_GYM_STATUS, needsManualGymContact, type FulfillmentGym } from '@/lib/bookings/manual-gym-fulfillment'

export const GYM_BOOKING_RESPONSE_HOURS = 48

export function generateGymBookingTokenPlain(): string {
  return randomBytes(16).toString('base64url')
}

export function hashGymBookingToken(plain: string): string {
  const pepper = process.env.GYM_BOOKING_TOKEN_PEPPER || process.env.CLAIM_TOKEN_PEPPER || ''
  return createHash('sha256').update(`${pepper}:${plain.trim()}`).digest('hex')
}

export function gymBookingResponseUrl(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/gym-booking/${token}`
}

export function gymBookingResponseExpiry(from = new Date()): string {
  return new Date(from.getTime() + GYM_BOOKING_RESPONSE_HOURS * 60 * 60 * 1000).toISOString()
}

type BookingForResponse = {
  id: string
  status: string
  start_date: string
  end_date: string
  guest_name: string | null
  guest_email: string | null
  booking_reference: string | null
  total_price: number
  platform_fee: number
  stripe_payment_intent_id: string | null
  gym_confirmed_at: string | null
  gym_id: string
  gym: (FulfillmentGym & {
    id: string
    name: string
    country: string | null
    currency: string | null
    public_contact_phone: string | null
  }) | null
  package: { name: string } | null
  variant: { name: string } | null
}

async function loadBooking(db: SupabaseClient, bookingId: string): Promise<BookingForResponse | null> {
  const { data, error } = await db
    .from('bookings')
    .select(`
      id, status, start_date, end_date, guest_name, guest_email, booking_reference,
      total_price, platform_fee, stripe_payment_intent_id, gym_confirmed_at, gym_id,
      gym:gyms(id, name, country, currency, public_contact_phone, owner_id, is_pre_listed,
        owner:profiles!gyms_owner_id_fkey(role, placeholder_account, claim_password_set)),
      package:packages(name),
      variant:package_variants(name)
    `)
    .eq('id', bookingId)
    .maybeSingle()
  if (error) throw error
  return data as BookingForResponse | null
}

export async function mintGymBookingResponseLink(
  db: SupabaseClient,
  bookingId: string,
  origin: string,
): Promise<{ url: string; expiresAt: string } | null> {
  const booking = await loadBooking(db, bookingId)
  if (!booking?.gym || booking.gym_confirmed_at) return null
  if (!['pending', 'confirmed', AWAITING_GYM_STATUS].includes(booking.status)) return null

  const { data: existing } = await db
    .from('gym_booking_response_tokens')
    .select('token_plain, expires_at')
    .eq('booking_id', bookingId)
    .is('responded_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (existing?.token_plain) {
    return { url: gymBookingResponseUrl(origin, existing.token_plain), expiresAt: existing.expires_at }
  }

  await db
    .from('gym_booking_response_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('booking_id', bookingId)
    .is('responded_at', null)
    .is('revoked_at', null)

  const plain = generateGymBookingTokenPlain()
  const expiresAt = gymBookingResponseExpiry()
  const { error } = await db.from('gym_booking_response_tokens').insert({
    booking_id: booking.id,
    gym_id: booking.gym_id,
    token_hash: hashGymBookingToken(plain),
    token_plain: plain,
    expires_at: expiresAt,
  })
  if (error) throw error
  return { url: gymBookingResponseUrl(origin, plain), expiresAt }
}

export async function loadGymBookingResponse(db: SupabaseClient, token: string) {
  const { data: row, error } = await db
    .from('gym_booking_response_tokens')
    .select('id, booking_id, gym_id, expires_at, responded_at, response, suggestion, revoked_at')
    .eq('token_hash', hashGymBookingToken(token))
    .maybeSingle()
  if (error) throw error
  if (!row || row.revoked_at) return null

  const booking = await loadBooking(db, row.booking_id)
  if (!booking?.gym) return null

  const expired = !row.responded_at && new Date(row.expires_at).getTime() <= Date.now()
  return { token: row, booking, expired }
}

async function releaseHold(paymentIntentId: string | null) {
  if (!paymentIntentId || !stripe) return
  try {
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId)
    if (intent.status === 'requires_capture' || intent.status === 'requires_payment_method' || intent.status === 'requires_confirmation') {
      await stripe.paymentIntents.cancel(paymentIntentId)
    }
  } catch (error) {
    console.warn('[gym booking response] could not release hold', paymentIntentId, error)
  }
}

async function markToken(
  db: SupabaseClient,
  tokenId: string,
  response: 'accepted' | 'declined' | 'suggested' | 'expired',
  suggestion?: string | null,
) {
  const { error } = await db
    .from('gym_booking_response_tokens')
    .update({
      responded_at: new Date().toISOString(),
      response,
      suggestion: suggestion ?? null,
    })
    .eq('id', tokenId)
    .is('responded_at', null)
  if (error) throw error
}

export async function acceptGymBookingResponse(db: SupabaseClient, token: string, origin: string) {
  const loaded = await loadGymBookingResponse(db, token)
  if (!loaded) return { ok: false as const, status: 404, error: 'This booking link is invalid.' }
  if (loaded.token.responded_at) {
    return { ok: false as const, status: 409, error: 'This booking request has already been answered.' }
  }
  if (loaded.expired) {
    await expireGymBookingResponse(db, loaded.token.id, loaded.booking)
    return { ok: false as const, status: 410, error: 'This booking request has expired.' }
  }

  const booking = loaded.booking
  if (!booking.stripe_payment_intent_id || !stripe) {
    return { ok: false as const, status: 409, error: 'The guest payment hold is not available.' }
  }
  const intent = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id)
  if (intent.status !== 'requires_capture' && intent.status !== 'succeeded') {
    return { ok: false as const, status: 409, error: 'The guest payment hold is no longer available.' }
  }

  const now = new Date().toISOString()
  const { error: confirmError } = await db
    .from('bookings')
    .update({
      ...buildBookingStatusUpdate('confirmed'),
      gym_confirmed_at: now,
    })
    .eq('id', booking.id)
    .in('status', ['pending', 'confirmed', AWAITING_GYM_STATUS])
  if (confirmError) throw confirmError

  const capture = await runBookingPaymentCapture({
    supabase: db,
    bookingId: booking.id,
    requestOrigin: origin,
    force: true,
    isAdmin: true,
  })
  if (!capture.ok) {
    return { ok: false as const, status: 409, error: capture.error }
  }

  await markToken(db, loaded.token.id, 'accepted')
  if (booking.guest_email) {
    await sendGymDatesConfirmedEmail({
      bookingReference: booking.booking_reference || booking.id,
      guestEmail: booking.guest_email,
      gymName: booking.gym?.name || 'the gym',
      startDate: booking.start_date,
      endDate: booking.end_date,
    })
  }

  return {
    ok: true as const,
    claimListing: !!booking.gym && needsManualGymContact(booking.gym),
  }
}

export async function declineGymBookingResponse(db: SupabaseClient, token: string, reason?: string) {
  const loaded = await loadGymBookingResponse(db, token)
  if (!loaded) return { ok: false as const, status: 404, error: 'This booking link is invalid.' }
  if (loaded.token.responded_at) {
    return { ok: false as const, status: 409, error: 'This booking request has already been answered.' }
  }
  if (loaded.expired) {
    await expireGymBookingResponse(db, loaded.token.id, loaded.booking)
    return { ok: false as const, status: 410, error: 'This booking request has expired.' }
  }

  await releaseHold(loaded.booking.stripe_payment_intent_id)
  const { error } = await db
    .from('bookings')
    .update(buildBookingStatusUpdate(BOOKING_STATUS_CANCELLED_BY_GYM))
    .eq('id', loaded.booking.id)
  if (error) throw error
  await markToken(db, loaded.token.id, 'declined', reason?.trim() || null)

  if (loaded.booking.guest_email) {
    await sendBookingRequestDeclinedEmail({
      bookingReference: loaded.booking.booking_reference || loaded.booking.id,
      guestName: loaded.booking.guest_name || 'Guest',
      guestEmail: loaded.booking.guest_email,
      gymName: loaded.booking.gym?.name || 'the gym',
      reason: reason?.trim() || 'The gym cannot accommodate these dates.',
    })
  }
  return { ok: true as const }
}

export async function suggestGymBookingResponse(
  db: SupabaseClient,
  token: string,
  suggestion: string,
) {
  const loaded = await loadGymBookingResponse(db, token)
  if (!loaded) return { ok: false as const, status: 404, error: 'This booking link is invalid.' }
  if (loaded.token.responded_at) {
    return { ok: false as const, status: 409, error: 'This booking request has already been answered.' }
  }
  if (loaded.expired) {
    await expireGymBookingResponse(db, loaded.token.id, loaded.booking)
    return { ok: false as const, status: 410, error: 'This booking request has expired.' }
  }
  const note = suggestion.trim()
  if (!note) return { ok: false as const, status: 400, error: 'Add the dates or price you can offer.' }

  const { error } = await db
    .from('gym_booking_response_tokens')
    .update({ suggestion: note, response: 'suggested' })
    .eq('id', loaded.token.id)
    .is('responded_at', null)
  if (error) throw error
  return { ok: true as const }
}

export async function expireGymBookingResponse(
  db: SupabaseClient,
  tokenId: string,
  booking: {
    id: string
    status: string
    stripe_payment_intent_id: string | null
    guest_email: string | null
    guest_name: string | null
    booking_reference: string | null
    gym: { name?: string | null } | { name?: string | null }[] | null
  },
) {
  if (['paid', 'completed', 'cancelled', 'cancelled_by_gym', 'cancelled_by_traveller', 'declined'].includes(booking.status)) {
    await markToken(db, tokenId, 'expired')
    return
  }
  await releaseHold(booking.stripe_payment_intent_id)
  const { error } = await db
    .from('bookings')
    .update(buildBookingStatusUpdate('cancelled'))
    .eq('id', booking.id)
    .in('status', ['pending', 'confirmed', AWAITING_GYM_STATUS])
  if (error) throw error
  await markToken(db, tokenId, 'expired')
  if (booking.guest_email) {
    await sendBookingRequestDeclinedEmail({
      bookingReference: booking.booking_reference || booking.id,
      guestName: booking.guest_name || 'Guest',
      guestEmail: booking.guest_email,
      gymName: (Array.isArray(booking.gym) ? booking.gym[0]?.name : booking.gym?.name) || 'the gym',
      reason: 'The gym did not confirm within 48 hours, so the card hold was released.',
    })
  }
}

export async function cancelStalePendingBookings(db: SupabaseClient, today = new Date().toISOString().slice(0, 10)) {
  const { data, error } = await db
    .from('bookings')
    .select('id, status, start_date, stripe_payment_intent_id, guest_email, guest_name, booking_reference, gym:gyms(name)')
    .in('status', ['pending', AWAITING_GYM_STATUS])
    .lt('start_date', today)
  if (error) throw error

  let cancelled = 0
  for (const booking of data || []) {
    await releaseHold(booking.stripe_payment_intent_id)
    const { error: updateError } = await db
      .from('bookings')
      .update(buildBookingStatusUpdate('cancelled'))
      .eq('id', booking.id)
      .in('status', ['pending', AWAITING_GYM_STATUS])
    if (updateError) throw updateError
    cancelled++
    if (booking.guest_email) {
      const gym = booking.gym as { name?: string } | null
      await sendBookingRequestDeclinedEmail({
        bookingReference: booking.booking_reference || booking.id,
        guestName: booking.guest_name || 'Guest',
        guestEmail: booking.guest_email,
        gymName: gym?.name || 'the gym',
        reason: 'These dates have already passed, so the booking was cancelled and any card hold was released.',
      })
    }
  }
  return cancelled
}
