-- =====================================================================
--  Contadores de tentativas compartilhados (limite de requisições e bloqueio de e-mail inexistente)
--
--  Antes ficavam na memória de cada processo. Na Vercel cada requisição pode cair numa instância diferente (e a
--  instância some a qualquer momento), então o contador precisa morar no banco para valer de verdade.
--
--  - rate_limits: uma linha por chave (ex.: "login-ip:203.0.113.7"). `hits` conta na janela atual; passado
--    `reset_at`, a próxima tentativa recomeça do zero. O app apaga as linhas vencidas de carona.
-- =====================================================================

create table rate_limits (
  key      text primary key check (char_length(key) <= 500),
  hits     int not null check (hits >= 0),
  reset_at timestamptz not null
);
create index rate_limits_reset_idx on rate_limits(reset_at);

-- Mesmo critério da 0005: nenhuma tabela fica aberta à API REST do Supabase.
alter table rate_limits enable row level security;
