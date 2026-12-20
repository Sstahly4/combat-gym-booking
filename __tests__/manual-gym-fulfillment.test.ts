import { describe, expect, it } from 'vitest'
import {
  buildGymBookingMessage,
  canContactGymForBooking,
  canRecordGymConfirmation,
  guestPriceForGymQuote,
  gymWhatsAppNumber,
  hasConfiguredGymPayout,
  needsGymConfirmation,
  needsManualGymContact,
} from '@/lib/bookings/manual-gym-fulfillment'

describe('manual gym booking', () => {
  it('distinguishes unclaimed gyms from claimed gyms with incomplete payout setup', () => {
    expect(needsManualGymContact({ owner_id: 'id', owner: { role: 'admin' } })).toBe(true)
    expect(needsManualGymContact({ owner_id: 'id', owner: { placeholder_account: true } })).toBe(true)
    expect(needsManualGymContact({ owner_id: 'id', owner: { claim_password_set: false } })).toBe(true)
    expect(needsManualGymContact({ owner_id: 'id', owner: { role: 'owner' } })).toBe(false)
    expect(needsManualGymContact({ owner_id: 'id', is_pre_listed: true })).toBe(true)
    expect(hasConfiguredGymPayout({ payout_rail: 'wise', wise_payout_ready: true })).toBe(true)
    expect(hasConfiguredGymPayout({ stripe_account_id: 'acct_example', stripe_connect_verified: false })).toBe(false)
  })

  it('keeps card authorization separate from a gym reply', () => {
    const gym = { owner_id: 'id', owner: { role: 'admin' } }
    expect(needsGymConfirmation(gym, null)).toBe(true)
    expect(needsGymConfirmation(gym, '2026-12-01T10:00:00Z')).toBe(false)
    expect(canRecordGymConfirmation('confirmed', 'requires_payment_method')).toBe(false)
    expect(canRecordGymConfirmation('confirmed', 'canceled')).toBe(false)
    expect(canRecordGymConfirmation('confirmed', 'requires_capture')).toBe(true)
    expect(canRecordGymConfirmation('pending', 'requires_capture')).toBe(true)
    expect(canRecordGymConfirmation('paid')).toBe(true)
    expect(canRecordGymConfirmation('cancelled_by_gym', 'requires_capture')).toBe(false)
    expect(canContactGymForBooking('pending', null)).toBe(true)
    expect(canContactGymForBooking('confirmed', null)).toBe(true)
    expect(canContactGymForBooking('pending_confirmation', null)).toBe(true)
    expect(canContactGymForBooking('pending', '2026-12-01T10:00:00Z')).toBe(false)
    expect(canContactGymForBooking('cancelled_by_gym', null)).toBe(false)
  })

  it('accepts explicit international numbers and recognizes Thai local formatting', () => {
    expect(gymWhatsAppNumber('+66 (81) 234-5678', 'Thailand')).toBe('66812345678')
    expect(gymWhatsAppNumber('081 234 5678', 'Thailand')).toBe('66812345678')
    expect(gymWhatsAppNumber('0066812345678')).toBe('66812345678')
    expect(gymWhatsAppNumber('02 345 6789', 'TH')).toBe('6623456789')
    expect(gymWhatsAppNumber('0412 345 678', 'Australia')).toBeNull()
    expect(gymWhatsAppNumber('+66 81 234 5678 ext 9')).toBeNull()
  })

  it('drafts a normal booking inquiry without exposing email, phone, notes or access credentials', () => {
    const booking = {
      gymName: 'Example Gym',
      guestName: 'Alex Example',
      startDate: '2027-01-03',
      endDate: '2027-01-07',
      packageName: 'Training & stay',
      variantName: 'Private room',
      discipline: 'Muay Thai',
      trainingTier: 'twice_daily',
      guestEmail: 'alex@example.com',
      guestPhone: '+61 400 111 222',
      notes: 'private notes',
      bookingPin: '123456',
    }
    const message = buildGymBookingMessage(booking)
    expect(message).toContain('CombatStay and would like to book for Alex Example')
    expect(message).toContain('Dates: 2027-01-03 to 2027-01-07')
    expect(message).toContain('Training & stay — Private room')
    expect(message).toContain('Muay Thai, twice daily')
    for (const privateValue of [booking.guestEmail, booking.guestPhone, booking.notes, booking.bookingPin]) {
      expect(message).not.toContain(privateValue)
    }
    expect(buildGymBookingMessage({ ...booking, endDate: booking.startDate })).toContain('Date: 2027-01-03')
    expect(buildGymBookingMessage({ ...booking, responseUrl: 'https://combatstay.com/gym-booking/abc' }))
      .toContain('https://combatstay.com/gym-booking/abc')
  })

  it('grosses up the gym quote against the configured fee on the guest total', () => {
    expect(guestPriceForGymQuote(850, 0.15)).toBe(1000)
    const total = guestPriceForGymQuote(1000, 0.15)!
    expect(total - Number((total * 0.15).toFixed(2))).toBeGreaterThanOrEqual(1000)
    expect(guestPriceForGymQuote(1000, 0)).toBe(1000)
    expect(guestPriceForGymQuote(0, 0.15)).toBeNull()
    expect(guestPriceForGymQuote(1000, 1)).toBeNull()
  })
})
