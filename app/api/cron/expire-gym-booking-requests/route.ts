import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  cancelStalePendingBookings,
  expireGymBookingResponse,
} from '@/lib/bookings/gym-booking-response'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 501 })
  }
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = createAdminClient()
  const now = new Date().toISOString()
  const { data: tokens, error } = await db
    .from('gym_booking_response_tokens')
    .select('id, booking_id')
    .is('responded_at', null)
    .is('revoked_at', null)
    .lte('expires_at', now)
  if (error) {
    console.error(error)
    return NextResponse.json({ error: 'Query failed' }, { status: 500 })
  }

  let expired = 0
  for (const token of tokens || []) {
    const { data: booking } = await db
      .from('bookings')
      .select('id, status, stripe_payment_intent_id, guest_email, guest_name, booking_reference, gym:gyms(name)')
      .eq('id', token.booking_id)
      .maybeSingle()
    if (!booking) continue
    await expireGymBookingResponse(db, token.id, booking)
    expired++
  }

  const stale = await cancelStalePendingBookings(db)
  return NextResponse.json({ ok: true, expired, stale })
}
