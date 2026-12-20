import { createHmac, timingSafeEqual } from 'crypto'

export function whatsappWebhookVerifyToken(): string {
  return process.env.WHATSAPP_VERIFY_TOKEN?.trim() || ''
}

export function verifyWhatsAppWebhookChallenge(input: {
  mode: string | null
  token: string | null
  challenge: string | null
}): { ok: true; challenge: string } | { ok: false; status: number; error: string } {
  const expected = whatsappWebhookVerifyToken()
  if (!expected) {
    return { ok: false, status: 501, error: 'WHATSAPP_VERIFY_TOKEN is not configured' }
  }
  if (input.mode !== 'subscribe' || !input.challenge) {
    return { ok: false, status: 400, error: 'Invalid webhook verification request' }
  }
  if (!input.token || input.token !== expected) {
    return { ok: false, status: 403, error: 'Verify token mismatch' }
  }
  return { ok: true, challenge: input.challenge }
}

export function verifyWhatsAppWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim()
  if (!secret) return true
  if (!signatureHeader?.startsWith('sha256=')) return false
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const received = signatureHeader.slice('sha256='.length)
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(received, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}
