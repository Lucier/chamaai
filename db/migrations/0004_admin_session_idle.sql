-- =====================================================================
--  Sessão do admin com timeout por inatividade
--
--  - last_seen_at: última vez que a sessão foi usada. A sessão cai se ficar
--    SESSION_IDLE_HOURS sem uso (além do prazo total, expires_at). O app só
--    atualiza este campo a cada 5 minutos, para não gravar a cada requisição.
-- =====================================================================

alter table admin_sessions add column last_seen_at timestamptz not null default now();
