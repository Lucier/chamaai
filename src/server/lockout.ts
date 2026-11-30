/*
 * Bloqueio "de mentira" para e-mails que NÃO são de nenhum admin.
 *
 * Num admin de verdade, 5 senhas erradas bloqueiam a conta (no banco). Se um e-mail inexistente nunca bloqueasse,
 * bastaria errar 5 vezes e ver quem passa a responder "muitas tentativas": só o e-mail real. Este contador faz o
 * e-mail inexistente se comportar IGUAL (5 tentativas, depois bloqueado pelo mesmo tempo, vindas de qualquer IP),
 * então a resposta não revela se o e-mail existe. Fica em memória, com teto de chaves; sem decaimento no tempo, como o
 * contador real.
 */
export type AttemptTracker = {
  /** Registra uma tentativa: 'locked' = bloqueado (e a tentativa nem conta); 'allowed' = segue e é tratada como senha errada. */
  attempt(key: string, now?: number): 'allowed' | 'locked'
  size(): number
}

export function createAttemptTracker(opts: { max: number; lockMs: number; maxKeys?: number }): AttemptTracker {
  const maxKeys = opts.maxKeys ?? 20_000
  const entries = new Map<string, { count: number; lockedUntil: number }>()

  return {
    attempt(key, now = Date.now()) {
      const e = entries.get(key)
      if (e && e.lockedUntil > now) return 'locked'

      const count = (e?.count ?? 0) + 1
      // Mesma regra do banco: ao atingir o limite, trava e zera o contador (passado o bloqueio, tentativas novas).
      entries.set(key, count >= opts.max ? { count: 0, lockedUntil: now + opts.lockMs } : { count, lockedUntil: 0 })

      // Teto de memória: quem inventa e-mails sem parar descarta os mais antigos (o Map guarda a ordem de inserção).
      while (entries.size > maxKeys) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return 'allowed'
    },
    size: () => entries.size,
  }
}
