import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_SIZE } from '@/lib/pagination'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), PG_UNIQUE_VIOLATION: '23505' }))
vi.mock('./db', () => db)
const auth = vi.hoisted(() => ({ requireAdmin: vi.fn() }))
vi.mock('./auth', () => auth)
vi.mock('./uploads', () => ({ photoUrl: (u: string) => u }))

const UUID = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'
const filters = { q: '', categoria: '', cidade: '', ordem: 'avaliacao' as const }
const providerRow = (i: number) => ({
  id: `p${i}`,
  created_at: new Date('2026-01-01'),
  name: `Prestador ${i}`,
  whatsapp: '5589999999999',
  category: 'Eletricista',
  city: 'Picos',
  price: 80,
  description: 'x'.repeat(30),
  photos: [],
  status: 'approved',
  avg_stars: null,
  review_count: 0,
})
const lastCall = (m: typeof db.query) => m.mock.calls[m.mock.calls.length - 1] as [string, unknown[]]

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x'
})

beforeEach(() => {
  db.query.mockReset().mockResolvedValue([])
  db.queryOne.mockReset().mockResolvedValue(null)
  auth.requireAdmin.mockReset().mockResolvedValue({ id: 'a', email: 'admin@exemplo.com' })
})

describe('busca pública paginada', () => {
  it('conta com o mesmo filtro e busca só a página pedida (limit/offset)', async () => {
    const { searchProviders } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 30 })
    db.query.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => providerRow(i)))
    const r = await searchProviders({ ...filters, categoria: 'Eletricista', q: 'tomada' }, 2)

    const [countSql, countParams] = db.queryOne.mock.calls[0] as [string, unknown[]]
    const [listSql, listParams] = lastCall(db.query)
    // o count e a lista usam o MESMO where (e os mesmos parâmetros do filtro)
    // o último " where " é o do filtro (a consulta da lista tem outro, dentro da subconsulta das notas)
    const where = (sql: string) =>
      sql
        .slice(sql.lastIndexOf(' where ') + 7)
        .split(' order by ')[0]!
        .split(' limit ')[0]
    expect(where(countSql)).toBe(where(listSql))
    expect(listParams.slice(0, countParams.length)).toEqual(countParams)
    // limit e offset vão como parâmetros (nunca concatenados no SQL)
    expect(listSql).toMatch(/limit \$\d+ offset \$\d+/)
    expect(listParams.slice(-2)).toEqual([PAGE_SIZE.search, PAGE_SIZE.search]) // página 2 => pula 12
    expect(r).toMatchObject({ total: 30, page: 2, pageCount: 3, pageSize: PAGE_SIZE.search })
    expect(r.items).toHaveLength(12)
  })

  it('página além do fim é limitada à última (nunca vem vazia com resultados existindo)', async () => {
    const { searchProviders } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 25 })
    const r = await searchProviders(filters, 999)
    expect(r.page).toBe(3)
    expect(lastCall(db.query)[1].slice(-2)).toEqual([PAGE_SIZE.search, 24])
  })

  it('sem resultados: não consulta a lista', async () => {
    const { searchProviders } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 0 })
    const r = await searchProviders({ ...filters, q: 'nada' }, 5)
    expect(db.query).not.toHaveBeenCalled()
    expect(r).toMatchObject({ total: 0, page: 1, pageCount: 1, items: [] })
  })

  it('toda ordenação desempata por id (sem isso, empates trocam de lugar entre páginas)', async () => {
    const { searchProviders } = await import('./queries')
    for (const ordem of ['avaliacao', 'preco', 'recentes'] as const) {
      db.queryOne.mockResolvedValueOnce({ n: 5 })
      await searchProviders({ ...filters, ordem }, 1)
      expect(lastCall(db.query)[0]).toMatch(/order by .*p\.id limit/s)
    }
  })
})

describe('avaliações do perfil paginadas', () => {
  it('a página 2 pula as 10 primeiras e avisa que há mais', async () => {
    const { getReviewsPage } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 35 })
    db.query.mockResolvedValueOnce(
      Array.from({ length: 10 }, (_, i) => ({
        id: `r${i}`,
        provider_id: UUID,
        author: 'Ana',
        stars: 5,
        comment: null,
        created_at: new Date(),
      })),
    )
    const r = await getReviewsPage(UUID, 2)
    expect(lastCall(db.query)[1]).toEqual([UUID, PAGE_SIZE.reviews, PAGE_SIZE.reviews])
    expect(lastCall(db.query)[0]).toMatch(/order by created_at desc, id desc limit/)
    expect(r).toMatchObject({ total: 35, hasMore: true })
    expect(r.items).toHaveLength(10)
  })

  it('a última página não tem "mais"', async () => {
    const { getReviewsPage } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 12 })
    // 12 avaliações, 10 por página: a página 2 tem as 2 que sobram
    const row = (id: string) => ({
      id,
      provider_id: UUID,
      author: 'A',
      stars: 4,
      comment: 'ok',
      created_at: new Date(),
    })
    db.query.mockResolvedValueOnce([row('a'), row('b')])
    expect(await getReviewsPage(UUID, 2)).toMatchObject({ hasMore: false, total: 12 })
  })

  it('além do fim devolve vazio (e NÃO a última página de novo: duplicaria avaliações na tela)', async () => {
    const { getReviewsPage } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ n: 12 })
    expect(await getReviewsPage(UUID, 9)).toEqual({ items: [], total: 12, hasMore: false })
    expect(db.query).not.toHaveBeenCalled()
  })

  it('o gráfico de notas vem do banco, com zero nas notas sem avaliação', async () => {
    const { getReviewDistribution } = await import('./queries')
    db.query.mockResolvedValueOnce([
      { stars: 5, n: 7 },
      { stars: 3, n: 2 },
    ])
    expect(await getReviewDistribution(UUID)).toEqual({ 1: 0, 2: 0, 3: 2, 4: 0, 5: 7 })
  })
})

