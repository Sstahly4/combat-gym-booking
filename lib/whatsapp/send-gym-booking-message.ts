import { gymWhatsAppNumber } from '@/lib/bookings/manual-gym-fulfillment'

export function whatsappCloudConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
    process.env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
  )
}

export async function sendGymBookingWhatsApp(input: {
  phone: string
  country?: string | null
  gymName: string
  guestName: string
  dates: string
  responseUrl: string
}): Promise<{ sent: boolean; reason?: string }> {
  const to = gymWhatsAppNumber(input.phone, input.country)
  if (!to) return { sent: false, reason: 'invalid_phone' }
  if (!whatsappCloudConfigured()) return { sent: false, reason: 'not_configured' }

  const token = process.env.WHATSAPP_ACCESS_TOKEN!.trim()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim()
  const template = process.env.WHATSAPP_BOOKING_TEMPLATE?.trim()
  const body = template
    ? {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_BOOKING_TEMPLATE_LANG?.trim() || 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: input.gymName },
                { type: 'text', text: input.guestName },
                { type: 'text', text: input.dates },
                { type: 'text', text: input.responseUrl },
              ],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: {
          preview_url: true,
          body: `Hi ${input.gymName}! CombatStay has a booking request for ${input.guestName} (${input.dates}). Open this link to accept, decline, or suggest other dates: ${input.responseUrl}`,
        },
      }

  const response = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const detail = await response.text()
    console.warn('[whatsapp] gym booking message failed', response.status, detail.slice(0, 300))
    return { sent: false, reason: 'send_failed' }
  }
  return { sent: true }
}
