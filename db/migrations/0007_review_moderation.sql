-- =====================================================================
--  Moderação prévia de avaliações
--
--  Avaliação nova entra "pending" e só aparece no perfil, na nota e na contagem do prestador depois que o admin a
--  aprova. As que já existem ficam "approved": até aqui elas eram publicadas na hora.
--
--  É seguro aplicar ANTES do deploy do código novo: o código antigo ignora a coluna e continua mostrando tudo.
-- =====================================================================

alter table reviews
  add column status text not null default 'approved' check (status in ('pending', 'approved'));

-- A partir daqui, um insert que esqueça o status cai na moderação em vez de ir direto para o ar.
alter table reviews alter column status set default 'pending';
