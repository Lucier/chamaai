import 'server-only'
import { normalizeText } from '@/lib/format'
import { PAGE_SIZE, pageInfo, type Paged } from '@/lib/pagination'
import type { SearchFilters } from '@/lib/schemas'
import type { AdminReview, ProviderWithRating, Quote, Review, ReviewStatus } from '@/lib/types'
import type { AdminTab, ProviderStatus } from '@/lib/constants'
import { requireAdmin } from './auth'
import { query, queryOne } from './db'
import { getEnv } from './env'
import { photoUrl } from './uploads'

/* ---------------- Prestadores ---------------- */

type ProviderRow = {
  id: string
  created_at: Date
  name: string
  whatsapp: string
  category: string
  city: string
  price: number
  description: string
  photos: string[]
  status: ProviderStatus
  avg_stars: number | null
  review_count: number
}

const PROVIDER_SELECT = `
  select p.id, p.created_at, p.name, p.whatsapp, p.category, p.city,
         p.price::float8 as price, p.description, p.photos, p.status,
         r.avg_stars, coalesce(r.review_count, 0)::int as review_count
    from providers p
    left join (
      select provider_id, avg(stars)::float8 as avg_stars, count(*)::int as review_count
        from reviews where status = 'approved' group by provider_id
    ) r on r.provider_id = p.id`

