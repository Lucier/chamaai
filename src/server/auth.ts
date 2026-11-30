import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { query, queryOne, withTransaction } from './db'
import { getEnv } from './env'
import {
  signDeviceTrustToken,
  signSessionToken,
  verifyDeviceTrustToken,
  verifySessionToken,
  type DeviceTrustClaims,
} from './jwt'
import { createAttemptTracker } from './lockout'
import { dummyHash, hashPassword, needsRehash, verifyPassword } from './password'
import { isSecureTransport } from './request'

const SESSION_COOKIE = 'chamaai_admin'
const DEVICE_COOKIE = 'chamaai_device'
const TRUST_COOKIE = 'chamaai_trusted'
const TRUST_DAYS = 30

/**
 * Sob HTTPS os cookies de login levam o prefixo `__Host-`: o navegador só os aceita com `Secure`, `Path=/` e SEM
 * `Domain`, e recusa que outro site/subdomínio os sobrescreva ("cookie tossing"). Em http (localhost) não há como.
 */
const cookieName = (base: string, secure: boolean) => (secure ? `__Host-${base}` : base)

/** Falhas seguidas que bloqueiam a conta, e por quanto tempo. */
export const MAX_FAILED_LOGINS = 5
export const LOCK_MINUTES = 15

/** Faz e-mail inexistente bloquear igual a e-mail real (veja lockout.ts). */
const unknownEmails = createAttemptTracker({ max: MAX_FAILED_LOGINS, lockMs: LOCK_MINUTES * 60_000 })

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')

export type AdminUser = { id: string; email: string }

export type AuthResult = { ok: true; adminId: string; version: number } | { ok: false; reason: 'invalid' | 'locked' }

/* ---------------- Núcleo (sem cookies — testável) ---------------- */

type AdminRow = { id: string; password_hash: string; token_version: number; locked: boolean }

/**
 * Reserva UMA tentativa de senha para este e-mail, de forma atômica: trava a linha do admin, decide e conta a
 * tentativa antes de qualquer hash. Sem isso, 50 requisições simultâneas leem "não bloqueado" juntas e cada uma testa
 * uma senha (o bloqueio só valeria depois que todas terminassem). Com a trava, só 5 passam; as demais veem a conta já
 * bloqueada. `refused` = esta tentativa não pode nem ser conferida.
 *
 * Bloqueada: só o dispositivo confiável (`trust` do mesmo admin e da credencial atual) ainda pode tentar, e sem
 * mexer no bloqueio. Livre: a tentativa já conta como falha; se a senha estiver certa, o sucesso zera tudo.
 */
async function reserveAttempt(
  email: string,
  trust: DeviceTrustClaims | null,
): Promise<(AdminRow & { refused: boolean }) | null> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<AdminRow>(
      `select id, password_hash, token_version,
              (locked_until is not null and locked_until > now()) as locked
         from admins where email = $1 for update`,
      [email],
    )
    const admin = rows[0]
    if (!admin) return null

    if (admin.locked) {
      const trusted = trust !== null && trust.adminId === admin.id && trust.version === admin.token_version
      return { ...admin, refused: !trusted }
    }
    // Ao atingir o limite, trava e zera o contador: passado o bloqueio, a pessoa tem tentativas novas.
    await client.query(
      `update admins
          set failed_attempts = case when failed_attempts + 1 >= $2 then 0 else failed_attempts + 1 end,
              locked_until    = case when failed_attempts + 1 >= $2 then now() + make_interval(mins => $3) else null end
        where id = $1`,
      [admin.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
    )
    return { ...admin, refused: false }
  })
}

/**
 * Confere e-mail/senha. Aplica o bloqueio de conta, conta falhas, e troca hashes antigos
 * (scrypt ou bcrypt de custo menor) por um bcrypt atual quando a senha está certa.
 * Gasta sempre o mesmo tempo de hash, exista o e-mail ou não, e um e-mail inexistente também bloqueia
 * depois de 5 tentativas, para a resposta não revelar se ele existe.
 *
 * `trust` = o cookie de dispositivo confiável deste navegador, já verificado. Se ele é deste mesmo admin e da
 * credencial atual, o bloqueio por força bruta não o impede de tentar: quem só descobriu o e-mail não consegue
 * trancar o dono da conta para fora. Continua precisando da senha certa, e os limites por IP continuam valendo.
 */
