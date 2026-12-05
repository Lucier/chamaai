/** Itens por página de cada lista do app. */
export const PAGE_SIZE = {
  /** Cartões de prestador na busca pública. */
  search: 12,
  /** Avaliações no perfil (o resto vem em "Ver mais avaliações"). */
  reviews: 10,
  /** Cadastros pendentes no painel: cartões grandes, com fotos. */
  adminCards: 10,
  /** Linhas das tabelas do painel (prestadores, avaliações, orçamentos). */
  adminRows: 20,
} as const

/** Teto do parâmetro ?pagina= (evita um offset absurdo no banco): acima disso o parâmetro é descartado e vale a página 1. */
export const MAX_PAGE = 10_000

export type PageInfo = {
  /** Página mostrada, já limitada a [1, pageCount]. */
  page: number
  pageSize: number
  total: number
  pageCount: number
  /** Quantos registros pular no banco (`offset`). */
  offset: number
}

/** Uma página de resultados: os itens e de onde eles vêm. */
export type Paged<T> = PageInfo & { items: T[] }

/**
 * Calcula a página a partir do total. A página pedida é LIMITADA ao intervalo válido: ?pagina=999 mostra a última, e
 * uma lista que encolheu (ex.: o admin aprovou o último cadastro da página 3) não deixa uma página vazia para trás.
 */
export function pageInfo(total: number, pageSize: number, requested: number): PageInfo {
  const t = Math.max(0, Math.trunc(total) || 0)
  const pageCount = Math.max(1, Math.ceil(t / pageSize))
  const wanted = Math.trunc(requested) || 1
  const page = Math.min(Math.max(1, wanted), pageCount)
  return { page, pageSize, total: t, pageCount, offset: (page - 1) * pageSize }
}

/** "13–24 de 30": o intervalo de registros que a página mostra (para o texto do paginador). */
export function pageRange(p: PageInfo): { from: number; to: number } {
  if (p.total === 0) return { from: 0, to: 0 }
  return { from: p.offset + 1, to: Math.min(p.offset + p.pageSize, p.total) }
}

/**
 * Números a mostrar no paginador: primeira, última e as vizinhas da atual, com 'gap' ("…") onde há buraco.
 * Um buraco de uma página só vira o próprio número (nunca "1 … 3").
 */
export function pageItems(page: number, pageCount: number): (number | 'gap')[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)
  const keep = new Set([1, pageCount, page - 1, page, page + 1])
  // Nas pontas, mostra mais números para não ficar só "1 2 … 20".
  if (page <= 3) [2, 3, 4].forEach((n) => keep.add(n))
  if (page >= pageCount - 2) [pageCount - 1, pageCount - 2, pageCount - 3].forEach((n) => keep.add(n))
  const sorted = [...keep].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b)
  const out: (number | 'gap')[] = []
  sorted.forEach((n, i) => {
    const prev = sorted[i - 1]
    if (prev !== undefined && n - prev === 2) out.push(prev + 1)
    else if (prev !== undefined && n - prev > 2) out.push('gap')
    out.push(n)
  })
  return out
}