function mapProvider(r: ProviderRow): ProviderWithRating {
  return {
    id: r.id,
    createdAt: r.created_at.toISOString(),
    name: r.name,
    whatsapp: r.whatsapp,
    category: r.category,
    city: r.city,
    price: r.price,
    description: r.description,
    photos: r.photos.map(photoUrl),
    status: r.status,
    avgStars: r.avg_stars,
    reviewCount: r.review_count,
  }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

/**
 * Busca pública: só prestadores aprovados. Cada palavra precisa aparecer (sem acento / sem caixa).
 * Devolve UMA página (PAGE_SIZE.search): o total vem de um count com o mesmo filtro, e a página pedida é limitada à última.
 */
export async function searchProviders(f: SearchFilters, pagina = 1): Promise<Paged<ProviderWithRating>> {
  const where: string[] = ["p.status = 'approved'"]
  const params: unknown[] = []
  const add = (v: unknown) => {
    params.push(v)
    return `$${params.length}`
  }

  if (f.categoria) where.push(`p.category = ${add(f.categoria)}`)
  if (f.cidade) where.push(`p.city = ${add(f.cidade)}`)

  const words = normalizeText(f.q).split(/\s+/).filter(Boolean).slice(0, 8)
  for (const w of words) {
    where.push(
      `unaccent(lower(concat_ws(' ', p.name, p.category, p.description, p.city)))
         like '%' || unaccent(lower(${add(escapeLike(w))})) || '%' escape '\\'`,
    )
  }
  const whereSql = where.join(' and ')

  // O desempate final (p.id) é obrigatório na paginação: sem ele, linhas empatadas (mesmo preço e mesma nota, por exemplo)
  // podem trocar de lugar entre uma consulta e outra, e um prestador apareceria em duas páginas ou em nenhuma.
  const order = {
    avaliacao: 'coalesce(r.avg_stars, 0) desc, coalesce(r.review_count, 0) desc, p.created_at desc, p.id',
    // "a combinar" (preço 0) vai para o fim; empate desempata pela nota
    preco:
      '(case when p.price <= 0 then 1 else 0 end), p.price asc, coalesce(r.avg_stars, 0) desc, p.created_at desc, p.id',
    recentes: 'p.created_at desc, p.id',
  }[f.ordem]

  const count = await queryOne<{ n: number }>(`select count(*)::int as n from providers p where ${whereSql}`, params)
  const info = pageInfo(count?.n ?? 0, PAGE_SIZE.search, pagina)
  if (info.total === 0) return { ...info, items: [] }

  const rows = await query<ProviderRow>(
    `${PROVIDER_SELECT} where ${whereSql} order by ${order} limit ${add(info.pageSize)} offset ${add(info.offset)}`,
    params,
  )
  return { ...info, items: rows.map(mapProvider) }
}

export type FilterOptions = {
  total: number
  categories: { name: string; count: number }[]
  cities: string[]
}

/** Opções dos filtros (e contagem dos chips) — sempre sobre todos os aprovados. */
export async function getFilterOptions(): Promise<FilterOptions> {
  const [cats, cities] = await Promise.all([
    query<{ category: string; n: number }>(
      "select category, count(*)::int as n from providers where status = 'approved' group by category",
    ),
    query<{ city: string }>("select distinct city from providers where status = 'approved'"),
  ])
  const collator = new Intl.Collator('pt-BR')
  return {
    total: cats.reduce((s, c) => s + c.n, 0),
    categories: cats.map((c) => ({ name: c.category, count: c.n })),
    cities: cities.map((c) => c.city).sort(collator.compare),
  }
}

export async function getProvider(id: string): Promise<ProviderWithRating | null> {
  const row = await queryOne<ProviderRow>(`${PROVIDER_SELECT} where p.id = $1`, [id])
  return row ? mapProvider(row) : null
}

/** Só o status (ou null se não existe): usado para decidir se uma foto pode ser vista por qualquer um. */
export async function getProviderStatus(id: string): Promise<ProviderStatus | null> {
  const row = await queryOne<{ status: ProviderStatus }>('select status from providers where id = $1', [id])
  return row?.status ?? null
}

/** Sugestões de cidade para o campo do cadastro (datalist). */
export async function getCitySuggestions(includeAllStatuses: boolean): Promise<string[]> {
  const filter = includeAllStatuses ? '' : "where status = 'approved'"
  const rows = await query<{ city: string }>(`select distinct city from providers ${filter} order by city`)
  return rows.map((r) => r.city)
}

/* ---------------- Avaliações ---------------- */

type ReviewRow = {
  id: string
  provider_id: string
  author: string
  stars: number
  comment: string | null
  created_at: Date
  provider_name?: string
  status?: ReviewStatus
}

const mapReview = (r: ReviewRow): Review => ({
  id: r.id,
  providerId: r.provider_id,
  author: r.author,
  stars: r.stars,
  comment: r.comment,
  createdAt: r.created_at.toISOString(),
})

export type ReviewsPage = {
  items: Review[]
  /** Total de avaliações aprovadas do prestador (todas as páginas). */
  total: number
  hasMore: boolean
}

/**
 * Avaliações PÚBLICAS do prestador (só as aprovadas pelo admin), uma página por vez (PAGE_SIZE.reviews). Aqui a página NÃO é
 * limitada à última: quem pede "ver mais" além do fim recebe lista vazia, e não a última página de novo (duplicaria itens).
 */
export async function getReviewsPage(providerId: string, pagina = 1): Promise<ReviewsPage> {
  const size = PAGE_SIZE.reviews
  const offset = (Math.max(1, Math.trunc(pagina) || 1) - 1) * size
  const count = await queryOne<{ n: number }>(
    "select count(*)::int as n from reviews where provider_id = $1 and status = 'approved'",
    [providerId],
  )
  const total = count?.n ?? 0
  if (offset >= total) return { items: [], total, hasMore: false }
  const rows = await query<ReviewRow>(
    `select id, provider_id, author, stars, comment, created_at
       from reviews where provider_id = $1 and status = 'approved'
      order by created_at desc, id desc limit $2 offset $3`,
    [providerId, size, offset],
  )
  return { items: rows.map(mapReview), total, hasMore: offset + rows.length < total }
}

export type StarCounts = Record<1 | 2 | 3 | 4 | 5, number>

/** Quantas avaliações aprovadas há por nota (o gráfico do perfil). Vem do banco: a lista mostrada é só uma página. */
export async function getReviewDistribution(providerId: string): Promise<StarCounts> {
  const rows = await query<{ stars: number; n: number }>(
    "select stars, count(*)::int as n from reviews where provider_id = $1 and status = 'approved' group by stars",
    [providerId],
  )
  const out: StarCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const r of rows) if (r.stars >= 1 && r.stars <= 5) out[r.stars as keyof StarCounts] = r.n
  return out
}

/* ---------------- Painel do admin ---------------- */

export type AdminSummary = {
  providersPending: number
  providersApproved: number
  /** Pausados + recusados. */
  providersOther: number
  reviewsPending: number
  reviewsPublished: number
  /** Média das avaliações PUBLICADAS (a mesma que os clientes veem); null se não há nenhuma. */
  reviewsAvg: number | null
  quotes: number
  /** Dias até um pedido de orçamento ser apagado sozinho (0 = nunca). */
  quoteRetentionDays: number
}

export type AdminView =
  | { kind: 'providers'; page: Paged<ProviderWithRating> }
  | { kind: 'reviews'; page: Paged<AdminReview> }
  | { kind: 'quotes'; page: Paged<Quote> }

const PROVIDER_TAB_STATUSES: Partial<Record<AdminTab, ProviderStatus[]>> = {
  pendentes: ['pending'],
  aprovados: ['approved'],
  outros: ['paused', 'rejected'],
}

