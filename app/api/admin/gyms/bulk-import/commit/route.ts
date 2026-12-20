/**
 * Admin: apply bulk gym import after preview (idempotent per batch_id).
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/require-admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { revalidateGymCache } from '@/lib/seo/revalidate-gym'
import { gymWhatsAppNumber } from '@/lib/bookings/manual-gym-fulfillment'
import {
  attachDuplicates,
  buildParsedRowsFromGrid,
  parseCsvRows,
  resolutionValidForRow,
  toCatalogEntry,
  type BulkImportParsedRow,
  type BulkImportRowResolution,
} from '@/lib/admin/bulk-gym-import'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(s: string): boolean {
  return UUID_RE.test(s)
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.response

  let body: {
    batch_id?: unknown
    csv_text?: unknown
    default_country?: unknown
    resolutions?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const batch_id = typeof body.batch_id === 'string' ? body.batch_id.trim() : ''
  const csv_text = typeof body.csv_text === 'string' ? body.csv_text : ''
  const default_country = typeof body.default_country === 'string' ? body.default_country : ''
  const resolutionsRaw = body.resolutions

  if (!batch_id || !isUuid(batch_id)) {
    return NextResponse.json({ error: 'batch_id must be a UUID' }, { status: 400 })
  }
  if (!csv_text.trim()) {
    return NextResponse.json({ error: 'csv_text is required' }, { status: 400 })
  }
  if (!Array.isArray(resolutionsRaw)) {
    return NextResponse.json({ error: 'resolutions must be an array' }, { status: 400 })
  }

  const admin = createAdminClient()

  const { data: priorBatch, error: priorErr } = await admin
    .from('gym_bulk_import_batches')
    .select('summary')
    .eq('id', batch_id)
    .maybeSingle()

  if (priorErr) {
    return NextResponse.json({ error: priorErr.message }, { status: 500 })
  }
  if (priorBatch) {
    return NextResponse.json({
      already_committed: true as const,
      summary: priorBatch.summary,
    })
  }

  const { error: delOrphansErr } = await admin
    .from('gyms')
    .delete()
    .eq('bulk_import_batch_id', batch_id)
    .eq('owner_id', auth.user.id)

  if (delOrphansErr) {
    return NextResponse.json({ error: delOrphansErr.message }, { status: 500 })
  }

  const grid = parseCsvRows(csv_text)
  const { rows: baseRows, header_error } = buildParsedRowsFromGrid(grid, default_country.trim())
  if (header_error) {
    return NextResponse.json({ error: header_error }, { status: 400 })
  }

  const { data: gyms, error: gymErr } = await admin
    .from('gyms')
    .select('id, name, address, city, country, google_maps_link, disciplines, verification_status')

  if (gymErr) {
    return NextResponse.json({ error: gymErr.message }, { status: 500 })
  }

  const catalog = (gyms ?? []).map((g) => toCatalogEntry(g))
  const rows = attachDuplicates(baseRows, catalog)

  const resolutions: BulkImportRowResolution[] = []
  for (const item of resolutionsRaw) {
    if (!item || typeof item !== 'object') {
      return NextResponse.json({ error: 'Each resolution must be an object' }, { status: 400 })
    }
    const o = item as Record<string, unknown>
    const row_index = typeof o.row_index === 'number' ? o.row_index : Number(o.row_index)
    const action = o.action
    const existing_gym_id = typeof o.existing_gym_id === 'string' ? o.existing_gym_id : undefined
    if (!Number.isInteger(row_index) || row_index < 1) {
      return NextResponse.json({ error: 'Invalid row_index in resolutions' }, { status: 400 })
    }
    if (
      action !== 'create' &&
      action !== 'skip' &&
      action !== 'update' &&
      action !== 'create_anyway'
    ) {
      return NextResponse.json({ error: 'Invalid action in resolutions' }, { status: 400 })
    }
    resolutions.push({
      row_index,
      action,
      existing_gym_id,
    })
  }

  const resByIndex = new Map<number, BulkImportRowResolution>()
  for (const r of resolutions) {
    if (resByIndex.has(r.row_index)) {
      return NextResponse.json(
        { error: `Duplicate resolution for row_index ${r.row_index}` },
        { status: 400 },
      )
    }
    resByIndex.set(r.row_index, r)
  }

  for (const row of rows) {
    if (!resByIndex.has(row.rowIndex)) {
      return NextResponse.json(
        { error: `Missing resolution for spreadsheet row ${row.rowIndex}` },
        { status: 400 },
      )
    }
  }
  for (const r of resolutions) {
    if (!rows.some((row) => row.rowIndex === r.row_index)) {
      return NextResponse.json(
        { error: `Resolution references unknown row_index ${r.row_index}` },
        { status: 400 },
      )
    }
  }

  for (const row of rows) {
    const res = resByIndex.get(row.rowIndex)!
    if (row.errors.length > 0 && res.action === 'skip') continue
    if (row.errors.length > 0) {
      return NextResponse.json(
        { error: `Row ${row.rowIndex} has parse errors; fix the CSV and preview again.` },
        { status: 400 },
      )
    }
    const v = resolutionValidForRow(row, res)
    if (v) {
      return NextResponse.json({ error: `Row ${row.rowIndex}: ${v}` }, { status: 400 })
    }
  }

  const created_ids: string[] = []
  const updated_ids: string[] = []
  const skipped_row_indexes: number[] = []
  const numbers_added: Array<{ gym_id: string; name: string; phone: string }> = []
  const already_had_number: Array<{ gym_id: string; name: string; phone: string }> = []
  const no_usable_number: Array<{ gym_id: string; name: string; sheet_value: string | null }> = []
  const skipped_rows: Array<{ row_index: number; name: string; reason: string }> = []

  const insertPayload = (row: BulkImportParsedRow) => ({
    owner_id: auth.user.id,
    name: row.name,
    description: null as string | null,
    address: row.address,
    city: row.city,
    country: row.country,
    disciplines: row.disciplines,
    offers_accommodation: row.offers_accommodation,
    google_maps_link: row.google_maps_link,
    public_contact_phone: (() => {
      const phone = gymWhatsAppNumber(row.public_contact_phone, row.country)
      return phone ? `+${phone}` : row.public_contact_phone
    })(),
    instagram_link: row.instagram_link,
    facebook_link: row.facebook_link,
    amenities: {} as Record<string, unknown>,
    status: 'pending' as const,
    verification_status: 'draft' as const,
    stripe_connect_verified: false,
    admin_approved: false,
    price_per_day: 0,
    currency: 'USD',
    bulk_import_batch_id: batch_id,
  })

  const rollbackCreates = async () => {
    if (created_ids.length === 0) return
    await admin.from('gyms').delete().in('id', created_ids)
  }

  try {
    for (const row of rows) {
      const res = resByIndex.get(row.rowIndex)!
      if (res.action === 'skip') {
        skipped_row_indexes.push(row.rowIndex)
        skipped_rows.push({
          row_index: row.rowIndex,
          name: row.name || '(blank name)',
          reason: row.errors.length ? row.errors.join(' ') : 'Not found on the site',
        })
        continue
      }
      if (res.action === 'update' && res.existing_gym_id) {
        const { data: existing, error: existingErr } = await admin
          .from('gyms')
          .select('id, name, address, city, country, google_maps_link, public_contact_phone, facebook_link, instagram_link, disciplines, offers_accommodation')
          .eq('id', res.existing_gym_id)
          .maybeSingle()
        if (existingErr || !existing) {
          await rollbackCreates()
          return NextResponse.json({ error: existingErr?.message || 'Existing gym not found' }, { status: 500 })
        }

        const patch: Record<string, unknown> = {}
        if (row.name && row.name !== existing.name && !existing.name) patch.name = row.name
        if (row.address && !existing.address) patch.address = row.address
        if (row.city && !existing.city) patch.city = row.city
        if (row.country && !existing.country) patch.country = row.country
        if (row.google_maps_link && !existing.google_maps_link) patch.google_maps_link = row.google_maps_link
        if (existing.public_contact_phone) {
          already_had_number.push({ gym_id: existing.id, name: existing.name, phone: existing.public_contact_phone })
        } else {
          const phone = gymWhatsAppNumber(row.public_contact_phone, existing.country || row.country)
          if (phone) {
            patch.public_contact_phone = `+${phone}`
            numbers_added.push({ gym_id: existing.id, name: existing.name, phone: `+${phone}` })
          } else {
            no_usable_number.push({ gym_id: existing.id, name: existing.name, sheet_value: row.public_contact_phone })
          }
        }
        if (row.facebook_link && !existing.facebook_link) patch.facebook_link = row.facebook_link
        if (row.instagram_link && !existing.instagram_link) patch.instagram_link = row.instagram_link
        if (row.disciplines.length && !(existing.disciplines || []).length) patch.disciplines = row.disciplines
        if (row.offers_accommodation && !existing.offers_accommodation) patch.offers_accommodation = true

        const { error: upErr } = Object.keys(patch).length
          ? await admin.from('gyms').update(patch).eq('id', res.existing_gym_id)
          : { error: null }

        if (upErr) {
          await rollbackCreates()
          return NextResponse.json({ error: upErr.message }, { status: 500 })
        }
        updated_ids.push(res.existing_gym_id)
        revalidateGymCache(res.existing_gym_id)
      }
    }

    for (const row of rows) {
      const res = resByIndex.get(row.rowIndex)!
      if (res.action === 'skip' || res.action === 'update') continue
      if (res.action !== 'create' && res.action !== 'create_anyway') continue

      const { data: created, error: insErr } = await admin
        .from('gyms')
        .insert(insertPayload(row))
        .select('id')
        .single()

      if (insErr || !created?.id) {
        await rollbackCreates()
        return NextResponse.json(
          { error: insErr?.message || 'Insert failed' },
          { status: 500 },
        )
      }
      created_ids.push(created.id)
      revalidateGymCache(created.id)
    }

    const summary = {
      created_ids,
      updated_ids,
      skipped_row_indexes,
      created_count: created_ids.length,
      updated_count: updated_ids.length,
      skipped_count: skipped_row_indexes.length,
      numbers_added,
      already_had_number,
      no_usable_number,
      skipped_rows,
    }

    const { error: batchErr } = await admin.from('gym_bulk_import_batches').insert({
      id: batch_id,
      admin_user_id: auth.user.id,
      summary,
    })

    if (batchErr) {
      if (batchErr.code === '23505') {
        const { data: existing } = await admin
          .from('gym_bulk_import_batches')
          .select('summary')
          .eq('id', batch_id)
          .maybeSingle()
        await rollbackCreates()
        return NextResponse.json({
          already_committed: true as const,
          summary: existing?.summary ?? summary,
        })
      }
      await rollbackCreates()
      return NextResponse.json({ error: batchErr.message }, { status: 500 })
    }

    return NextResponse.json({ success: true as const, summary })
  } catch (e) {
    await rollbackCreates()
    const message = e instanceof Error ? e.message : 'Commit failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
