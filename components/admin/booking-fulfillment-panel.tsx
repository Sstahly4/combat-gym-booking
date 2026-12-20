'use client'

import { useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  buildGymBookingMessage,
  guestPriceForGymQuote,
  gymWhatsAppNumber,
} from '@/lib/bookings/manual-gym-fulfillment'
import type { Booking, Gym, Package, PackageVariant } from '@/lib/types/database'

export type AdminBookingDetails = Booking & {
  gym?: Gym
  package?: Package
  variant?: PackageVariant
  fulfillment: {
    manualGym: boolean
    canConfirmGym: boolean
    canContactGym: boolean
    responseUrl?: string | null
    stripeStatus: string | null
    manualPayout: boolean
    feeRate: number
  }
}

type Props = {
  booking: AdminBookingDetails
  disabled: boolean
  onUpdated: () => void
}

export function BookingFulfillmentPanel({ booking, disabled, onUpdated }: Props) {
  const [quote, setQuote] = useState('')
  const [backupPhone, setBackupPhone] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const { gym, fulfillment } = booking
  if (!gym || (!fulfillment.manualGym && !fulfillment.manualPayout)) return null

  const currency = (gym.currency || 'USD').toUpperCase()
  const money = (amount: number) => `${currency} ${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
  const gymShare = Number((booking.total_price - booking.platform_fee).toFixed(2))
  const quotedPrice = quote.trim() ? Number(quote) : NaN
  const suggestedTotal = guestPriceForGymQuote(quotedPrice, fulfillment.feeRate)
  const shortfall = Number.isFinite(quotedPrice) && quotedPrice > gymShare
  const paid = booking.status === 'paid' || booking.status === 'completed'
  const showPayout = fulfillment.manualPayout && paid &&
    (!fulfillment.manualGym || !!booking.gym_confirmed_at)
  const listedPhone = gymWhatsAppNumber(gym.public_contact_phone, gym.country)
  const phone = listedPhone ?? gymWhatsAppNumber(backupPhone, gym.country)
  const message = buildGymBookingMessage({
    gymName: gym.name,
    guestName: booking.guest_name,
    startDate: booking.start_date,
    endDate: booking.end_date,
    packageName: booking.package?.name,
    variantName: booking.variant?.name,
    discipline: booking.discipline,
    trainingTier: booking.package?.type === 'accommodation' ? null : booking.training_tier,
    responseUrl: fulfillment.responseUrl,
  })
  const whatsappHref = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : null

  async function save(action: 'confirm_gym' | 'record_payout') {
    setSaving(true)
    setError('')
    setFeedback('')
    try {
      const response = await fetch(`/api/admin/bookings/${booking.id}/fulfillment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save this update.')
      if (action === 'confirm_gym' && result.email_needed && !result.email_sent) {
        setError('Gym confirmation was saved, but the guest email could not be sent. Contact the guest directly.')
      } else {
        setFeedback(action === 'record_payout'
          ? 'Gym transfer recorded.'
          : result.email_sent ? 'Gym confirmation saved. The guest was emailed.' : 'Gym confirmation saved.')
      }
      onUpdated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this update.')
    } finally {
      setSaving(false)
    }
  }

  async function saveGymPhone() {
    if (listedPhone || !phone) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/bookings/${booking.id}/fulfillment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_gym_phone', phone: backupPhone }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save the gym WhatsApp number.')
      onUpdated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the gym WhatsApp number.')
    } finally {
      setSaving(false)
    }
  }

  async function copyDraft() {
    setError('')
    try {
      await navigator.clipboard.writeText(message)
      setFeedback('Draft copied.')
    } catch {
      setError('Could not copy automatically. Select and copy the text in the draft.')
    }
  }

  return (
    <Card className="border-sky-200 bg-sky-50/40">
      <CardHeader>
        <CardTitle>{fulfillment.manualGym ? 'Manual gym booking' : 'Manual gym payout'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {fulfillment.manualGym ? (
          <div className="space-y-3">
            {booking.gym_confirmed_at ? (
              <p className="font-medium text-emerald-800">
                Gym confirmed · {new Date(booking.gym_confirmed_at).toLocaleString()}
              </p>
            ) : fulfillment.canContactGym ? (
              <>
                <p>Message the gym on WhatsApp to confirm the dates and price. The button opens your WhatsApp chat with the gym.</p>
                {!listedPhone ? (
                  <div className="space-y-1">
                    <label className="block font-medium" htmlFor="gym-outreach-phone">Gym WhatsApp number</label>
                    <input id="gym-outreach-phone" type="tel" value={backupPhone}
                      placeholder="+66…" onChange={(event) => setBackupPhone(event.target.value)}
                      className="w-full max-w-[16rem] rounded-md border border-stone-200 bg-white px-3 py-2" />
                    <p className="text-xs text-stone-600">This gym has no WhatsApp number saved yet. Enter it once and it will be reused next time.</p>
                  </div>
                ) : (
                  <p className="text-xs text-stone-600">Gym WhatsApp: +{listedPhone}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {whatsappHref ? (
                    <a
                      href={whatsappHref}
                      className={buttonVariants()}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void saveGymPhone()}
                    >
                      Message gym on WhatsApp
                    </a>
                  ) : (
                    <Button type="button" disabled>
                      Message gym on WhatsApp
                    </Button>
                  )}
                  <Button type="button" onClick={copyDraft} variant="outline">Copy draft</Button>
                </div>
                <label className="block font-medium" htmlFor="gym-outreach-draft">WhatsApp draft</label>
                <textarea
                  id="gym-outreach-draft"
                  readOnly
                  value={message}
                  rows={6}
                  className="w-full rounded-md border border-stone-200 bg-white p-3 text-sm"
                />
                {!fulfillment.canConfirmGym ? (
                  <p className="text-xs text-stone-600">
                    You can still message the gym. Record confirmation after the guest payment is authorized.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-stone-600">This booking is closed, so there is no gym message to send.</p>
            )}
          </div>
        ) : null}

        <dl className="grid gap-3 rounded-md border border-sky-100 bg-white p-3 sm:grid-cols-3">
          <div><dt className="text-xs text-stone-600">Guest total</dt><dd className="font-semibold">{money(booking.total_price)}</dd></div>
          <div><dt className="text-xs text-stone-600">CombatStay fee</dt><dd className="font-semibold">{money(booking.platform_fee)}</dd></div>
          <div><dt className="text-xs text-stone-600">Booked gym share</dt><dd className="font-semibold">{money(gymShare)}</dd></div>
        </dl>

        {fulfillment.manualGym && (fulfillment.canConfirmGym || booking.gym_confirmed_at) ? (
          <div className="space-y-2">
            <label htmlFor="gym-quoted-total" className="block font-medium">Gym’s quoted total ({currency})</label>
            <input id="gym-quoted-total" inputMode="decimal" type="number" min="0" step="0.01"
              placeholder="Optional" value={quote} onChange={(event) => setQuote(event.target.value)}
              className="w-full max-w-[14rem] rounded-md border border-stone-200 bg-white px-3 py-2" />
            {suggestedTotal != null ? (
              <p className={shortfall ? 'font-medium text-amber-900' : 'text-stone-700'}>
                {shortfall ? `The quote is ${money(quotedPrice - gymShare)} above this booking’s gym share. Reconcile this before committing to the price. ` : 'This booking’s gym share covers the quote. '}
                Guest total for future bookings at a {(fulfillment.feeRate * 100).toLocaleString()}% fee: {money(suggestedTotal)}.
              </p>
            ) : null}
            <p className="text-xs text-stone-600">For price review only. This doesn’t change the booking, card hold or package price.</p>
          </div>
        ) : null}

        {fulfillment.canConfirmGym ? (
          <div className="space-y-2">
            <Button type="button" disabled={disabled || saving || shortfall}
              onClick={() => void save('confirm_gym')}>Record gym confirmation</Button>
            <p className="text-xs text-stone-600">
              {paid ? 'Records the gym’s reply on this already-paid booking.' :
                'Sends the guest a dates-confirmed email. Payment follows the existing capture schedule.'}
            </p>
          </div>
        ) : null}

        {booking.platform_paid_out_at ? (
          <p className="font-medium text-emerald-800">
            Gym payout recorded · {new Date(booking.platform_paid_out_at).toLocaleString()}
          </p>
        ) : showPayout ? (
          <div className="space-y-2">
            <p>Transfer the agreed amount outside CombatStay. Record it here once the booked gym share has been paid.</p>
            <Button type="button" variant="outline" disabled={disabled || saving}
              onClick={() => {
                if (window.confirm(`Record ${money(gymShare)} already transferred to the gym? This does not send money.`)) {
                  void save('record_payout')
                }
              }}>Record gym transfer</Button>
          </div>
        ) : fulfillment.manualPayout ? (
          <p className="text-xs text-stone-600">Record the gym transfer after the gym has confirmed and guest payment is collected.</p>
        ) : null}
        {error ? <p role="alert" className="text-rose-800">{error}</p> : null}
        {feedback ? <p role="status" className="text-emerald-800">{feedback}</p> : null}
      </CardContent>
    </Card>
  )
}
