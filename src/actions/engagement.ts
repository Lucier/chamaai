'use server'

import { revalidatePath } from 'next/cache'
import { quoteSchema, reviewSchema, reviewsPageSchema, firstErrors } from '@/lib/schemas'
import type { ActionResult, Review } from '@/lib/types'
import { getOrCreateDeviceId } from '@/server/auth'
import { BOT_BLOCKED, isBot } from '@/server/bot'
import { insertQuote, insertReview } from '@/server/mutations'
import { loadProfile } from '@/server/profile'
import { getReviewsPage } from '@/server/queries'
import { clientIp, rateLimit, rateLimitLocal, TOO_MANY } from '@/server/rate-limit'

/**
 * Avaliação pública — uma por aparelho (cookie) em cada prestador. Como o cookie é fácil de apagar, há mais duas
 * travas que não dependem dele: poucas avaliações por IP para o MESMO prestador e um teto por prestador por hora.
 */
export async function submitReview(input: unknown): Promise<ActionResult> {
  if (await isBot()) return { ok: false, message: BOT_BLOCKED }
  const ip = await clientIp()
  if (!(await rateLimit(`review:${ip}`, 10, 60 * 60_000))) return { ok: false, message: TOO_MANY }

  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, message: 'Confira os campos.', fieldErrors: firstErrors(parsed.error) }
  }
  // Mesma pessoa/rede avaliando o mesmo prestador de novo e de novo (limpando o cookie entre uma e outra).
  if (!(await rateLimit(`review:${ip}:${parsed.data.providerId}`, 2, 24 * 60 * 60_000)))
    return { ok: false, message: TOO_MANY }
  try {
    const result = await insertReview({ ...parsed.data, deviceId: await getOrCreateDeviceId() })
    if (result === 'duplicate') return { ok: false, message: 'Você já avaliou este prestador neste aparelho.' }
    if (result === 'unavailable') return { ok: false, message: 'Esse perfil não está disponível.' }
    if (result === 'busy') {
      return { ok: false, message: 'Este perfil recebeu muitas avaliações em pouco tempo. Tente de novo mais tarde.' }
    }
  } catch (err) {
    console.error('[submitReview]', err)
    return { ok: false, message: 'Não foi possível publicar sua avaliação. Tente de novo.' }
  }
  revalidatePath('/', 'layout')
  return { ok: true }
}

/** Guarda a cópia do pedido de orçamento (o envio em si acontece no WhatsApp, pelo navegador). */
export async function submitQuote(input: unknown): Promise<ActionResult> {
  if (await isBot()) return { ok: false, message: BOT_BLOCKED }
  if (!(await rateLimit(`quote:${await clientIp()}`, 20, 60 * 60_000))) return { ok: false, message: TOO_MANY }

  const parsed = quoteSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, message: 'Confira os campos.', fieldErrors: firstErrors(parsed.error) }
  }
  try {
    if (!(await insertQuote(parsed.data))) return { ok: false, message: 'Esse perfil não está disponível.' }
  } catch (err) {
    console.error('[submitQuote]', err)
    return { ok: false, message: 'Não foi possível salvar o pedido.' }
  }
  revalidatePath('/admin')
  return { ok: true }
}

/**
 * "Ver mais avaliações" do perfil: devolve a página `page` (a 1 já vem na própria página). Qualquer um pode chamar uma Server
 * Action direto, então confere se o perfil é público (ou se quem chama é o admin): avaliações de prestador pausado ou
 * recusado não saem daqui.
 */
export async function loadMoreReviews(
  providerId: unknown,
  page: unknown,
): Promise<ActionResult<{ reviews: Review[]; hasMore: boolean }>> {
  // Leitura de dado público, então o limite é só na memória da instância (sem custo de banco), como o da busca.
  if (!rateLimitLocal(`reviews:${await clientIp()}`, 120, 60_000)) return { ok: false, message: TOO_MANY }
  const parsed = reviewsPageSchema.safeParse({ providerId, page })
  if (!parsed.success) return { ok: false, message: 'Dados inválidos.' }
  if (!(await loadProfile(parsed.data.providerId))) return { ok: false, message: 'Esse perfil não está disponível.' }
  try {
    const r = await getReviewsPage(parsed.data.providerId, parsed.data.page)
    return { ok: true, data: { reviews: r.items, hasMore: r.hasMore } }
  } catch (err) {
    console.error('[loadMoreReviews]', err)
    return { ok: false, message: 'Não foi possível carregar mais avaliações.' }
  }
}