export async function authenticate(
  email: string,
  password: string,
  trust: DeviceTrustClaims | null = null,
): Promise<AuthResult> {
  const admin = await reserveAttempt(email, trust)
  const matches = await verifyPassword(password, admin?.password_hash ?? (await dummyHash()))

  if (!admin) {
    return { ok: false, reason: unknownEmails.attempt(email) === 'locked' ? 'locked' : 'invalid' }
  }
  if (admin.refused) return { ok: false, reason: 'locked' }
  if (!matches) return { ok: false, reason: 'invalid' }

  const upgraded = needsRehash(admin.password_hash) ? await hashPassword(password) : null
  await query(
    `update admins
        set failed_attempts = 0, locked_until = null, last_login_at = now(),
            password_hash = coalesce($2, password_hash)
      where id = $1`,
    [admin.id, upgraded],
  )
  return { ok: true, adminId: admin.id, version: admin.token_version }
}

/** Registra a sessão (hash do jti) e devolve o JWT assinado. */
export async function openSession(adminId: string, version: number): Promise<{ token: string; expires: Date }> {
  const { SESSION_TTL_DAYS, SESSION_IDLE_HOURS } = getEnv()
  const sessionId = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000)
  await query(
    `delete from admin_sessions where expires_at < now() or last_seen_at < now() - make_interval(hours => $1)`,
    [SESSION_IDLE_HOURS],
  )
  await query('insert into admin_sessions (token_hash, admin_id, expires_at) values ($1, $2, $3)', [
    sha256(sessionId),
    adminId,
    expires,
  ])
  return { token: await signSessionToken({ adminId, sessionId, version }, expires), expires }
}

/**
 * Admin dono do token, ou null. Além da assinatura/validade do JWT, exige no banco que a
 * sessão não foi revogada (logout), que não ficou parada por mais de SESSION_IDLE_HOURS e que a versão da
 * credencial ainda é a atual (troca de senha).
 */
export async function resolveSession(token: string): Promise<AdminUser | null> {
  const claims = await verifySessionToken(token)
  if (!claims) return null
  const tokenHash = sha256(claims.sessionId)
  const admin = await queryOne<AdminUser>(
    `select a.id, a.email
       from admin_sessions s join admins a on a.id = s.admin_id
      where s.token_hash = $1 and s.admin_id = $2 and s.expires_at > now()
        and s.last_seen_at > now() - make_interval(hours => $4) and a.token_version = $3`,
    [tokenHash, claims.adminId, claims.version, getEnv().SESSION_IDLE_HOURS],
  )
  // "Visto agora", mas só regrava de 5 em 5 minutos (não escreve no banco a cada clique do painel).
  if (admin) {
    await query(
      `update admin_sessions set last_seen_at = now() where token_hash = $1 and last_seen_at < now() - interval '5 minutes'`,
      [tokenHash],
    )
  }
  return admin
}

/** Revoga a sessão do token (se for um JWT nosso). */
export async function revokeSession(token: string): Promise<void> {
  const claims = await verifySessionToken(token)
  if (claims) await query('delete from admin_sessions where token_hash = $1', [sha256(claims.sessionId)])
}

/**
 * Encerra TODAS as sessões do admin e invalida os cookies de dispositivo confiável (sobe a versão da credencial).
 * Devolve a nova versão.
 */
export async function endAllSessions(adminId: string): Promise<number> {
  const row = await queryOne<{ token_version: number }>(
    'update admins set token_version = token_version + 1 where id = $1 returning token_version',
    [adminId],
  )
  await query('delete from admin_sessions where admin_id = $1', [adminId])
  return row?.token_version ?? 0
}

/* ---------------- Camada de requisição (cookies) ---------------- */

/**
 * Cookie com o atributo `Secure`? Sim quando COOKIE_SECURE=true OU quando a requisição chegou por HTTPS
 * (o proxy avisa em X-Forwarded-Proto). Assim o mesmo app serve http na porta 3000 e https atrás do proxy
 * sem trocar configuração: um cookie `Secure` enviado por http simplesmente não seria guardado pelo navegador.
 */
async function cookieSecure(): Promise<boolean> {
  return getEnv().COOKIE_SECURE || (await headers()).get('x-forwarded-proto') === 'https'
}

/**
 * A requisição chegou por um canal que protege a senha (HTTPS, ou localhost)? Se não, o login não é oferecido:
 * a senha e o cookie de sessão passariam em texto puro por qualquer rede no caminho.
 */
export async function isSecureConnection(): Promise<boolean> {
  const h = await headers()
  return isSecureTransport(h.get('host'), h.get('x-forwarded-proto'))
}