/**
 * Dados do painel: os totais de TODAS as abas (para os números e avisos) e UMA página da aba aberta. Antes o painel
 * carregava tudo e contava na memória; agora o banco conta, e só uma página de registros sai dele.
 */
export async function getAdminData(tab: AdminTab, pagina = 1): Promise<{ summary: AdminSummary; view: AdminView }> {
  await requireAdmin() // defesa em profundidade: não confia só na checagem da página
  const row = await queryOne<{
    providers_pending: number
    providers_approved: number
    providers_other: number
    reviews_pending: number
    reviews_published: number
    reviews_avg: number | null
    quotes: number
  }>(
    `select
       (select count(*) from providers where status = 'pending')::int as providers_pending,
       (select count(*) from providers where status = 'approved')::int as providers_approved,
       (select count(*) from providers where status in ('paused', 'rejected'))::int as providers_other,
       (select count(*) from reviews where status = 'pending')::int as reviews_pending,
       (select count(*) from reviews where status = 'approved')::int as reviews_published,
       (select avg(stars) from reviews where status = 'approved')::float8 as reviews_avg,
       (select count(*) from quotes)::int as quotes`,
  )
  const summary: AdminSummary = {
    providersPending: row?.providers_pending ?? 0,
    providersApproved: row?.providers_approved ?? 0,
    providersOther: row?.providers_other ?? 0,
    reviewsPending: row?.reviews_pending ?? 0,
    reviewsPublished: row?.reviews_published ?? 0,
    reviewsAvg: row?.reviews_avg ?? null,
    quotes: row?.quotes ?? 0,
    quoteRetentionDays: getEnv().QUOTE_RETENTION_DAYS,
  }

  const statuses = PROVIDER_TAB_STATUSES[tab]
  if (statuses) {
    const total = {
      pendentes: summary.providersPending,
      aprovados: summary.providersApproved,
      outros: summary.providersOther,
    }[tab as 'pendentes' | 'aprovados' | 'outros']
    // Os cadastros pendentes são cartões grandes (com fotos): páginas menores que as das tabelas.
    const info = pageInfo(total, tab === 'pendentes' ? PAGE_SIZE.adminCards : PAGE_SIZE.adminRows, pagina)
    const rows = info.total
      ? await query<ProviderRow>(
          `${PROVIDER_SELECT} where p.status = any($1::text[]) order by p.created_at desc, p.id limit $2 offset $3`,
          [statuses, info.pageSize, info.offset],
        )
      : []
    return { summary, view: { kind: 'providers', page: { ...info, items: rows.map(mapProvider) } } }
  }

  if (tab === 'avaliacoes') {
    const info = pageInfo(summary.reviewsPending + summary.reviewsPublished, PAGE_SIZE.adminRows, pagina)
    const rows = info.total
      ? await query<ReviewRow>(
          // As que esperam aprovação vêm primeiro: é o que o admin precisa ver.
          `select r.id, r.provider_id, r.author, r.stars, r.comment, r.created_at, r.status, p.name as provider_name
             from reviews r join providers p on p.id = r.provider_id
            order by (r.status = 'pending') desc, r.created_at desc, r.id
            limit $1 offset $2`,
          [info.pageSize, info.offset],
        )
      : []
    const items = rows.map((r) => ({
      ...mapReview(r),
      providerName: r.provider_name ?? '(removido)',
      status: r.status ?? 'approved',
    }))
    return { summary, view: { kind: 'reviews', page: { ...info, items } } }
  }

  const info = pageInfo(summary.quotes, PAGE_SIZE.adminRows, pagina)
  const rows = info.total
    ? await query<{
        id: string
        provider_id: string
        provider_name: string
        client_name: string
        client_phone: string | null
        neighborhood: string
        preferred_when: string | null
        details: string
        created_at: Date
      }>(
        `select q.id, q.provider_id, p.name as provider_name, q.client_name, q.client_phone,
                q.neighborhood, q.preferred_when, q.details, q.created_at
           from quotes q join providers p on p.id = q.provider_id
          order by q.created_at desc, q.id
          limit $1 offset $2`,
        [info.pageSize, info.offset],
      )
    : []
  const items = rows.map((q) => ({
    id: q.id,
    providerId: q.provider_id,
    providerName: q.provider_name,
    clientName: q.client_name,
    clientPhone: q.client_phone,
    neighborhood: q.neighborhood,
    preferredWhen: q.preferred_when,
    details: q.details,
    createdAt: q.created_at.toISOString(),
  }))
  return { summary, view: { kind: 'quotes', page: { ...info, items } } }
}
