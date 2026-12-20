import { createHmac } from 'crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  verifyWhatsAppWebhookChallenge,
  verifyWhatsAppWebhookSignature,
} from '@/lib/whatsapp/webhook'

const originalVerify = process.env.WHATSAPP_VERIFY_TOKEN
const originalSecret = process.env.WHATSAPP_APP_SECRET

afterEach(() => {
  if (originalVerify === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN
  else process.env.WHATSAPP_VERIFY_TOKEN = originalVerify
  if (originalSecret === undefined) delete process.env.WHATSAPP_APP_SECRET
  else process.env.WHATSAPP_APP_SECRET = originalSecret
})

describe('verifyWhatsAppWebhookChallenge', () => {
  it('returns the challenge when the verify token matches', () => {
    process.env.WHATSAPP_VERIFY_TOKEN = 'combatstay-verify'
    expect(
      verifyWhatsAppWebhookChallenge({
        mode: 'subscribe',
        token: 'combatstay-verify',
        challenge: '12345',
      }),
    ).toEqual({ ok: true, challenge: '12345' })
  })

  it('rejects a wrong verify token', () => {
    process.env.WHATSAPP_VERIFY_TOKEN = 'combatstay-verify'
    const result = verifyWhatsAppWebhookChallenge({
      mode: 'subscribe',
      token: 'nope',
      challenge: '12345',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.status).toBe(403)
  })
})

describe('verifyWhatsAppWebhookSignature', () => {
  it('accepts unsigned posts when no app secret is configured', () => {
    delete process.env.WHATSAPP_APP_SECRET
    expect(verifyWhatsAppWebhookSignature('{"ok":true}', null)).toBe(true)
  })

  it('checks the Meta signature when an app secret is configured', () => {
    process.env.WHATSAPP_APP_SECRET = 'app-secret'
    const body = '{"object":"whatsapp_business_account"}'
    const digest = createHmac('sha256', 'app-secret').update(body, 'utf8').digest('hex')
    expect(verifyWhatsAppWebhookSignature(body, `sha256=${digest}`)).toBe(true)
    expect(verifyWhatsAppWebhookSignature(body, 'sha256=deadbeef')).toBe(false)
  })
})
