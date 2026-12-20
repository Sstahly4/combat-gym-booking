import { mintOwnerLoginLink } from '@/lib/auth/mint-owner-login-link'
import { AWAITING_GYM_STATUS } from '@/lib/bookings/manual-gym-fulfillment'
import { sendAdminBookingEmail, sendUserConfirmationEmail } from '@/lib/email'
import { sendOwnerBookingCreatedEmail } from '@/lib/email-owner-notifications'
import { recordOwnerNotification } from '@/lib/notifications/owner-notifications'
import { createAdminClient } from '@/lib/supabase/admin'
import { mintGymBookingResponseLink } from '@/lib/bookings/gym-booking-response'
import { sendGymBookingWhatsApp } from '@/lib/whatsapp/send-gym-booking-message'
import { gymWhatsAppNumber } from '@/lib/bookings/manual-gym-fulfillment'

/** Called only by the checkout request which won the verified card-authorization transition. */
export async function notifyAuthorizedBooking(input: {
  bookingId: string
  appOrigin: string
  paymentIntentId: string
  cardLast4?: string
  cardBrand?: string
}) {
  const { bookingId, appOrigin } = input
  const db = createAdminClient()
  const { data: bookingRow, error } = await db.from('bookings').select(`
    id, booking_reference, booking_pin, stripe_payment_intent_id, status,
    start_date, end_date, guest_name, guest_email, total_price, platform_fee,
    gym:gyms(id, name, country, currency, owner_id, public_contact_phone),
    package:packages(name, meal_plan_details),
    variant:package_variants(name)
  `).eq('id', bookingId).single()
  if (error || !bookingRow) throw error ?? new Error('Booking not found')
  const booking = bookingRow
  if (!['confirmed', AWAITING_GYM_STATUS].includes(booking.status) ||
      booking.stripe_payment_intent_id !== input.paymentIntentId) return

  const gym = booking.gym as unknown as {
    id: string
    name: string
    country: string
    currency: string
    owner_id: string | null
    public_contact_phone: string | null
  }
  if (!gym) throw new Error('Gym not found')
  const pkg = booking.package as unknown as {
    name: string
    meal_plan_details?: Parameters<typeof sendUserConfirmationEmail>[0]['mealPlanDetails']
  } | null
  const variant = booking.variant as unknown as { name: string } | null
  const manualGym = booking.status === AWAITING_GYM_STATUS
  const bookingReference = booking.booking_reference || bookingId
  const currency = gym.currency || 'USD'

  async function notifyOwner(ownerId: string) {
    await recordOwnerNotification(db, {
      user_id: ownerId,
      gym_id: gym.id,
      type: 'booking_created',
      title: `New booking request for ${gym.name || 'your gym'}`,
      body: `${booking.guest_name || 'A guest'} requested ${booking.start_date} → ${booking.end_date}.`,
      link_href: `/manage/bookings?ref=${encodeURIComponent(bookingReference)}`,
      metadata: {
        booking_id: bookingId,
        booking_reference: bookingReference,
        start_date: booking.start_date,
        end_date: booking.end_date,
      },
      email: {
        pref_key: 'email_bookings',
        send: async () => {
          const { data } = await db.auth.admin.getUserById(ownerId)
          if (!data?.user?.email) return false
          const minted = await mintOwnerLoginLink(db, {
            userId: ownerId,
            redirectPath: `/manage/bookings?ref=${encodeURIComponent(bookingReference)}`,
            bookingId,
            purpose: 'booking_created',
          })
          return sendOwnerBookingCreatedEmail({
            ownerEmail: data.user.email,
            gymName: gym.name,
            bookingReference,
            guestName: booking.guest_name || 'A guest',
            startDate: booking.start_date,
            endDate: booking.end_date,
            totalPrice: booking.total_price,
            currency,
            actionUrl: minted?.url ?? null,
          })
        },
      },
    })
  }

  function notifyGuest(email: string) {
    // The guest account is linked after checkout. The generic bearer-link
    // page doesn't have access to private, account-linked bookings.
    const manageLink = new URL('/auth/signin', appOrigin)
    manageLink.searchParams.set('redirect', '/bookings')
    return sendUserConfirmationEmail({
      bookingReference,
      bookingPin: booking.booking_pin || 'N/A',
      guestEmail: email,
      guestName: booking.guest_name || 'Guest',
      gymName: gym.name,
      gymCountry: gym.country,
      startDate: booking.start_date,
      endDate: booking.end_date,
      packageName: pkg?.name,
      variantName: variant?.name,
      totalPrice: booking.total_price,
      currency,
      cardLast4: input.cardLast4,
      cardBrand: input.cardBrand,
      paymentDate: new Date().toISOString(),
      mealPlanDetails: pkg?.meal_plan_details,
      manageLink: manageLink.toString(),
    })
  }

  const [admin, guest, owner] = await Promise.allSettled([
    sendAdminBookingEmail({
      bookingId,
      bookingReference,
      gymName: gym.name,
      manualGym,
      packageName: pkg?.name,
      startDate: booking.start_date,
      endDate: booking.end_date,
      totalPrice: booking.total_price,
      platformFee: booking.platform_fee,
      currency,
    }),
    booking.guest_email ? notifyGuest(booking.guest_email) : null,
    !manualGym && gym.owner_id ? notifyOwner(gym.owner_id) : null,
  ])
  for (const [recipient, result] of [['admin', admin], ['guest', guest], ['owner', owner]] as const) {
    if (result.status === 'rejected' || result.value === false) {
      console.warn(`[booking notifications] ${recipient} notification failed`, bookingId)
    }
  }

  if (manualGym && gymWhatsAppNumber(gym.public_contact_phone, gym.country)) {
    try {
      const link = await mintGymBookingResponseLink(db, bookingId, appOrigin)
      if (link) {
        const sent = await sendGymBookingWhatsApp({
          phone: gym.public_contact_phone || '',
          country: gym.country,
          gymName: gym.name,
          guestName: booking.guest_name || 'a guest',
          dates: booking.start_date === booking.end_date
            ? booking.start_date
            : `${booking.start_date} to ${booking.end_date}`,
          responseUrl: link.url,
        })
        if (!sent.sent) {
          console.warn('[booking notifications] gym WhatsApp not sent', bookingId, sent.reason)
        }
      }
    } catch (error) {
      console.warn('[booking notifications] gym booking link failed', bookingId, error)
    }
  }
}
