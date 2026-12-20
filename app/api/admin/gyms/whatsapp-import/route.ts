import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/require-admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { gymWhatsAppNumber } from '@/lib/bookings/manual-gym-fulfillment'
import { parseCsvRows } from '@/lib/admin/bulk-gym-import'

export const dynamic = 'force-dynamic'

function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function findWhatsAppHeader(grid: string[][]) {
  const max = Math.min(30, grid.length)
  for (let rowIndex = 0; rowIndex < max; rowIndex++) {
    const header = (grid[rowIndex] || []).map((cell) => cell.trim().toLowerCase())
    const nameIdx = header.findIndex((cell) =>
      ['name', 'gym name', 'gym', 'gym_name'].includes(cell) || cell.includes('gym name'),
    )
    const phoneIdx = header.findIndex((cell) =>
      ['phone', 'whatsapp', 'whatsapp number', 'phone / whatsapp', 'phone/whatsapp', 'number', 'mobile'].includes(cell) ||
      cell.includes('whatsapp') ||
      cell.includes('phone'),
    )
    if (nameIdx >= 0 && phoneIdx >= 0 && nameIdx !== phoneIdx) {
      return { rowIndex, nameIdx, phoneIdx }
    }
  }
  return null
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const csv = typeof body?.csv_text === 'string' ? body.csv_text : ''
  if (!csv.trim()) return NextResponse.json({ error: 'Paste a sheet with gym name and WhatsApp number.' }, { status: 400 })

  const grid = parseCsvRows(csv)
  const headerInfo = findWhatsAppHeader(grid)
  if (!headerInfo) {
    return NextResponse.json({
      error: 'Could not find gym name and WhatsApp number columns. Use headers like Gym Name and Phone / WhatsApp.',
    }, { status: 400 })
  }
  const rows = grid.slice(headerInfo.rowIndex + 1)
  const nameCol = headerInfo.nameIdx
  const phoneCol = headerInfo.phoneIdx

  const db = createAdminClient()
  const { data: gyms, error } = await db.from('gyms').select('id, name, country, public_contact_phone')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const byName = new Map((gyms || []).map((gym) => [normalizeName(gym.name || ''), gym]))
  const updated: string[] = []
  const unmatched: string[] = []
  const invalid: string[] = []

  for (const row of rows) {
    const name = (row[nameCol] || '').trim()
    const phone = (row[phoneCol] || '').trim()
    if (!name && !phone) continue
    const gym = byName.get(normalizeName(name))
    if (!gym) {
      unmatched.push(name || '(blank name)')
      continue
    }
    const normalized = gymWhatsAppNumber(phone, gym.country)
    if (!normalized) {
      invalid.push(name)
      continue
    }
    const { error: updateError } = await db
      .from('gyms')
      .update({ public_contact_phone: `+${normalized}`, updated_at: new Date().toISOString() })
      .eq('id', gym.id)
    if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })
    updated.push(gym.name)
  }

  return NextResponse.json({ updated, unmatched, invalid })
}