/** Admin da sessão atual (ou null). Memoizado por requisição. */
export const getAdmin = cache(async (): Promise<AdminUser | null> => {
  const jar = await cookies()
  const token = jar.get(cookieName(SESSION_COOKIE, await cookieSecure()))?.value
  return token ? resolveSession(token) : null
})

export class UnauthorizedError extends Error {
  constructor() {
    super('Não autenticado.')
    this.name = 'UnauthorizedError'
  }
}

/** Guarda "negar por padrão": use em todo acesso a dado ou ação restrita ao admin. */
export async function requireAdmin(): Promise<AdminUser> {
  const admin = await getAdmin()
  if (!admin) throw new UnauthorizedError()
  return admin
}

type Jar = Awaited<ReturnType<typeof cookies>>

/** Abre uma sessão nova e grava, neste navegador, o cookie de sessão e o de dispositivo confiável. */
async function startSession(jar: Jar, adminId: string, version: number): Promise<void> {
  const secure = await cookieSecure()
  const { token, expires } = await openSession(adminId, version)
  jar.set(cookieName(SESSION_COOKIE, secure), token, { httpOnly: true, sameSite: 'lax', secure, path: '/', expires })

  const trustExpires = new Date(Date.now() + TRUST_DAYS * 86_400_000)
  jar.set(cookieName(TRUST_COOKIE, secure), await signDeviceTrustToken({ adminId, version }, trustExpires), {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: trustExpires,
  })
}

/** Apaga o cookie nas duas versões do nome. O navegador só aceita apagar um `__Host-` se o Set-Cookie levar Secure e Path=/. */
function expireCookie(jar: Jar, base: string): void {
  for (const secure of [true, false]) {
    jar.set(cookieName(base, secure), '', { httpOnly: true, sameSite: 'lax', secure, path: '/', expires: new Date(0) })
  }
}

/** Confere as credenciais e, se corretas, grava o cookie da sessão (e renova o de dispositivo confiável). */
export async function loginAdmin(email: string, password: string): Promise<AuthResult> {
  const jar = await cookies()
  const trustToken = jar.get(cookieName(TRUST_COOKIE, await cookieSecure()))?.value
  const trust = trustToken ? await verifyDeviceTrustToken(trustToken) : null

  const auth = await authenticate(email, password, trust)
  if (!auth.ok) return auth
  await startSession(jar, auth.adminId, auth.version)
  return auth
}

export async function logoutAdmin(): Promise<void> {
  const jar = await cookies()
  const token = jar.get(cookieName(SESSION_COOKIE, await cookieSecure()))?.value
  if (token) await revokeSession(token)
  expireCookie(jar, SESSION_COOKIE)
}

/** "Sair de todos os aparelhos": encerra todas as sessões, invalida os dispositivos confiáveis e sai também deste. */
export async function logoutEverywhere(adminId: string): Promise<void> {
  const jar = await cookies()
  await endAllSessions(adminId)
  expireCookie(jar, SESSION_COOKIE)
  expireCookie(jar, TRUST_COOKIE)
}

/**
 * Troca a senha do admin logado. Confere a senha atual, grava o novo hash, sobe a versão da credencial (todas as outras
 * sessões e dispositivos confiáveis deixam de valer) e mantém ESTE navegador logado com uma sessão nova.
 */
export async function changeAdminPassword(admin: AdminUser, current: string, next: string): Promise<'ok' | 'wrong'> {
  const row = await queryOne<{ password_hash: string }>('select password_hash from admins where id = $1', [admin.id])
  const matches = await verifyPassword(current, row?.password_hash ?? (await dummyHash()))
  if (!row || !matches) return 'wrong'

  const updated = await queryOne<{ token_version: number }>(
    `update admins
        set password_hash = $2, token_version = token_version + 1, failed_attempts = 0, locked_until = null
      where id = $1 returning token_version`,
    [admin.id, await hashPassword(next)],
  )
  await query('delete from admin_sessions where admin_id = $1', [admin.id])
  await startSession(await cookies(), admin.id, updated?.token_version ?? 0)
  return 'ok'
}

/**
 * Identificador anônimo do aparelho (cookie de 1 ano) — usado para permitir
 * apenas uma avaliação por prestador em cada aparelho.
 */
export async function getOrCreateDeviceId(): Promise<string> {
  const jar = await cookies()
  const existing = jar.get(DEVICE_COOKIE)?.value
  if (existing && existing.length >= 8 && existing.length <= 64) return existing
  const id = crypto.randomUUID()
  jar.set(DEVICE_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await cookieSecure(),
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })
  return id
}
