import { NextRequest, NextResponse } from 'next/server'
import {
  verifyWhatsAppWebhookChallenge,
  verifyWhatsAppWebhookSignature,
} from '@/lib/whatsapp/webhook'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Meta webhook verification handshake. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const result = verifyWhatsAppWebhookChallenge({
    mode: params.get('hub.mode'),
    token: params.get('hub.verify_token'),
    challenge: params.get('hub.challenge'),
  })
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }
  return new NextResponse(result.challenge, {
    status: 200,
    headers: { 'Content-Type': 'text/plain' },
  })
}

/** Incoming WhatsApp messages and delivery status updates. */
export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  if (!verifyWhatsAppWebhookSignature(rawBody, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  try {
    const payload = rawBody ? JSON.parse(rawBody) : null
    const entries = Array.isArray(payload?.entry) ? payload.entry.length : 0
    console.log('[whatsapp webhook] received', { entries })
  } catch {
    console.warn('[whatsapp webhook] could not parse payload')
  }

  return NextResponse.json({ success: true })
}
