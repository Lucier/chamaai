/*
 * Cria (ou atualiza) o usuário do banco que o APP usa em produção, com o mínimo de poder.
 *   npm run db:app-role      -> usa APP_DB_USER (padrão chamaai_app) e APP_DB_PASSWORD do ambiente
 *
 * Por quê: o usuário que o compose cria (POSTGRES_USER) é SUPERUSUÁRIO. Se o app rodasse com ele, qualquer
 * falha futura de injeção de SQL daria o banco inteiro (apagar tabelas, `COPY ... PROGRAM`, ler o disco).
 * O usuário criado aqui só faz SELECT/INSERT/UPDATE/DELETE nas tabelas do app: não cria nem altera tabelas,
 * não é superusuário e não enxerga `schema_migrations`. Migrações e `admin:create` continuam com o superusuário.
 *
 * Idempotente: pode rodar a cada subida (o compose roda depois de `db:migrate`). Sem APP_DB_PASSWORD, não faz nada.
 * Tabelas criadas por migrações futuras já nascem com o mesmo acesso (ALTER DEFAULT PRIVILEGES) — mas, como as
 * migrações ligam RLS em todas as tabelas (0005), rode este script de novo depois de cada `db:migrate` para o usuário
 * do app ganhar a política das tabelas novas.
 *
 * No Supabase: rode com a conexão do dono (usuário `postgres`, pooler em modo sessão ou conexão direta; veja
 * MIGRATE_DATABASE_URL no README). O app depois se conecta pelo pooler como `<APP_DB_USER>.<ref-do-projeto>`.
 */
import './migration-url'
import { closePool, getPool } from '../src/server/db'

/** Nome do usuário: minúsculas/dígitos/_ — vira identificador SQL entre aspas sem precisar de escape. */
const ROLE_RE = /^[a-z_][a-z0-9_]{0,62}$/
/** A senha entra numa URL postgres://… montada pelo compose: só caracteres que não precisam de escape. */
const PASSWORD_RE = /^[A-Za-z0-9._~-]{16,}$/

async function main() {
  const user = process.env.APP_DB_USER?.trim() || 'chamaai_app'
  const password = process.env.APP_DB_PASSWORD
  if (!password) {
    console.log('• APP_DB_PASSWORD não definido — usuário restrito do app não criado.')
    return
  }
  if (!ROLE_RE.test(user)) throw new Error('APP_DB_USER inválido: use minúsculas, dígitos e _ (máx. 63).')
  if (!PASSWORD_RE.test(password)) {
    throw new Error(
      'APP_DB_PASSWORD inválida: use pelo menos 16 caracteres entre letras, dígitos e . _ ~ - (ele vai numa URL). ' +
        'Gere com: openssl rand -hex 24',
    )
  }

  const client = await getPool().connect()
  try {
    const { rows: me } = await client.query<{ u: string }>('select current_user as u')
    if (me[0]!.u === user) throw new Error('APP_DB_USER não pode ser o mesmo usuário que roda as migrações.')

    await client.query('begin')
    const { rows: current } = await client.query<{ rolsuper: boolean }>(
      'select rolsuper from pg_roles where rolname = $1',
      [user],
    )
    const exists = current.length > 0
    // No Postgres 16+ quem só tem CREATEROLE (o dono no Supabase, que não é superusuário) leva "permission denied to alter role"
    // só por escrever `nosuperuser` num ALTER ROLE, mesmo com o papel já sendo comum. Então a cláusula só entra quando é preciso
    // rebaixar um papel que está como superusuário (o que só um superusuário consegue, ex.: o Postgres do Docker) e, na criação.
    const nosuperuser = !exists || current[0]!.rolsuper ? ' nosuperuser' : ''
    // CREATE/ALTER ROLE não aceitam parâmetros; format(%I/%L) do próprio Postgres cita identificador e senha com segurança.
    const { rows } = await client.query<{ sql: string }>(
      `select format('%s %I login' || $4::text || ' nocreatedb nocreaterole noreplication password %L', $1::text, $2::text, $3::text) as sql`,
      [exists ? 'alter role' : 'create role', user, password, nosuperuser],
    )
    await client.query(rows[0]!.sql)

    const role = `"${user}"`
    await client.query(`grant usage on schema public to ${role}`)
    await client.query(`revoke create on schema public from ${role}`)
    await client.query(`grant select, insert, update, delete on all tables in schema public to ${role}`)
    // O controle de migrações é assunto do superusuário: o app não precisa nem deve vê-lo.
    const { rows: mig } = await client.query<{ ok: boolean }>(
      `select to_regclass('public.schema_migrations') is not null as ok`,
    )
    if (mig[0]!.ok) await client.query(`revoke all on table public.schema_migrations from ${role}`)
    // As migrações ligam RLS: sem política, nem o usuário do app enxerga as tabelas. Esta política libera SÓ ele
    // (anon/authenticated do Supabase continuam sem nada). O PostgreSQL substitui a política se ela já existir.
    const { rows: tables } = await client.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations' order by 1`,
    )
    for (const { tablename } of tables) {
      const table = `public."${tablename.replaceAll('"', '""')}"`
      await client.query(`drop policy if exists app_access on ${table}`)
      await client.query(`create policy app_access on ${table} for all to ${role} using (true) with check (true)`)
    }
    // Tabelas que migrações FUTURAS criarem (como o usuário atual) já nascem acessíveis ao app.
    await client.query(
      `alter default privileges in schema public grant select, insert, update, delete on tables to ${role}`,
    )
    await client.query('commit')
    console.log(`✓ Usuário do app pronto: ${user} (só leitura/escrita de dados, sem DDL).`)
  } catch (err) {
    await client.query('rollback').catch(() => undefined)
    throw err
  } finally {
    client.release()
  }
}

main()
  .catch((err) => {
    console.error('✗', err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => closePool())
