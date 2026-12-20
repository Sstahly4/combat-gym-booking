'use client'

import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { FileSpreadsheet, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { parseXlsxBufferToCsvText } from '@/lib/admin/bulk-gym-import-xlsx'

export default function WhatsAppImportPage() {
  const [csv, setCsv] = useState('')
  const [busy, setBusy] = useState(false)
  const [parsingFile, setParsingFile] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [loadedFileLabel, setLoadedFileLabel] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ updated: string[]; unmatched: string[]; invalid: string[] } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const processFile = useCallback(async (file: File) => {
    setError('')
    setResult(null)
    const lower = file.name.toLowerCase()
    setParsingFile(true)
    try {
      if (lower.endsWith('.csv')) {
        setCsv(await file.text())
        setLoadedFileLabel(file.name)
        return
      }
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        setCsv(await parseXlsxBufferToCsvText(await file.arrayBuffer()))
        setLoadedFileLabel(file.name)
        return
      }
      setError('Please use a .csv, .xlsx, or .xls file.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that file.')
    } finally {
      setParsingFile(false)
    }
  }, [])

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
        Upload a CSV or Excel file with gym name and WhatsApp number. Matching listings get the number saved.
      </p>

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        aria-label="Choose CSV or Excel file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void processFile(file)
          event.target.value = ''
        }}
      />
      <button
        type="button"
        onDragOver={(event) => {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          const file = event.dataTransfer.files?.[0]
          if (file) void processFile(file)
        }}
        onClick={() => fileInputRef.current?.click()}
        className={cn(
          'mt-4 flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-8 text-center text-sm transition-colors',
          dragOver
            ? 'border-[#003580] bg-blue-50/60 text-stone-900'
            : 'border-stone-200 bg-stone-50/50 text-stone-600 hover:border-stone-300 hover:bg-stone-50',
        )}
      >
        {parsingFile ? (
          <span className="flex items-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            Reading file…
          </span>
        ) : (
          <>
            <FileSpreadsheet className="mb-2 h-6 w-6 text-stone-500" aria-hidden />
            <span className="font-medium text-stone-800">Drop a file here or click to browse</span>
            <span className="mt-1 text-xs text-stone-500">.csv, .xlsx, or .xls</span>
            {loadedFileLabel ? (
              <span className="mt-2 rounded-full bg-white px-3 py-1 text-xs font-medium text-stone-700 shadow-sm">
                Loaded: {loadedFileLabel}
              </span>
            ) : null}
          </>
        )}
      </button>

      <textarea
        value={csv}
        onChange={(event) => setCsv(event.target.value)}
        rows={10}
        placeholder={'Gym Name,Phone / WhatsApp\nBangtao Muay Thai & MMA,+66 81 234 5678'}
        className="mt-4 w-full rounded-md border border-stone-200 p-3 font-mono text-sm"
      />
      <Button className="mt-3" disabled={busy || parsingFile || !csv.trim()} onClick={() => void submit()}>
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
