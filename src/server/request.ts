import { isIP } from 'node:net'

/*
 * Helpers puros sobre a requisição (sem `next/headers`), para poderem ser testados à parte.
 */

/** IP usado quando não dá para saber o do cliente (acesso direto, sem proxy). Todos caem no mesmo balde. */
export const UNKNOWN_IP = 'local'

/**
 * IP do cliente a partir de X-Forwarded-For.
 *
 * Cada proxy ACRESCENTA ao fim da lista o endereço de quem falou com ele; o começo da lista é o que o próprio
 * cliente mandou e, por isso, não vale nada. Com `hops` proxies de confiança na frente do app, o IP verdadeiro é
 * o `hops`-ésimo a partir do FIM. `hops = 0` (sem proxy) ignora os cabeçalhos: qualquer um os forjaria.
 *
 * Isto só protege se o app NÃO for alcançável sem passar pelo proxy (veja `APP_BIND` no docker-compose).
 */
export function pickClientIp(forwardedFor: string | null, realIp: string | null, hops: number): string {
  if (hops < 1) return UNKNOWN_IP
  const chain = (forwardedFor ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const candidate = chain.length === 0 ? realIp?.trim() : chain.length >= hops ? chain[chain.length - hops] : undefined
  return candidate && isIP(candidate) ? candidate : UNKNOWN_IP
}

/** Nome do host sem a porta (aceita IPv6 entre colchetes). */
function hostname(host: string): string {
  const h = host.trim().toLowerCase()
  if (h.startsWith('[')) {
    const end = h.indexOf(']')
    return end === -1 ? '' : h.slice(1, end)
  }
  return h.split(':')[0] ?? ''
}

/** localhost / 127.x / ::1 — os navegadores tratam esses endereços como contexto seguro mesmo em http. */
export function isLoopbackHost(host: string | null): boolean {
  if (!host) return false
  const name = hostname(host)
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name === '::1' ||
    (isIP(name) === 4 && name.startsWith('127.'))
  )
}

/**
 * A senha do admin só deve viajar por um canal protegido: HTTPS (o proxy avisa em X-Forwarded-Proto) ou o
 * próprio computador (localhost). Qualquer outro http expõe a senha e o cookie a quem estiver na rede.
 */
export function isSecureTransport(host: string | null, forwardedProto: string | null): boolean {
  const proto = forwardedProto?.split(',')[0]?.trim().toLowerCase()
  return proto === 'https' || isLoopbackHost(host)
}
