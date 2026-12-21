import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelStalePendingBookings, expireGymBookingResponse } from '@/lib/bookings/gym-booking-response'

const mocks = vi.hoisted(() => ({
  sendDeclined: vi.fn(),
  sendConfirmed: vi.fn(),
  retrieve: vi.fn(),
  cancelIntent: vi.fn(),
}))

vi.mock('@/lib/email', () => ({
  sendBookingRequestDeclinedEmail: mocks.sendDeclined,
  sendGymDatesConfirmedEmail: mocks.sendConfirmed,
}))
vi.mock('@/lib/stripe', () => ({
  stripe: {
    paymentIntents: {
      retrieve: mocks.retrieve,
      cancel: mocks.cancelIntent,
    },
  },
}))
vi.mock('@/lib/bookings/run-capture', () => ({
  runBookingPaymentCapture: vi.fn(),
}))

type QueryResult = { data: unknown; error: null }

function staleDb(bookings: object[], updated: object | null) {
  const query: Record<string, unknown> = {}
  const chain = () => query
  query.select = vi.fn(chain)
  query.update = vi.fn(chain)
  query.eq = vi.fn(chain)
  query.in = vi.fn(chain)
  query.is = vi.fn(chain)
  query.lt = vi.fn(chain)
  query.maybeSingle = vi.fn(async () => ({ data: updated, error: null }))
  query.then = (resolve: (value: QueryResult) => unknown) =>
    Promise.resolve({ data: bookings, error: null }).then(resolve)
  return { from: vi.fn(() => query), query }
}

describe('stale booking cancellation', () => {
  beforeEach(() => {
    mocks.sendDeclined.mockReset()
    mocks.retrieve.mockReset()
    mocks.cancelIntent.mockReset()
    mocks.retrieve.mockResolvedValue({ status: 'canceled' })
  })

  it('cancels past-date pending bookings without emailing the guest', async () => {
    const db = staleDb(
      [{ id: 'booking-1', status: 'pending', start_date: '2026-06-16', stripe_payment_intent_id: null }],
      { id: 'booking-1' },
    )

    const cancelled = await cancelStalePendingBookings(db as never, '2026-12-21')

    expect(cancelled).toBe(1)
    expect(mocks.sendDeclined).not.toHaveBeenCalled()
  })

  it('does not email when a 48-hour expiry did not close the booking', async () => {
    const db = staleDb([], null)

    await expireGymBookingResponse(db as never, 'token-1', {
      id: 'booking-1',
      status: 'pending',
      stripe_payment_intent_id: null,
      guest_email: 'guest@example.com',
      guest_name: 'Seth',
      booking_reference: 'BK-TEST',
      gym: { name: 'Kru Frame Muay Thai Training Club' },
    })

    expect(mocks.sendDeclined).not.toHaveBeenCalled()
  })

  it('emails the guest once when a 48-hour expiry closes the booking', async () => {
    const db = staleDb([], { id: 'booking-1' })

    await expireGymBookingResponse(db as never, 'token-1', {
      id: 'booking-1',
      status: 'pending_confirmation',
      stripe_payment_intent_id: null,
      guest_email: 'guest@example.com',
      guest_name: 'Seth',
      booking_reference: 'BK-TEST',
      gym: { name: 'Kru Frame Muay Thai Training Club' },
    })

    expect(mocks.sendDeclined).toHaveBeenCalledTimes(1)
  })
})
