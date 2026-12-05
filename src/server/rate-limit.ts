import 'server-only'
import { headers } from 'next/headers'
import { query } from './db'
import { getEnv } from './env'
import { pickClientIp } from './request'

/*
 * Dois limitadores, para dois usos:
 *
 *  - `rateLimit` (assíncrono, no Postgres): vale para TODAS as instâncias do servidor e sobrevive a reinício. É o que
 *    protege login, cadastro, avaliação e orçamento. Na Vercel cada requisição pode cair numa instância diferente, então
 *    um contador em memória não limitaria nada.
 *  - `rateLimitLocal` (síncrono, em memória): vale por instância e zera ao reiniciar. Só para a busca, que acontece a
 *    cada tecla e não vale uma ida ao banco; ela é um freio de custo, não de abuso.
 */

/** Janela fixa por chave, numa única instrução atômica. Passou do limite, o contador para em `limit + 1`. */
const HIT_SQL = `
  insert into rate_limits as r (key, hits, reset_at)
  values ($1, 1, now() + make_interval(secs => $2))
  on conflict (key) do update set
    hits     = case when r.reset_at <= now() then 1 else least(r.hits + 1, $3::int + 1) end,
    reset_at = case when r.reset_at <= now() then now() + make_interval(secs => $2) else r.reset_at end
  returning hits`

/** Chaves vencidas são apagadas de carona, no máximo a cada 10 min por instância (não há cron no app). */
const PURGE_EVERY_MS = 10 * 60_000
let lastPurge = 0

export function purgeExpiredThrottle(now = Date.now()): Promise<unknown> | null {
  if (now - lastPurge < PURGE_EVERY_MS) return null
  lastPurge = now
  return query(`delete from rate_limits where reset_at < now() - interval '1 hour'`).catch((e) =>
    console.warn('[rate-limit] não limpou chaves vencidas:', e),
  )
}

/**
 * Conta mais uma tentativa nesta chave e diz se ela passa: no máximo `limit` por janela de `windowMs`.
 * Se o banco falhar, a exceção sobe (a ação também não teria como gravar nada) em vez de liberar sem limite.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const rows = await query<{ hits: number }>(HIT_SQL, [key, windowMs / 1000, limit])
  await purgeExpiredThrottle()
  return (rows[0]?.hits ?? limit + 1) <= limit
}

/*
 * Limitador em memória (janela deslizante), por instância.
 */
type Entry = { times: number[]; windowMs: number }

const g = globalThis as unknown as { __chamaaiRateLimit?: Map<string, Entry> }
const hits = (g.__chamaaiRateLimit ??= new Map<string, Entry>())

/** Teto de chaves na memória: sem ele, quem inventa chaves novas (e-mails, IPs) a cada requisição incha o processo. */
const MAX_KEYS = 20_000

/** A varredura de chaves vencidas custa O(n): no máximo uma a cada 30 s, para não virar o gargalo justo num ataque. */
const SWEEP_EVERY_MS = 30_000
let lastSweep = 0

function makeRoom(now: number) {
  if (now - lastSweep >= SWEEP_EVERY_MS) {
    lastSweep = now
    // Cada chave expira pela PRÓPRIA janela (há limites de 1 min e de 24 h convivendo no mesmo mapa).
    for (const [k, e] of hits) if (e.times.every((t) => now - t >= e.windowMs)) hits.delete(k)
  }
  // Ainda acima do teto (muitas chaves novas e nenhuma vencida): descarta as mais antigas, em O(1) cada
  // (o Map guarda a ordem de inserção).
  while (hits.size > MAX_KEYS) {
    const oldest = hits.keys().next().value
    if (oldest === undefined) break
    hits.delete(oldest)
  }
}

export function rateLimitLocal(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const entry = hits.get(key)
  const recent = entry ? entry.times.filter((t) => now - t < windowMs) : []
  if (recent.length >= limit) {
    hits.set(key, { times: recent, windowMs })
    return false
  }
  recent.push(now)
  hits.set(key, { times: recent, windowMs })
  if (hits.size > MAX_KEYS) makeRoom(now)
  return true
}

/**
 * IP do cliente, lido de X-Forwarded-For só até TRUSTED_PROXY_HOPS proxies de confiança (veja `pickClientIp`).
 * O app precisa estar atrás desse proxy e inacessível por outro caminho, senão o cabeçalho pode ser forjado.
 */
export async function clientIp(): Promise<string> {
  const h = await headers()
  return pickClientIp(h.get('x-forwarded-for'), h.get('x-real-ip'), getEnv().TRUSTED_PROXY_HOPS)
}

export const TOO_MANY = 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.'
