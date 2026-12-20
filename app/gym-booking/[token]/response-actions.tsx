'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'

export function GymBookingResponseActions({ token }: { token: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [claimListing, setClaimListing] = useState(false)
  const [suggestion, setSuggestion] = useState('')
  const [showSuggest, setShowSuggest] = useState(false)

  async function submit(action: 'accept' | 'decline' | 'suggest') {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/gym-booking/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, suggestion, reason: 'The gym declined this request.' }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not save this reply.')
      if (action === 'accept') {
        setDone('Booking accepted. The guest payment has been captured.')
        setClaimListing(!!body.claimListing)
      } else if (action === 'decline') {
        setDone('Booking declined. The guest card hold has been released.')
      } else {
        setDone('Thanks. CombatStay will follow up on the dates or price you suggested.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this reply.')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="space-y-3">
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{done}</p>
        {claimListing ? (
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
            Claim your listing to get these booking requests automatically.
            <a href="/owners" className="mt-2 block font-medium underline">Claim your listing</a>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <Button className="w-full" disabled={busy} onClick={() => void submit('accept')}>Accept</Button>
      <Button className="w-full" variant="outline" disabled={busy} onClick={() => void submit('decline')}>Decline</Button>
      <Button className="w-full" variant="outline" disabled={busy} onClick={() => setShowSuggest(true)}>
        Suggest other dates/price
      </Button>
      {showSuggest ? (
        <div className="space-y-2">
          <textarea
            value={suggestion}
            onChange={(event) => setSuggestion(event.target.value)}
            rows={3}
            className="w-full rounded-md border border-stone-200 p-3 text-sm"
            placeholder="Tell us the dates or price you can offer"
          />
          <Button className="w-full" disabled={busy || !suggestion.trim()} onClick={() => void submit('suggest')}>
            Send suggestion
          </Button>
        </div>
      ) : null}
    </div>
  )
}
