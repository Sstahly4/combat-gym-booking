import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendAdminBookingEmail } from '@/lib/email'

const booking = {
  bookingId: '00000000-0000-4000-8000-000000000001',
  bookingReference: 'BK-XYZ',
  gymName: 'Example Gym',
  manualGym: true,
  startDate: '2027-01-03',
  endDate: '2027-01-07',
  totalPrice: 1000,
  platformFee: 150,
  currency: 'THB',
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('admin email booking alert', () => {
  it('sends an actionable link and the booking amounts using the configured sender', async () => {
    vi.stubEnv('ADMIN_EMAIL', 'ops@example.com')
    vi.stubEnv('RESEND_API_KEY', 'resend-test')
    vi.stubEnv('RESEND_FROM_EMAIL', 'bookings@example.com')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://combatstay.com')
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await sendAdminBookingEmail(booking)).toBe(true)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    const payload = JSON.parse(options.body)
    expect(payload.to).toEqual(['ops@example.com'])
    expect(payload.from).toBe('bookings@example.com')
    expect(payload.subject).toContain('Action needed')
    expect(payload.text).toContain(`https://combatstay.com/admin/bookings?booking_id=${booking.bookingId}`)
    expect(payload.text).toContain('Gym share: THB 850.00')
    expect(payload.html).not.toContain('PIN')
  })

  it('does not report successful delivery when Resend is not configured', async () => {
    vi.stubEnv('ADMIN_EMAIL', 'ops@example.com')
    vi.stubEnv('RESEND_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await sendAdminBookingEmail(booking)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
