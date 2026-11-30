# Protótipo original (só referência histórica)

Estes arquivos são o protótipo anterior ao Next.js e **não fazem parte do app**: não são servidos, nem entram na imagem Docker
(`.dockerignore`), nem são usados por nenhum script.

- `chama-ai.html` — protótipo de um arquivo só. O "modo demonstração" dele guarda os dados no `localStorage` e usa a senha de
  admin **`admin123`, que existe só neste protótipo**, sem relação com o app atual. Não hospede este arquivo em lugar nenhum.
- `supabase-setup.sql` — esquema e políticas RLS do Supabase da época. O banco atual está em `db/migrations/`.
