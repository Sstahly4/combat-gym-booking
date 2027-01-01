import { beforeEach, describe, expect, it, vi } from 'vitest'

const fromMock = vi.fn()
const attachReviewStatsMock = vi.fn(async (gyms: unknown[]) => gyms)

vi.mock('@/lib/supabase/public-server', () => ({
  createPublicClient: () => ({ from: fromMock }),
}))

vi.mock('@/lib/reviews/attach-review-stats-public', () => ({
  attachReviewStatsPublic: (gyms: unknown[]) => attachReviewStatsMock(gyms),
}))

vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}))

describe('loadThailandGuidePool', () => {
  beforeEach(() => {
    fromMock.mockReset()
    attachReviewStatsMock.mockClear()
    vi.resetModules()
  })

  it('throws on Supabase errors instead of returning an empty list', async () => {
    fromMock.mockReturnValue({
      select: () => ({
        in: () => ({
          ilike: async () => ({ data: null, error: { message: 'connection reset' } }),
        }),
      }),
    })

    const { loadThailandGuidePool } = await import('@/lib/guides/thailand-gyms')
    await expect(loadThailandGuidePool()).rejects.toThrow(/Thailand guide pool fetch failed/)
  })

  it('returns gyms when the query succeeds', async () => {
    const rows = [
      {
        id: 'g1',
        name: 'Test Gym',
        city: 'Phuket',
        country: 'Thailand',
        images: [{ url: '/a.jpg', order: 1 }],
      },
    ]
    fromMock.mockReturnValue({
      select: () => ({
        in: () => ({
          ilike: async () => ({ data: rows, error: null }),
        }),
      }),
    })

    const { loadThailandGuidePool } = await import('@/lib/guides/thailand-gyms')
    const gyms = await loadThailandGuidePool()
    expect(gyms).toHaveLength(1)
    expect(gyms[0]?.id).toBe('g1')
  })
})
