-- =====================================================================
--  Endurecimento para rodar no Supabase (inofensivo em um Postgres comum)
--
--  O Supabase publica o schema `public` numa API REST (PostgREST) aberta a quem tem a chave "anon", e dá a esses
--  papéis (anon, authenticated) acesso total às tabelas novas. O app NÃO usa essa API: fala com o banco direto, por
--  um usuário próprio. Então, aqui, fechamos a porta por duas trilhas independentes:
--
--  1) RLS ligado em todas as tabelas, sem política para anon/authenticated = negado por padrão. O usuário do app
--     ganha a política dele em `npm run db:app-role` (o dono das tabelas, que roda as migrações, dispensa RLS).
--  2) Permissões de anon/authenticated retiradas (só existem no Supabase, por isso o `if exists`).
--
--  Sem isto, quem descobrisse a chave anon poderia ler `admins` (hashes de senha) e `admin_sessions`.
-- =====================================================================

do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      -- tabelas que migrações futuras criarem já nascem sem acesso para eles
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
    end if;
  end loop;
end $$;

-- Bucket das fotos (só no Supabase, onde existe o schema `storage`). PRIVADO: a foto só sai pelo app (/uploads/…),
-- que confere se o prestador está aprovado. O teto é folgado de propósito: o app é quem limita o que entra.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('prestadores', 'prestadores', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;
