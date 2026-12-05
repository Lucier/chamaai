'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { adminCredentialsSchema, changePasswordSchema, firstErrors, idSchema, loginSchema } from '@/lib/schemas'
import type { ActionResult } from '@/lib/types'
import {
  changeAdminPassword,
  getAdmin,
  isSecureConnection,
  loginAdmin,
  logoutAdmin,
  logoutEverywhere,
} from '@/server/auth'
import { BOT_BLOCKED, isBot } from '@/server/bot'
import * as db from '@/server/mutations'
import { clientIp, rateLimit, TOO_MANY } from '@/server/rate-limit'

const EXPIRED = 'Sua sessão expirou. Entre de novo para continuar.'
const NOT_FOUND = 'Registro não encontrado (talvez já tenha sido removido).'
const INSECURE_LOGIN = 'Por segurança, o login do admin só funciona por HTTPS (ou em localhost).'

/* ---------------- Sessão ---------------- */

export async function login(input: unknown): Promise<ActionResult> {
  // A página já nem mostra o formulário nesse caso; isto cobre quem chama a action direto.
  if (!(await isSecureConnection())) return { ok: false, message: INSECURE_LOGIN }
  if (await isBot()) return { ok: false, message: BOT_BLOCKED }

  const parsed = loginSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, message: 'Confira os campos.', fieldErrors: firstErrors(parsed.error) }
  }
  // 10 tentativas / 15 min por IP e 5 por e-mail+IP (no banco, valem para todas as instâncias); a conta ainda trava no banco após 5 erros seguidos.
  // O limite por e-mail é POR IP de propósito: um limite global por e-mail deixaria qualquer um trancar o admin.
  const ip = await clientIp()
  if (
    !(await rateLimit(`login-ip:${ip}`, 10, 15 * 60_000)) ||
    !(await rateLimit(`login-email-ip:${ip}:${parsed.data.email}`, 5, 15 * 60_000))
  ) {
    return { ok: false, message: TOO_MANY }
  }
  try {
    const auth = await loginAdmin(parsed.data.email, parsed.data.password)
    // Conta bloqueada por falhas seguidas responde igual ao limitador de tentativas:
    // quem não é o admin não consegue distinguir "e-mail existe" de "e-mail não existe".
    if (!auth.ok && auth.reason === 'locked') return { ok: false, message: TOO_MANY }
    if (!auth.ok) {
      return {
        ok: false,
        message: 'E-mail ou senha incorretos.',
        fieldErrors: { password: 'E-mail ou senha incorretos.' },
      }
    }
  } catch (err) {
    console.error('[login]', err)
    return { ok: false, message: 'Não foi possível entrar agora. Tente de novo.' }
  }
  revalidatePath('/', 'layout')
  return { ok: true }
}

export async function logout(): Promise<ActionResult> {
  await logoutAdmin()
  revalidatePath('/', 'layout')
  return { ok: true }
}

/** Encerra a sessão em TODOS os aparelhos (inclusive este) e invalida os "dispositivos confiáveis". */
export async function logoutAllDevices(): Promise<ActionResult> {
  const admin = await getAdmin()
  if (!admin) return { ok: false, message: EXPIRED }
  await logoutEverywhere(admin.id)
  revalidatePath('/', 'layout')
  return { ok: true }
}

/** Troca a senha do admin logado; as sessões dos outros aparelhos caem e este continua logado. */
export async function changePassword(input: unknown): Promise<ActionResult> {
  if (!(await isSecureConnection())) return { ok: false, message: INSECURE_LOGIN }
  const admin = await getAdmin()
  if (!admin) return { ok: false, message: EXPIRED }

  // Quem tem uma sessão roubada não pode ficar adivinhando a senha atual: poucas tentativas por admin e por IP.
  if (
    !(await rateLimit(`chpw-admin:${admin.id}`, 5, 15 * 60_000)) ||
    !(await rateLimit(`chpw-ip:${await clientIp()}`, 10, 15 * 60_000))
  ) {
    return { ok: false, message: TOO_MANY }
  }
  const parsed = changePasswordSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, message: 'Confira os campos.', fieldErrors: firstErrors(parsed.error) }
  }
  // A mesma política da criação do admin, inclusive "a senha não pode conter o e-mail".
  const policy = adminCredentialsSchema.safeParse({ email: admin.email, password: parsed.data.next })
  if (!policy.success) {
    const message = policy.error.issues[0]?.message ?? 'Senha inválida.'
    return { ok: false, message, fieldErrors: { next: message } }
  }
  try {
    if ((await changeAdminPassword(admin, parsed.data.current, parsed.data.next)) === 'wrong') {
      return { ok: false, message: 'Senha atual incorreta.', fieldErrors: { current: 'Senha atual incorreta.' } }
    }
  } catch (err) {
    console.error('[changePassword]', err)
    return { ok: false, message: 'Não foi possível trocar a senha agora. Tente de novo.' }
  }
  revalidatePath('/', 'layout')
  return { ok: true }
}

/* ---------------- Moderação ---------------- */

const moderationStatus = z.enum(['approved', 'rejected', 'paused'])

export async function setProviderStatus(id: unknown, status: unknown): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: EXPIRED }
  const parsedId = idSchema.safeParse(id)
  const parsedStatus = moderationStatus.safeParse(status)
  if (!parsedId.success || !parsedStatus.success) return { ok: false, message: 'Dados inválidos.' }
  if (!(await db.updateProviderStatus(parsedId.data, parsedStatus.data))) return { ok: false, message: NOT_FOUND }
  revalidatePath('/', 'layout')
  return { ok: true }
}

/** Publica uma avaliação que estava esperando moderação (ela passa a contar na nota do prestador). */
export async function approveReview(id: unknown): Promise<ActionResult> {
  return remove(id, db.approveReview)
}
export async function deleteProvider(id: unknown): Promise<ActionResult> {
  return remove(id, db.deleteProvider)
}
export async function deleteReview(id: unknown): Promise<ActionResult> {
  return remove(id, db.deleteReview)
}
export async function deleteQuote(id: unknown): Promise<ActionResult> {
  return remove(id, db.deleteQuote)
}

async function remove(id: unknown, fn: (id: string) => Promise<boolean>): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: EXPIRED }
  const parsed = idSchema.safeParse(id)
  if (!parsed.success) return { ok: false, message: 'Dados inválidos.' }
  if (!(await fn(parsed.data))) return { ok: false, message: NOT_FOUND }
  revalidatePath('/', 'layout')
  return { ok: true }
}
