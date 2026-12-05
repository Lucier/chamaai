import { beforeEach, describe, expect, it, vi } from 'vitest'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ getOrCreateDeviceId: vi.fn() }))
vi.mock('@/server/bot', () => ({ BOT_BLOCKED: 'bot', isBot: vi.fn().mockResolvedValue(false) }))
vi.mock('@/server/mutations', () => ({ insertQuote: vi.fn(), insertReview: vi.fn() }))
const profile = vi.hoisted(() => ({ loadProfile: vi.fn() }))
vi.mock('@/server/profile', () => profile)
const queries = vi.hoisted(() => ({ getReviewsPage: vi.fn() }))
vi.mock('@/server/queries', () => queries)
const limiter = vi.hoisted(() => ({
  clientIp: vi.fn(),
  rateLimit: vi.fn(),
  rateLimitLocal: vi.fn(),
  TOO_MANY: 'Muitas tentativas em pouco tempo.',
}))
vi.mock('@/server/rate-limit', () => limiter)

const UUID = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'
const review = {
  id: 'r1',
  providerId: UUID,
  author: 'Ana',
  stars: 5,
  comment: null,
  createdAt: '2026-01-01T00:00:00.000Z',
}

beforeEach(() => {
  profile.loadProfile.mockReset().mockResolvedValue({ provider: { id: UUID }, isAdmin: false })
  queries.getReviewsPage.mockReset().mockResolvedValue({ items: [review], total: 11, hasMore: false })
  limiter.clientIp.mockReset().mockResolvedValue('203.0.113.9')
  limiter.rateLimitLocal.mockReset().mockReturnValue(true)
})

describe('loadMoreReviews ("Ver mais avaliações")', () => {
  it('devolve a página pedida e se há mais', async () => {
    const { loadMoreReviews } = await import('@/actions/engagement')
    expect(await loadMoreReviews(UUID, 2)).toEqual({ ok: true, data: { reviews: [review], hasMore: false } })
    expect(queries.getReviewsPage).toHaveBeenCalledWith(UUID, 2)
  })

  it('recusa id e página inválidos sem consultar nada', async () => {
    const { loadMoreReviews } = await import('@/actions/engagement')
    for (const [id, page] of [
      ["x'; drop table reviews;--", 2],
      [UUID, 0],
      [UUID, -1],
      [UUID, 1.5],
      [UUID, '2'],
      [UUID, undefined],
      [UUID, 1e9],
    ] as const) {
      expect(await loadMoreReviews(id, page)).toEqual({ ok: false, message: 'Dados inválidos.' })
    }
    expect(profile.loadProfile).not.toHaveBeenCalled()
    expect(queries.getReviewsPage).not.toHaveBeenCalled()
  })

  it('perfil que não é público (pausado, recusado, inexistente) não entrega avaliações', async () => {
    const { loadMoreReviews } = await import('@/actions/engagement')
    profile.loadProfile.mockResolvedValueOnce(null)
    expect(await loadMoreReviews(UUID, 2)).toMatchObject({ ok: false, message: 'Esse perfil não está disponível.' })
    expect(queries.getReviewsPage).not.toHaveBeenCalled()
  })

  it('respeita o limite de chamadas por minuto', async () => {
    const { loadMoreReviews } = await import('@/actions/engagement')
    limiter.rateLimitLocal.mockReturnValueOnce(false)
    expect(await loadMoreReviews(UUID, 2)).toEqual({ ok: false, message: limiter.TOO_MANY })
    expect(queries.getReviewsPage).not.toHaveBeenCalled()
  })

  it('erro no banco vira mensagem amigável (sem vazar detalhe)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { loadMoreReviews } = await import('@/actions/engagement')
    queries.getReviewsPage.mockRejectedValueOnce(new Error('connection refused 10.0.0.5'))
    const res = await loadMoreReviews(UUID, 2)
    expect(res).toEqual({ ok: false, message: 'Não foi possível carregar mais avaliações.' })
    expect(JSON.stringify(res)).not.toContain('10.0.0.5')
    log.mockRestore()
  })
})
