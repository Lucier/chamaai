import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))
const db = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  withTransaction: vi.fn(),
  PG_UNIQUE_VIOLATION: '23505',
}))
vi.mock('./db', () => db)
const auth = vi.hoisted(() => ({ getAdmin: vi.fn(), requireAdmin: vi.fn() }))
vi.mock('./auth', () => auth)
vi.mock('@/server/auth', () => auth)
vi.mock('@/server/bot', () => ({ BOT_BLOCKED: 'bot', isBot: vi.fn().mockResolvedValue(false) }))
vi.mock('@/server/rate-limit', () => ({ clientIp: vi.fn(), rateLimit: vi.fn(), TOO_MANY: 'x' }))
const mutationsSpy = vi.hoisted(() => ({ approveReview: vi.fn(), deleteReview: vi.fn() }))
vi.mock('@/server/mutations', async (importActual) => ({
  ...(await importActual<typeof import('./mutations')>()),
  ...mutationsSpy,
}))

const UUID = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'
const sqlOf = (mock: typeof db.query) => mock.mock.calls.map((c) => String(c[0])).join('\n')

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x'
})

beforeEach(() => {
  db.query.mockReset().mockResolvedValue([])
  db.queryOne.mockReset().mockResolvedValue(null)
  auth.getAdmin.mockReset()
  auth.requireAdmin.mockReset().mockResolvedValue({ id: 'a', email: 'admin@exemplo.com' })
  mutationsSpy.approveReview.mockReset()
  mutationsSpy.deleteReview.mockReset()
})

describe('o público só enxerga avaliações aprovadas', () => {
  it('a lista de avaliações do perfil (e a contagem dela) filtra status = approved', async () => {
    const { getReviewsPage } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 3 }) // há avaliações: a consulta da página roda
    await getReviewsPage(UUID)
    expect(sqlOf(db.queryOne)).toMatch(/from reviews where provider_id = \$1 and status = 'approved'/)
    expect(sqlOf(db.query)).toMatch(/from reviews where provider_id = \$1 and status = 'approved'/)
  })

  it('o gráfico de notas do perfil só conta aprovadas', async () => {
    const { getReviewDistribution } = await import('./queries')
    await getReviewDistribution(UUID)
    expect(sqlOf(db.query)).toMatch(/from reviews where provider_id = \$1 and status = 'approved' group by stars/)
  })

  it('a nota e a contagem do prestador (busca e perfil) só somam aprovadas', async () => {
    const { getProvider, searchProviders } = await import('./queries')
    db.queryOne.mockImplementation(async (sql: string) =>
      /count\(\*\)::int as n from providers/.test(sql) ? { n: 5 } : null,
    )
    await getProvider(UUID)
    await searchProviders({ q: '', categoria: '', cidade: '', ordem: 'avaliacao' })
    const sql = [...db.queryOne.mock.calls, ...db.query.mock.calls]
      .map((c) => String(c[0]))
      .filter((s) => s.includes('avg_stars')) // as duas consultas que trazem a nota do prestador
    expect(sql.length).toBe(2)
    for (const s of sql) expect(s).toMatch(/from reviews where status = 'approved' group by provider_id/)
  })

  it('o painel do admin vê todas, com as pendentes primeiro', async () => {
    const { getAdminData } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({
      providers_pending: 0,
      providers_approved: 1,
      providers_other: 0,
      reviews_pending: 1,
      reviews_published: 2,
      reviews_avg: 4,
      quotes: 0,
    })
    const { summary } = await getAdminData('avaliacoes', 1)
    // a média e a contagem do painel seguem o que os clientes veem: só as publicadas
    expect(summary).toMatchObject({ reviewsPending: 1, reviewsPublished: 2, reviewsAvg: 4 })
    const sql = sqlOf(db.query)
    expect(sql).toMatch(/r\.status/)
    expect(sql).toMatch(/order by \(r\.status = 'pending'\) desc/)
  })
})

describe('avaliação nova', () => {
  it('é gravada como pending (não vai direto para o ar)', async () => {
    const { insertReview } = await import('./mutations')
    db.queryOne.mockResolvedValueOnce({ n: 0 }).mockResolvedValueOnce({ id: 'novo' })
    await insertReview({ providerId: UUID, author: 'Ana', stars: 5, comment: null, deviceId: 'aparelho-123' })
    const insert = String(db.queryOne.mock.calls[1]![0])
    expect(insert).toMatch(/insert into reviews \(provider_id, author, stars, comment, device_id, status\)/)
    expect(insert).toMatch(/\$5, 'pending'/)
  })

  it('a migração deixa as existentes aprovadas e o padrão novo em pending', async () => {
    const { readFileSync } = await import('node:fs')
    const sql = readFileSync('db/migrations/0007_review_moderation.sql', 'utf8')
    expect(sql).toMatch(/add column status text not null default 'approved'/)
    expect(sql).toMatch(/alter column status set default 'pending'/)
    expect(sql).toMatch(/check \(status in \('pending', 'approved'\)\)/)
  })

  it('aprovar muda só o status, pelo id', async () => {
    const { approveReview } = await vi.importActual<typeof import('./mutations')>('./mutations')
    db.queryOne.mockResolvedValueOnce({ id: UUID })
    expect(await approveReview(UUID)).toBe(true)
    expect(String(db.queryOne.mock.calls[0]![0])).toMatch(/update reviews set status = 'approved' where id = \$1/)
    db.queryOne.mockResolvedValueOnce(null)
    expect(await approveReview(UUID)).toBe(false)
  })
})

describe('ação approveReview (só o admin)', () => {
  it('sem sessão de admin, não aprova nada', async () => {
    auth.getAdmin.mockResolvedValue(null)
    const { approveReview } = await import('@/actions/admin')
    expect(await approveReview(UUID)).toMatchObject({ ok: false })
    expect(mutationsSpy.approveReview).not.toHaveBeenCalled()
  })

  it('rejeita id que não é UUID', async () => {
    auth.getAdmin.mockResolvedValue({ id: 'a', email: 'admin@exemplo.com' })
    const { approveReview } = await import('@/actions/admin')
    expect(await approveReview("x'; drop table reviews;--")).toEqual({ ok: false, message: 'Dados inválidos.' })
    expect(mutationsSpy.approveReview).not.toHaveBeenCalled()
  })

  it('com admin e id válido, aprova; avaliação que não existe mais devolve erro amigável', async () => {
    auth.getAdmin.mockResolvedValue({ id: 'a', email: 'admin@exemplo.com' })
    const { approveReview } = await import('@/actions/admin')
    mutationsSpy.approveReview.mockResolvedValueOnce(true)
    expect(await approveReview(UUID)).toEqual({ ok: true })
    mutationsSpy.approveReview.mockResolvedValueOnce(false)
    expect(await approveReview(UUID)).toMatchObject({ ok: false })
  })
})
