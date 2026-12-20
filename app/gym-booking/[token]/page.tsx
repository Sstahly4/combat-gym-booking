import { createAdminClient } from '@/lib/supabase/admin'
import {
  expireGymBookingResponse,
  loadGymBookingResponse,
} from '@/lib/bookings/gym-booking-response'
import { GymBookingResponseActions } from './response-actions'

export const dynamic = 'force-dynamic'

export default async function GymBookingResponsePage({ params }: { params: { token: string } }) {
  let error = ''
  let data: {
    gymName: string
    guestName: string
    startDate: string
    endDate: string
    packageName: string | null
    variantName: string | null
    gymShare: number
    currency: string
    expiresAt: string
    responded: boolean
    expired: boolean
  } | null = null

  try {
    const db = createAdminClient()
    const loaded = await loadGymBookingResponse(db, params.token)
    if (!loaded) {
      error = 'This booking link is invalid.'
    } else {
      if (loaded.expired) await expireGymBookingResponse(db, loaded.token.id, loaded.booking)
      const booking = loaded.booking
      data = {
        gymName: booking.gym?.name || 'Gym',
        guestName: booking.guest_name || 'Guest',
        startDate: booking.start_date,
        endDate: booking.end_date,
        packageName: booking.package?.name || null,
        variantName: booking.variant?.name || null,
        gymShare: Number((booking.total_price - booking.platform_fee).toFixed(2)),
        currency: (booking.gym?.currency || 'USD').toUpperCase(),
        expiresAt: loaded.token.expires_at,
        responded: !!loaded.token.responded_at || loaded.expired,
        expired: loaded.expired,
      }
    }
  } catch (err) {
    console.error('[gym-booking] page lookup failed', err)
    error = 'Could not load this booking request.'
  }

  const packageLabel = [data?.packageName, data?.variantName].filter(Boolean).join(' — ')

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-8">
      <div className="mx-auto max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">CombatStay booking request</p>
        {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
        {data ? (
          <div className="mt-4 space-y-4">
            <h1 className="text-2xl font-semibold text-stone-900">{data.gymName}</h1>
            <dl className="space-y-2 text-sm">
              <div><dt className="text-stone-500">Guest</dt><dd className="font-medium">{data.guestName}</dd></div>
              <div><dt className="text-stone-500">Dates</dt><dd className="font-medium">{data.startDate} to {data.endDate}</dd></div>
              {packageLabel ? <div><dt className="text-stone-500">Package</dt><dd className="font-medium">{packageLabel}</dd></div> : null}
              <div><dt className="text-stone-500">Gym price</dt><dd className="font-medium">{data.currency} {data.gymShare.toLocaleString()}</dd></div>
            </dl>
            <p className="text-xs text-stone-500">Please reply by {new Date(data.expiresAt).toLocaleString()}.</p>
            {data.expired ? <p className="text-sm text-stone-600">This request has expired.</p> : null}
            {data.responded && !data.expired ? <p className="text-sm text-stone-600">This request has already been answered.</p> : null}
            {!data.responded && !data.expired ? <GymBookingResponseActions token={params.token} /> : null}
          </div>
        ) : null}
      </div>
    </main>
  )
}
