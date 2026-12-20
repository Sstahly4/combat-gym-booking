/**
 * UI-only acknowledgment that this tab already received a successful checkout
 * response. It never grants access to booking details after guest account linking.
 */
export function rememberCheckoutReceipt(bookingId: string, intentId: string): void {
  try {
    sessionStorage.setItem(`checkout-receipt:${bookingId}`, intentId)
  } catch {
    // Checkout can still finish if session storage is disabled.
  }
}

export function hasCheckoutReceipt(bookingId: string, intentId: string): boolean {
  try {
    return sessionStorage.getItem(`checkout-receipt:${bookingId}`) === intentId
  } catch {
    return false
  }
}
