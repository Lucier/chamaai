import 'server-only'
import type { ProviderData } from '@/lib/schemas'
import type { ProviderStatus } from '@/lib/constants'
import { PG_UNIQUE_VIOLATION, query, queryOne } from './db'
import { getEnv } from './env'
import { removePhotos } from './uploads'

export async function insertProvider(id: string, data: ProviderData, photoKeys: string[]): Promise<void> {
  await query(
    `insert into providers
       (id, name, whatsapp, category, city, price, description, photos, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
    [id, data.name, data.whatsapp, data.category, data.city, data.price, data.description, photoKeys],
  )
}

export async function updateProviderStatus(id: string, status: ProviderStatus): Promise<boolean> {
  const row = await queryOne('update providers set status = $2 where id = $1 returning id', [id, status])
  return row !== null
}

/** Apaga o prestador (avaliações e orçamentos saem junto, por cascade) e as fotos do disco. */
export async function deleteProvider(id: string): Promise<boolean> {
  const row = await queryOne<{ photos: string[] }>('delete from providers where id = $1 returning photos', [id])
  if (!row) return false
  await removePhotos(row.photos)
  return true
}

export type NewReview = { providerId: string; author: string; stars: number; comment: string | null; deviceId: string }

/**
 * Teto de avaliações novas por prestador na última hora, de qualquer origem. O "uma por aparelho" se apoia num
 * cookie que o cliente apaga quando quer, então uma campanha de avaliações falsas (a favor ou contra) não passa
 * por ele; este teto limita o estrago, e o admin ainda pode apagar o que passar.
 */
export const MAX_REVIEWS_PER_PROVIDER_HOUR = 5

/**
 * "created" = recebida e GUARDADA PARA MODERAÇÃO (só aparece depois que o admin aprova); "duplicate" = esse aparelho já
 * avaliou; "unavailable" = prestador inexistente/não aprovado; "busy" = o prestador já recebeu avaliações demais na
 * última hora (pendentes também contam).
 */
export async function insertReview(r: NewReview): Promise<'created' | 'duplicate' | 'unavailable' | 'busy'> {
  const recent = await queryOne<{ n: number }>(
    `select count(*)::int as n from reviews where provider_id = $1 and created_at > now() - interval '1 hour'`,
    [r.providerId],
  )
  if ((recent?.n ?? 0) >= MAX_REVIEWS_PER_PROVIDER_HOUR) return 'busy'
  try {
    const row = await queryOne(
      `insert into reviews (provider_id, author, stars, comment, device_id, status)
       select p.id, $2, $3, $4, $5, 'pending' from providers p where p.id = $1 and p.status = 'approved'
       returning id`,
      [r.providerId, r.author, r.stars, r.comment, r.deviceId],
    )
    return row ? 'created' : 'unavailable'
  } catch (err) {
    if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) return 'duplicate'
    throw err
  }
}

/** Publica uma avaliação que esperava moderação. Devolve false se ela não existe (talvez já tenha sido apagada). */
export async function approveReview(id: string): Promise<boolean> {
  return (await queryOne("update reviews set status = 'approved' where id = $1 returning id", [id])) !== null
}

export async function deleteReview(id: string): Promise<boolean> {
  return (await queryOne('delete from reviews where id = $1 returning id', [id])) !== null
}

export type NewQuote = {
  providerId: string
  clientName: string
  clientPhone: string | null
  neighborhood: string
  preferredWhen: string
  details: string
}

let lastQuotePurge = 0

/**
 * Apaga os pedidos de orçamento mais velhos que QUOTE_RETENTION_DAYS (0 = não apaga). Não há cron no app: roda de carona
 * em quem grava um pedido e em quem abre o painel, no máximo uma vez por hora. Devolve quantos apagou.
 */
export async function purgeOldQuotes(now = Date.now()): Promise<number> {
  const days = getEnv().QUOTE_RETENTION_DAYS
  if (days <= 0 || now - lastQuotePurge < 3_600_000) return 0
  lastQuotePurge = now
  const rows = await query(`delete from quotes where created_at < now() - make_interval(days => $1) returning id`, [
    days,
  ])
  return rows.length
}

export async function insertQuote(q: NewQuote): Promise<boolean> {
  await purgeOldQuotes().catch((err) => console.warn('[quotes] não limpou pedidos antigos', err))
  const row = await queryOne(
    `insert into quotes (provider_id, client_name, client_phone, neighborhood, preferred_when, details)
     select p.id, $2, $3, $4, $5, $6 from providers p where p.id = $1 and p.status = 'approved'
     returning id`,
    [q.providerId, q.clientName, q.clientPhone, q.neighborhood, q.preferredWhen, q.details],
  )
  return row !== null
}

export async function deleteQuote(id: string): Promise<boolean> {
  return (await queryOne('delete from quotes where id = $1 returning id', [id])) !== null
}
