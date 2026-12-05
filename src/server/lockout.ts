import 'server-only'
import { withTransaction } from './db'

/*
 * Bloqueio "de mentira" para e-mails que NÃO são de nenhum admin.
 *
 * Num admin de verdade, 5 senhas erradas bloqueiam a conta (no banco). Se um e-mail inexistente nunca bloqueasse,
 * bastaria errar 5 vezes e ver quem passa a responder "muitas tentativas": só o e-mail real. Este contador faz o
 * e-mail inexistente se comportar IGUAL (5 tentativas, depois bloqueado pelo mesmo tempo, vindas de qualquer IP),
 * então a resposta não revela se o e-mail existe.
 *
 * Fica no Postgres (tabela rate_limits) e não em memória: na Vercel cada requisição pode cair numa instância diferente,
 * e um contador por instância quase nunca chegaria a 5, entregando justamente a diferença que se quer esconder.
 * Sem decaimento no tempo, como o contador real; só esquece um e-mail que ficou parado por IDLE_FORGET_MS, para a
 * tabela não crescer para sempre com e-mails inventados.
 */

/** Um e-mail sem nova tentativa por este tempo (e que não está bloqueado) volta a zero. */
export const IDLE_FORGET_MS = 24 * 3_600_000

export type AttemptResult = 'allowed' | 'locked'

/**
 * Registra uma tentativa de senha para um e-mail inexistente: 'locked' = bloqueado (e a tentativa nem conta);
 * 'allowed' = segue e é tratada como senha errada. Mesma regra do banco para admins reais: ao atingir `max`, trava e
 * o contador recomeça quando o bloqueio acaba. A linha é travada (FOR UPDATE), então tentativas simultâneas não furam a conta.
 */
export async function attemptUnknownEmail(
  email: string,
  opts: { max: number; lockMs: number },
): Promise<AttemptResult> {
  const key = `unknown-email:${email}`
  return withTransaction(async (client) => {
    // Garante a linha (vencida, hits 0) para o SELECT ... FOR UPDATE ter o que travar mesmo na primeira tentativa.
    await client.query(
      `insert into rate_limits (key, hits, reset_at) values ($1, 0, now()) on conflict (key) do nothing`,
      [key],
    )
    const { rows } = await client.query<{ hits: number; live: boolean }>(
      `select hits, reset_at > now() as live from rate_limits where key = $1 for update`,
      [key],
    )
    const row = rows[0]
    const live = row?.live ?? false
    const hits = live ? (row?.hits ?? 0) : 0
    if (live && hits >= opts.max) return 'locked'

    const count = hits + 1
    const locking = count >= opts.max
    await client.query(
      `update rate_limits set hits = $2, reset_at = now() + make_interval(secs => $3) where key = $1`,
      [key, count, (locking ? opts.lockMs : IDLE_FORGET_MS) / 1000],
    )
    return 'allowed'
  })
}
