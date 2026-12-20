/**
 * Read the worksheet that looks most like a gym import sheet into a string grid,
 * then CSV text for the existing bulk-import pipeline. Kept separate so `xlsx`
 * loads only when this path is used (dynamic import).
 */
import {
  coerceGridToStrings,
  findHeaderRowIndex,
  gridToCsv,
  resolveHeaderIndices,
} from '@/lib/admin/bulk-gym-import'

function sheetScore(grid: string[][]): number {
  if (grid.length < 2) return 0
  const headerIdx = findHeaderRowIndex(grid)
  const idx = resolveHeaderIndices((grid[headerIdx] ?? []).map((c) => String(c ?? '')))
  let score = 0
  if (idx.name !== -1) score += 2
  if (idx.city !== -1) score += 2
  if (idx.phone !== -1) score += 3
  if (idx.gym_id !== -1) score += 2
  if (idx.disciplines !== -1) score += 1
  return score
}

export async function parseXlsxBufferToGrid(buffer: ArrayBuffer): Promise<string[][]> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buffer, { type: 'array' })
  if (!wb.SheetNames.length) {
    throw new Error('This workbook has no sheets.')
  }

  let bestGrid: string[][] = []
  let bestScore = -1
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName]
    if (!sheet) continue
    const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
    }) as unknown[][]
    const grid = coerceGridToStrings(raw)
    while (grid.length && grid[grid.length - 1].every((c) => c.trim() === '')) {
      grid.pop()
    }
    const score = sheetScore(grid)
    if (score > bestScore) {
      bestScore = score
      bestGrid = grid
    }
  }

  if (bestGrid.length < 2) {
    throw new Error('The workbook needs a header row and at least one data row.')
  }
  return bestGrid
}

export async function parseXlsxBufferToCsvText(buffer: ArrayBuffer): Promise<string> {
  const grid = await parseXlsxBufferToGrid(buffer)
  return gridToCsv(grid)
}
