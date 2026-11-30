import { headers } from 'next/headers'
import { getEnv } from './env'
import { pickClientIp } from './request'

/*
 * Limitador simples em memória (janela deslizante) para os endpoints públicos.
 * Vale por instância do servidor e zera ao reiniciar: suficiente para um deploy único; com várias
 * réplicas, troque por um limitador compartilhado (ex.: Redis ou tabela no Postgres).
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

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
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