describe('painel do admin paginado', () => {
  const summaryRow = {
    providers_pending: 25,
    providers_approved: 45,
    providers_other: 3,
    reviews_pending: 2,
    reviews_published: 58,
    reviews_avg: 4.25,
    quotes: 41,
  }

  it('os totais vêm do banco (contagens), de todas as abas', async () => {
    const { getAdminData } = await import('./queries')
    db.queryOne.mockResolvedValueOnce(summaryRow)
    const { summary } = await getAdminData('aprovados', 1)
    expect(summary).toMatchObject({
      providersPending: 25,
      providersApproved: 45,
      providersOther: 3,
      reviewsPending: 2,
      reviewsPublished: 58,
      reviewsAvg: 4.25,
      quotes: 41,
    })
    expect(String(db.queryOne.mock.calls[0]![0])).toMatch(/count\(\*\)/)
  })

  it.each([
    ['pendentes', ['pending'], PAGE_SIZE.adminCards, 25],
    ['aprovados', ['approved'], PAGE_SIZE.adminRows, 45],
    ['outros', ['paused', 'rejected'], PAGE_SIZE.adminRows, 3],
  ] as const)(
    'aba %s: filtra o status no banco e usa o tamanho de página certo',
    async (tab, statuses, size, total) => {
      const { getAdminData } = await import('./queries')
      db.queryOne.mockResolvedValueOnce(summaryRow)
      db.query.mockResolvedValueOnce([providerRow(1)])
      const { view } = await getAdminData(tab, 2)
      const [sql, params] = lastCall(db.query)
      expect(sql).toMatch(/p\.status = any\(\$1::text\[\]\) order by p\.created_at desc, p\.id limit \$2 offset \$3/)
      expect(params[0]).toEqual(statuses)
      expect(params[1]).toBe(size)
      expect(view).toMatchObject({ kind: 'providers', page: { total, pageSize: size } })
    },
  )

  it('aba vazia: não consulta a lista; página além do fim é limitada à última', async () => {
    const { getAdminData } = await import('./queries')
    db.queryOne.mockResolvedValueOnce({ ...summaryRow, providers_other: 0 })
    const empty = await getAdminData('outros', 4)
    expect(db.query).not.toHaveBeenCalled()
    expect(empty.view.page).toMatchObject({ total: 0, page: 1, items: [] })

    db.queryOne.mockResolvedValueOnce(summaryRow)
    const far = await getAdminData('orcamentos', 99) // 41 pedidos / 20 = 3 páginas
    expect(far.view.page.page).toBe(3)
    expect(lastCall(db.query)[1]).toEqual([PAGE_SIZE.adminRows, 40])
  })

  it('avaliações: pendentes primeiro, com desempate por id; orçamentos: mais novos primeiro, com desempate', async () => {
    const { getAdminData } = await import('./queries')
    db.queryOne.mockResolvedValueOnce(summaryRow)
    await getAdminData('avaliacoes', 1)
    expect(lastCall(db.query)[0]).toMatch(
      /order by \(r\.status = 'pending'\) desc, r\.created_at desc, r\.id\s+limit \$1 offset \$2/,
    )
    db.queryOne.mockResolvedValueOnce(summaryRow)
    await getAdminData('orcamentos', 1)
    expect(lastCall(db.query)[0]).toMatch(/order by q\.created_at desc, q\.id\s+limit \$1 offset \$2/)
  })

  it('o total de avaliações da aba soma pendentes + publicadas', async () => {
    const { getAdminData } = await import('./queries')
    db.queryOne.mockResolvedValueOnce(summaryRow)
    const { view } = await getAdminData('avaliacoes', 1)
    expect(view.page.total).toBe(60)
  })

  it('sem admin logado, não lê nada', async () => {
    const { getAdminData } = await import('./queries')
    auth.requireAdmin.mockRejectedValueOnce(new Error('não autorizado'))
    await expect(getAdminData('pendentes', 1)).rejects.toThrow('não autorizado')
    expect(db.queryOne).not.toHaveBeenCalled()
    expect(db.query).not.toHaveBeenCalled()
  })
})
