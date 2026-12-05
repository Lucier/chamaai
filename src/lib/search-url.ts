import type { SearchFilters } from './schemas'

/** Evento global usado pelo botão "Limpar filtros" para zerar o campo de texto da busca. */
export const CLEAR_SEARCH_EVENT = 'chamaai:clear-search'

/**
 * Decide o que fazer quando a URL da busca muda (as props `filters` do campo de texto).
 *
 * - `pushed`: textos que o próprio campo já mandou para a URL e cujo "eco" ainda não voltou.
 * - `echoed`: o `q` que chegou agora (o servidor guarda sem espaços nas pontas: `searchParamsSchema` faz trim).
 * - `typed`: o que está escrito no campo agora (pode ter espaço no fim e estar à frente da URL).
 *
 * `sync` = a URL mudou por fora (logo, botão voltar/avançar) e o campo deve ser realinhado com ela.
 * Se for só o eco de uma busca minha, o campo NÃO pode ser tocado: o usuário pode já ter digitado mais, e
 * reescrever o valor engole o espaço entre duas palavras ("pintor " virava "pintor").
 */
export function reconcileSearchEcho(
  pushed: readonly string[],
  echoed: string,
  typed: string,
): { pushed: string[]; sync: boolean } {
  const i = pushed.indexOf(echoed)
  if (i >= 0) return { pushed: pushed.slice(i + 1), sync: false }
  if (echoed !== typed.trim()) return { pushed: [], sync: true }
  return { pushed: [...pushed], sync: false }
}

/**
 * Monta a URL da busca omitindo valores vazios/padrão. `pagina` fica de fora dos filtros de propósito: qualquer mudança de
 * filtro volta para a página 1, e só os links do paginador passam a página.
 */
export function searchHref(f: SearchFilters, pagina = 1): string {
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  if (f.categoria) p.set('categoria', f.categoria)
  if (f.cidade) p.set('cidade', f.cidade)
  if (f.ordem !== 'avaliacao') p.set('ordem', f.ordem)
  if (pagina > 1) p.set('pagina', String(pagina))
  const qs = p.toString()
  return qs ? `/?${qs}` : '/'
}
