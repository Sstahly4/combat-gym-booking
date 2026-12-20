import { afterEach, expect, it, vi } from 'vitest'
import { hasCheckoutReceipt, rememberCheckoutReceipt } from '@/lib/bookings/checkout-receipt'

afterEach(() => vi.unstubAllGlobals())

it('keeps the successful checkout acknowledgment scoped to one booking and payment', () => {
  const items = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  })
  expect(hasCheckoutReceipt('booking-a', 'pi_a')).toBe(false)
  rememberCheckoutReceipt('booking-a', 'pi_a')
  expect(hasCheckoutReceipt('booking-a', 'pi_a')).toBe(true)
  expect(hasCheckoutReceipt('booking-b', 'pi_a')).toBe(false)
  expect(hasCheckoutReceipt('booking-a', 'pi_b')).toBe(false)
})

it('does not throw when the browser disallows session storage', () => {
  vi.stubGlobal('sessionStorage', {
    getItem: () => { throw new Error('Blocked storage') },
    setItem: () => { throw new Error('Blocked storage') },
  })
  expect(() => rememberCheckoutReceipt('booking', 'pi_a')).not.toThrow()
  expect(hasCheckoutReceipt('booking', 'pi_a')).toBe(false)
})
