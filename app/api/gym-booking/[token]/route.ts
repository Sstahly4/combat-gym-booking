import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  acceptGymBookingResponse,
  declineGymBookingResponse,
  expireGymBookingResponse,
  loadGymBookingResponse,
  suggestGymBookingResponse,
} from '@/lib/bookings/gym-booking-response'

export const dynamic = 'force-dynamic'

export async function GET(_request: NextRequest, { params }: { params: { token: string } }) {
  try {
    const db = createAdminClient()
    const loaded = await loadGymBookingResponse(db, params.token)
    if (!loaded) return NextResponse.json({ error: 'This booking link is invalid.' }, { status: 404 })
    if (loaded.expired) {
      await expireGymBookingResponse(db, loaded.token.id, loaded.booking)
      loaded.expired = true
    }

    const booking = loaded.booking
    const gymShare = Number((booking.total_price - booking.platform_fee).toFixed(2))
    return NextResponse.json({
      gymName: booking.gym?.name,
      guestName: booking.guest_name || 'Guest',
      startDate: booking.start_date,
      endDate: booking.end_date,
      packageName: booking.package?.name || null,
      variantName: booking.variant?.name || null,
      gymShare,
      currency: (booking.gym?.currency || 'USD').toUpperCase(),
      expiresAt: loaded.token.expires_at,
      responded: !!loaded.token.responded_at,
      response: loaded.token.response,
      suggestion: loaded.token.suggestion,
      expired: loaded.expired,
    })
  } catch (error) {
    console.error('[gym-booking] lookup failed', error)
    return NextResponse.json({ error: 'Could not load this booking request.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  try {
    const body = await request.json().catch(() => null)
    const action = body?.action
    const db = createAdminClient()
    const origin = request.nextUrl.origin

    if (action === 'accept') {
      const result = await acceptGymBookingResponse(db, params.token, origin)
      return NextResponse.json(result.ok ? result : { error: result.error }, { status: result.ok ? 200 : result.status })
    }
    if (action === 'decline') {
      const result = await declineGymBookingResponse(db, params.token, typeof body?.reason === 'string' ? body.reason : '')
      return NextResponse.json(result.ok ? result : { error: result.error }, { status: result.ok ? 200 : result.status })
    }
    if (action === 'suggest') {
      const result = await suggestGymBookingResponse(db, params.token, typeof body?.suggestion === 'string' ? body.suggestion : '')
      return NextResponse.json(result.ok ? result : { error: result.error }, { status: result.ok ? 200 : result.status })
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (error) {
    console.error('[gym-booking] action failed', error)
    return NextResponse.json({ error: 'Could not save this reply.' }, { status: 500 })
  }
}
