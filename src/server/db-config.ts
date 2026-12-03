import type { PoolConfig } from 'pg'
import { z } from 'zod'

/*
 * Como o app se conecta ao Postgres. Puro (recebe o ambiente como argumento) para poder ser testado.
 *
 *   DATABASE_URL     conexão do app. No Supabase, use a do pooler em modo transação (porta 6543).
 *   DATABASE_SSL     disable | require | verify
 *                      require = criptografa, mas não confere o certificado do servidor
 *                      verify  = confere o certificado (use DATABASE_SSL_CA com o certificado raiz do Supabase)
 *                    Sem valor: `require` para hosts *.supabase.co/.com (ou URL com sslmode=…), `verify` se houver CA, senão `disable`.
 *   DATABASE_SSL_CA  certificado raiz em PEM (Supabase: Database > Settings > SSL Configuration > Download certificate)
 *   DB_POOL_MAX      conexões por instância (padrão 10; na Vercel 5, porque são muitas instâncias)
 */

const sslModeSchema = z.enum(['disable', 'require', 'verify'])
const poolMaxSchema = z.coerce.number().int().min(1).max(50)

/** Parâmetros de SSL que o `pg` leria da URL e que sobrescreveriam o objeto `ssl` montado aqui. */
const SSL_URL_PARAMS = ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']

const SUPABASE_HOST = /\.supabase\.(co|com)$/i

export function buildPoolConfig(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env,
): PoolConfig {
  const url = new URL(databaseUrl)
  const urlSsl = url.searchParams.get('sslmode')
  for (const p of SSL_URL_PARAMS) url.searchParams.delete(p)

  // Variável de ambiente em uma linha só costuma trazer o PEM com "\n" literais.
  const ca = env.DATABASE_SSL_CA?.trim().replace(/\\n/g, '\n') || undefined

  const explicit = env.DATABASE_SSL?.trim()
  const mode = explicit
    ? sslModeSchema.parse(explicit)
    : ca
      ? 'verify'
      : SUPABASE_HOST.test(url.hostname) || (urlSsl !== null && urlSsl !== 'disable')
        ? 'require'
        : 'disable'

  const ssl =
    mode === 'disable' ? false : mode === 'require' ? { rejectUnauthorized: false } : { rejectUnauthorized: true, ca }

  const onVercel = Boolean(env.VERCEL)
  return {
    connectionString: url.toString(),
    ssl,
    max: env.DB_POOL_MAX ? poolMaxSchema.parse(env.DB_POOL_MAX) : onVercel ? 5 : 10,
    idleTimeoutMillis: onVercel ? 5_000 : 30_000,
    // Sem isto, um banco fora do ar deixa a requisição pendurada até a Vercel (ou o navegador) desistir.
    connectionTimeoutMillis: 10_000,
  }
}
