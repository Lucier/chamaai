/*
 * Importado (primeiro) pelos scripts que mexem na estrutura ou criam o admin: migrate, db-app-role e create-admin.
 * (O seed NÃO o importa de propósito: ele só vale para desenvolvimento e `--force` apaga dados.)
 *
 * Se MIGRATE_DATABASE_URL existir, ela vira a DATABASE_URL só deste processo. Serve para separar os dois usuários:
 * o app (na Vercel, por exemplo) usa DATABASE_URL com o usuário restrito; as migrações precisam do dono das tabelas.
 * Com as duas no mesmo `.env` local, o app nunca roda com a conexão do dono por engano e os scripts nunca tentam
 * migrar com o usuário restrito.
 *
 * Cuidado: com MIGRATE_DATABASE_URL no `.env` apontando para a produção, estes scripts miram a produção por padrão.
 * Por isso o banco alvo é SEMPRE impresso antes de qualquer coisa (sem a senha).
 */
if (process.env.MIGRATE_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATE_DATABASE_URL

/** `host:porta/banco` da conexão, sem usuário nem senha, para o aviso de qual banco o script vai tocar. */
export function describeTarget(connectionString: string | undefined): string {
  if (!connectionString) return '(DATABASE_URL não definida)'
  try {
    const u = new URL(connectionString)
    return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`
  } catch {
    return '(URL do banco inválida)'
  }
}

console.log(
  `• Banco alvo: ${describeTarget(process.env.DATABASE_URL)} (${process.env.MIGRATE_DATABASE_URL ? 'MIGRATE_DATABASE_URL' : 'DATABASE_URL'})`,
)
