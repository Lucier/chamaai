export const CATEGORIES = [
  ['Eletricista', '⚡'],
  ['Encanador', '🔧'],
  ['Diarista', '🧹'],
  ['Pedreiro', '🧱'],
  ['Pintor', '🎨'],
  ['Marceneiro', '🪚'],
  ['Jardineiro', '🌿'],
  ['Técnico de ar-condicionado', '❄️'],
  ['Montador de móveis', '🛠️'],
  ['Mecânico', '🚗'],
  ['Manicure e pedicure', '💅'],
  ['Cabeleireiro(a)', '✂️'],
  ['Fretes e mudanças', '🚚'],
  ['Técnico de informática', '💻'],
  ['Cuidador(a) de idosos', '🤝'],
  ['Babá', '🧸'],
  ['Outros', '⭐'],
] as const

export const CATEGORY_NAMES = CATEGORIES.map(([name]) => name)
const CATEGORY_ICON: Record<string, string> = Object.fromEntries(CATEGORIES)

export function categoryIcon(category: string): string {
  return CATEGORY_ICON[category] ?? '⭐'
}

export const PROVIDER_STATUSES = ['pending', 'approved', 'rejected', 'paused'] as const
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number]

export const STATUS_LABEL: Record<ProviderStatus, string> = {
  pending: 'Pendente',
  approved: 'Aprovado',
  paused: 'Pausado',
  rejected: 'Recusado',
}

export const WHEN_OPTIONS = ['O quanto antes', 'Esta semana', 'Este mês', 'Só estou pesquisando preço'] as const

/** Cores de fundo do placeholder quando o prestador não tem foto. */
export const PLACEHOLDER_COLORS = [
  '#DCEFF0',
  '#FDEBDD',
  '#E5EEFB',
  '#E8F5E9',
  '#F3E8FD',
  '#FFF4D6',
  '#FDE7EC',
  '#E6F4F1',
] as const

export const SORT_VALUES = ['avaliacao', 'preco', 'recentes'] as const
export type SortValue = (typeof SORT_VALUES)[number]
export const SORT_LABEL: Record<SortValue, string> = {
  avaliacao: 'Melhor avaliados',
  preco: 'Menor preço',
  recentes: 'Mais recentes',
}

export const ADMIN_TAB_VALUES = ['pendentes', 'aprovados', 'outros', 'avaliacoes', 'orcamentos'] as const
export type AdminTab = (typeof ADMIN_TAB_VALUES)[number]
export const ADMIN_TAB_LABEL: Record<AdminTab, string> = {
  pendentes: 'Pendentes',
  aprovados: 'Aprovados',
  outros: 'Pausados e recusados',
  avaliacoes: 'Avaliações',
  orcamentos: 'Orçamentos',
}

export const MAX_PHOTOS = 4
/**
 * Foto que SOBE para o servidor (já reduzida pelo navegador: 1280 px, JPEG, em geral 150–500 KB). O teto é de 1 MB
 * porque as 4 fotos mais os campos têm de caber em UMA requisição de até 4,5 MB, o limite de corpo das funções da
 * Vercel (veja MAX_REGISTER_BODY_BYTES e VERCEL_BODY_LIMIT_BYTES).
 */
export const MAX_PHOTO_BYTES = 1024 * 1024
/**
 * Maior corpo aceito em POST /api/cadastro: todas as fotos no teto + folga para os campos de texto e para o
 * cabeçalho multipart. É o único envio grande do app; o restante cabe nas poucas dezenas de KB das Server Actions.
 */
export const MAX_REGISTER_BODY_BYTES = MAX_PHOTOS * MAX_PHOTO_BYTES + 64 * 1024
/** Corpo máximo de uma requisição às funções da Vercel (acima disso ela responde 413 sem chamar o app). */
export const VERCEL_BODY_LIMIT_BYTES = 4_500_000
/**
 * Foto crua escolhida no aparelho, ANTES de o navegador reduzi-la (o que vai para o servidor é o resultado, com
 * MAX_PHOTO_BYTES no máximo). Sem este teto, um arquivo de centenas de MB travaria a aba só para ser decodificado.
 */
export const MAX_PHOTO_PICK_BYTES = 30 * 1024 * 1024
/** Resolução máxima da foto crua (~100 MP): acima disso a decodificação no navegador consome memória demais. */
export const MAX_PHOTO_PICK_PIXELS = 100_000_000
export const TIMEZONE = 'America/Sao_Paulo'
