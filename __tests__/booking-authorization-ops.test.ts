import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as confirmPayment } from '@/app/api/bookings/[id]/confirm-payment/route'
import { POST as fulfillmentAction } from '@/app/api/admin/bookings/[id]/fulfillment/route'
import { runBookingPaymentCapture } from '@/lib/bookings/run-capture'

const mocks = vi.hoisted(() => ({
  sessionClient: vi.fn(),
  serviceClient: vi.fn(),
  requireAdmin: vi.fn(),
  retrieve: vi.fn(),
  capture: vi.fn(),
  notify: vi.fn(),
  sendGymDatesConfirmedEmail: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.sessionClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.serviceClient }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock('@/lib/auth/provision-guest-account-from-booking', () => ({
  provisionGuestAccountFromBooking: vi.fn(),
}))
vi.mock('@/lib/bookings/notify-authorized-booking', () => ({ notifyAuthorizedBooking: mocks.notify }))
vi.mock('@/lib/email', () => ({ sendGymDatesConfirmedEmail: mocks.sendGymDatesConfirmedEmail }))
vi.mock('@/lib/stripe', () => ({
  stripe: { paymentIntents: { retrieve: mocks.retrieve, capture: mocks.capture } },
}))

function dbMock(row: object, updated: object | null = { id: 'booking' }, fresh = row) {
  const query = {
    select: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: row, error: null }),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: updated }).mockResolvedValue({ data: fresh }),
  }
  return { from: vi.fn().mockReturnValue(query), query }
}

const params = { params: { id: 'booking' } }
const pending = {
  id: 'booking',
  gym_id: 'gym',
  status: 'pending',
  user_id: null,
  start_date: '2099-01-02',
  end_date: '2099-01-04',
  stripe_payment_intent_id: 'pi_booking',
  total_price: 1000,
}
const gym = { owner_id: 'owner', owner: { role: 'admin' }, name: 'Example Gym' }
const claimedGym = { ...gym, owner: { role: 'owner' } }
function serviceDb(bookingDb: ReturnType<typeof dbMock>, currentGym = claimedGym) {
  const gymDb = dbMock(currentGym)
  bookingDb.from.mockImplementation((table) => table === 'gyms' ? gymDb.query : bookingDb.query)
  return bookingDb
}
const checkoutRequest = () => new NextRequest('https://combatstay.com/api/bookings/booking/confirm-payment', {
  method: 'POST',
  body: JSON.stringify({ payment_intent: 'pi_booking' }),
})
const fulfillmentRequest = (action: string) => new NextRequest(
  'https://combatstay.com/api/admin/bookings/booking/fulfillment',
  { method: 'POST', body: JSON.stringify({ action }) },
)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.sessionClient.mockResolvedValue(dbMock(pending))
  mocks.serviceClient.mockReturnValue(serviceDb(dbMock(pending)))
  mocks.requireAdmin.mockResolvedValue({ ok: true })
  mocks.retrieve.mockResolvedValue({
    id: 'pi_booking',
    status: 'requires_capture',
    metadata: { booking_id: 'booking' },
    amount: 100000,
  })
})

describe('checkout alerts', () => {
  it('persists verified guest authorization through the service client and sends the alert', async () => {
    const guestClient = dbMock(pending)
    const adminClient = serviceDb(dbMock(pending))
    mocks.sessionClient.mockResolvedValue(guestClient)
    mocks.serviceClient.mockReturnValue(adminClient)

    expect((await confirmPayment(checkoutRequest(), params)).status).toBe(200)
    expect(guestClient.query.update).not.toHaveBeenCalled()
    expect(adminClient.query.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'confirmed', stripe_payment_intent_id: 'pi_booking',
    }))
    expect(mocks.notify).toHaveBeenCalledOnce()
  })

  it('keeps new unclaimed-gym bookings awaiting a gym reply even if the listing is later claimed', async () => {
    const adminClient = serviceDb(dbMock(pending), gym)
    mocks.serviceClient.mockReturnValue(adminClient)
    expect((await confirmPayment(checkoutRequest(), params)).status).toBe(200)
    expect(adminClient.query.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_confirmation', stripe_payment_intent_id: 'pi_booking',
    }))
    expect(mocks.notify).toHaveBeenCalledOnce()
  })

  it('does not send an alert for an unsubmitted checkout or under-authorized payment', async () => {
    mocks.retrieve.mockResolvedValueOnce({ status: 'requires_payment_method' })
      .mockResolvedValueOnce({ status: 'requires_capture', metadata: { booking_id: 'booking' }, amount: 1 })
    for (let index = 0; index < 2; index++) {
      expect((await confirmPayment(checkoutRequest(), params)).status).toBe(400)
    }
    expect(mocks.serviceClient).not.toHaveBeenCalled()
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('does not notify again if a concurrent checkout request already won', async () => {
    mocks.serviceClient.mockReturnValue(serviceDb(dbMock(pending, null, { ...pending, status: 'confirmed' })))
    const response = await confirmPayment(checkoutRequest(), params)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ already_confirmed: true })
    expect(mocks.notify).not.toHaveBeenCalled()
  })
})

describe('manual gym approval', () => {
  it('does not allow background capture or forced capture without a gym reply', async () => {
    for (const [status, ownerGym, force] of [
      ['confirmed', gym, false],
      ['confirmed', gym, true],
      ['pending_confirmation', claimedGym, true],
    ] as const) {
      const db = dbMock({ ...pending, status, gym: ownerGym, gym_confirmed_at: null })
      expect(await runBookingPaymentCapture({
        supabase: db as unknown as SupabaseClient,
        bookingId: pending.id,
        requestOrigin: 'https://combatstay.com',
        force,
        isAdmin: true,
      })).toMatchObject({ ok: false, code: 'GYM_CONFIRMATION_REQUIRED' })
      expect(db.query.update).not.toHaveBeenCalled()
    }
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('requires an admin, then records the gym reply and emails the guest without capturing', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 403 }) })
    expect((await fulfillmentAction(fulfillmentRequest('confirm_gym'), params)).status).toBe(403)
    expect(mocks.serviceClient).not.toHaveBeenCalled()

    const row = { ...pending, status: 'pending_confirmation', gym: claimedGym, guest_email: 'guest@example.com' }
    const db = dbMock(row)
    db.query.maybeSingle.mockReset()
    db.query.maybeSingle.mockResolvedValueOnce({ data: row })
      .mockResolvedValueOnce({ data: { id: 'booking' } })
    mocks.serviceClient.mockReturnValue(db)
    mocks.sendGymDatesConfirmedEmail.mockResolvedValue(true)

    const response = await fulfillmentAction(fulfillmentRequest('confirm_gym'), params)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ email_needed: true, email_sent: true })
    expect(db.query.is).toHaveBeenCalledWith('gym_confirmed_at', null)
    expect(db.query.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'confirmed', gym_confirmed_at: expect.any(String),
    }))
    expect(mocks.sendGymDatesConfirmedEmail).toHaveBeenCalledOnce()
    expect(mocks.capture).not.toHaveBeenCalled()
  })
})
