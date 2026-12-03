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

/**
 * Confere o cabeçalho Origin de um POST vindo de navegador (proteção contra CSRF, no lugar da que o Next faz sozinho
 * nas Server Actions mas NÃO em rotas comuns). Sem Origin (curl, outro servidor) passa: não há navegador de vítima ali.
 * O host esperado é o X-Forwarded-Host (a linha de frente quando há proxy) ou o Host, como o Next faz.
 */
export function isSameOrigin(origin: string | null, host: string | null, forwardedHost: string | null): boolean {
  if (origin === null) return true
  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    return false // inclusive "Origin: null" (iframe com sandbox, redirecionamento entre sites)
  }
  const expected = (forwardedHost?.split(',')[0] ?? host)?.trim().toLowerCase()
  return Boolean(expected) && originHost.toLowerCase() === expected
}

/** O corpo passou do limite. */
export class BodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Corpo da requisição acima de ${maxBytes} bytes.`)
  }
}

/**
 * Lê um multipart/form-data sem nunca guardar mais de `maxBytes` na memória. O Content-Length declarado é conferido
 * antes de ler qualquer byte; como ele pode faltar (chunked) ou mentir, a leitura também conta os bytes de verdade e
 * aborta (cancelando a conexão de origem) assim que o total passa do limite.
 * Lança BodyTooLargeError se passar, ou TypeError se o corpo faltar ou não for um multipart válido.
 */
export async function readFormDataLimited(request: Request, maxBytes: number): Promise<FormData> {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > maxBytes) throw new BodyTooLargeError(maxBytes)
  if (!request.body) throw new TypeError('Corpo ausente.')

  let seen = 0
  let tooLarge = false
  const limited = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > maxBytes) {
          tooLarge = true
          controller.error(new BodyTooLargeError(maxBytes))
        } else {
          controller.enqueue(chunk)
        }
      },
    }),
  )
  try {
    const headers = { 'content-type': request.headers.get('content-type') ?? '' }
    return await new Response(limited, { headers }).formData()
  } catch (err) {
    // O erro do stream pode chegar embrulhado em outro; a flag é a fonte da verdade.
    if (tooLarge) throw new BodyTooLargeError(maxBytes)
    throw err instanceof TypeError ? err : new TypeError('Corpo inválido.')
  }
}
