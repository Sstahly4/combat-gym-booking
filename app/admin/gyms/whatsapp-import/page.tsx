'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function WhatsAppImportPage() {
  const [csv, setCsv] = useState('Gym Name,Phone / WhatsApp\n')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ updated: string[]; unmatched: string[]; invalid: string[] } | null>(null)

  async function submit() {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const response = await fetch('/api/admin/gyms/whatsapp-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv_text: csv }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Import failed')
      setResult(body)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/admin/gyms" className="text-sm text-stone-600 hover:underline">← All gyms</Link>
      <h1 className="mt-3 text-2xl font-semibold">Import gym WhatsApp numbers</h1>
      <p className="mt-2 text-sm text-stone-600">
        Paste a sheet with gym name and WhatsApp number. Matching listings get the number saved. You can also add a number on each gym’s property details.
      </p>
      <textarea
        value={csv}
        onChange={(event) => setCsv(event.target.value)}
        rows={12}
        className="mt-4 w-full rounded-md border border-stone-200 p-3 font-mono text-sm"
      />
      <Button className="mt-3" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Importing…' : 'Import numbers'}
      </Button>
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      {result ? (
        <div className="mt-4 space-y-2 text-sm">
          <p>Updated {result.updated.length} gyms.</p>
          {result.unmatched.length ? <p>No listing match: {result.unmatched.join(', ')}</p> : null}
          {result.invalid.length ? <p>Need a country code: {result.invalid.join(', ')}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
