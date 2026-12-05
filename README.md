# Chama Aí

Catálogo de profissionais de confiança da sua cidade (eletricista, diarista, encanador…) com contato direto
pelo WhatsApp, avaliações e painel de aprovação para o administrador.

Conversão do protótipo `chama-ai.html` (HTML único + Supabase) para uma aplicação completa:

| Camada          | Tecnologia                                                          |
| --------------- | ------------------------------------------------------------------- |
| App / UI        | **Next.js 16** (App Router, Server Components, Server Actions), React 19 |
| Estilo          | **Tailwind CSS 4** (tokens do protótipo em `src/app/globals.css`)   |
| Validação       | **Zod 4** — os mesmos schemas validam no navegador e no servidor    |
| Banco           | **PostgreSQL 17** (`pg`, SQL puro, migrações em `db/migrations`)    |
| Runtime         | **Node.js 24**                                                      |
| Infra           | **Docker** / Docker Compose (imagem `standalone`, não-root)         |
| Testes          | Vitest (regras de negócio, schemas, uploads, senha)                 |

## Rodando

### Com Docker (app + banco + migração)

```bash
cp .env.example .env        # ajuste POSTGRES_PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD e gere o JWT_SECRET (openssl rand -base64 48)
                            # e o APP_DB_PASSWORD (openssl rand -hex 24)
docker compose up -d --build
```

Sobe nesta ordem: `db` (Postgres) → `migrate` (aplica as migrações, cria o usuário restrito do app e cria/atualiza o admin, depois termina) → `app`
em <http://localhost:3000> (a porta 3000 só é publicada no próprio computador; para a rede, use o HTTPS local abaixo). Dados ficam nos volumes `pgdata` (banco) e `uploads` (fotos) e sobrevivem a `docker compose down`
(só `down -v` apaga).

Dados de exemplo (os mesmos 11 prestadores do protótipo), opcional e **só para teste**:

```bash
docker compose run --rm migrate npm run db:seed
```

### Desenvolvimento local

```bash
cp .env.example .env
docker compose up -d db     # só o Postgres (exposto em 127.0.0.1:5432)
npm install
npm run db:migrate          # cria as tabelas
npm run admin:create        # cria o admin com ADMIN_EMAIL / ADMIN_PASSWORD do .env
npm run db:seed             # (opcional) dados de exemplo
npm run dev                 # http://localhost:3000
```

Outros scripts: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
Criar outro admin: `npm run admin:create -- ana@exemplo.com "uma-senha-forte"`.

## Produção: Vercel + Supabase

O app roda na **Vercel** (funções serverless), com o **Postgres do Supabase** e as fotos no **Supabase Storage**. O Docker continua valendo
para rodar tudo em uma máquina só; o que muda na nuvem é onde ficam o banco, as fotos e os contadores de tentativas.

| O quê | Em Docker / dev | Na Vercel + Supabase |
| ----- | --------------- | -------------------- |
| Banco | container `db` | Postgres do Supabase, pelo **pooler em modo transação** (porta 6543) |
| Fotos | volume `uploads` (`STORAGE_DRIVER=local`) | **bucket privado** `prestadores` (`STORAGE_DRIVER=supabase`, o padrão na Vercel) |
| Limites de tentativas e bloqueio de e-mail inexistente | tabela `rate_limits` | a mesma (valem para todas as instâncias; um contador em memória não limitaria nada na Vercel) |
| Migrações e criação do admin | serviço `migrate` | `npm run db:migrate`, `db:app-role` e `admin:create` **na sua máquina**, contra o Supabase |

### 1. Supabase

1. Crie o projeto e anote a região. A função da Vercel precisa ficar **na mesma região do banco**: cada consulta é uma ida ao banco, e a distância pesa mais que qualquer otimização.
   O `vercel.json` vem com `iad1` (Washington, ao lado do Supabase *East US (N. Virginia)*). Com o Supabase em *South America (São Paulo)*, troque `regions` para `["gru1"]`.
2. Em **Connect**, copie as duas conexões (troque `[YOUR-PASSWORD]` pela senha do banco):
   - **Session pooler** (porta 5432) → só para as migrações (`MIGRATE_DATABASE_URL`). Funciona em IPv4; a conexão direta (`db.<ref>.supabase.co`) só em IPv6.
   - **Transaction pooler** (porta 6543) → para o app (`DATABASE_URL`).
3. Baixe o certificado raiz em **Database → Settings → SSL Configuration → Download certificate**. Com ele o app **confere** o servidor (`DATABASE_SSL_CA`);
   sem ele, a conexão é criptografada mas não verificada.
4. O app **não usa** a API REST/GraphQL do Supabase (fala com o banco direto). Em **Settings → API** você pode desativar a *Data API* de vez. Mesmo que fique ligada,
   a migração `0005` deixa as tabelas fechadas para ela (veja "Banco de dados").
5. Chaves de API: em **Settings → API Keys**, copie a **secret key** (`sb_secret_…`, ou a `service_role` antiga). Ela é só do servidor.

### 2. Migrar e criar o admin (da sua máquina)

No `.env` local (nunca versionado), preencha:

```bash
MIGRATE_DATABASE_URL=postgres://postgres.<ref>:<senha>@aws-0-<regiao>.pooler.supabase.com:5432/postgres   # session pooler, usuário postgres
APP_DB_PASSWORD=<saída de: openssl rand -hex 24>   # a senha que o app vai usar (guarde: vai para a Vercel)
ADMIN_EMAIL=voce@exemplo.com
ADMIN_PASSWORD=uma-senha-forte-de-10+-caracteres
DATABASE_SSL_CA="-----BEGIN CERTIFICATE-----\nMIID...\n-----END CERTIFICATE-----"   # opcional, mas recomendado (veja abaixo)
```

**Senha com caracteres especiais** (`#`, `@`, `/`, `?`, `:`, `%`…) precisa ir codificada na URL (`#` → `%23`, `@` → `%40`…; `node -e "console.log(encodeURIComponent(process.argv[1]))" 'sua#senha'`).
Um `#` sem codificar corta o valor no `.env` (vira comentário) e a URL fica inválida.

O `.env` não executa comandos: para o certificado, gere o valor em uma linha só (com `\n` literais) e cole entre aspas:
`awk 'NF { sub(/\r/, ""); printf "%s\\n", $0 }' prod-ca-2021.crt`.

```bash
npm ci
npm run db:migrate      # tabelas, RLS, bucket privado "prestadores", tabela de limites
npm run db:app-role     # cria o usuário restrito chamaai_app (sem DDL) e a política dele nas tabelas
npm run admin:create    # cria o admin
```

`MIGRATE_DATABASE_URL`, quando existe, vale **só para esses scripts** (`scripts/migration-url.ts`): o app nunca roda com a conexão do dono.
**Cuidado:** com ela no `.env`, `db:migrate` e `admin:create` miram a **produção** por padrão, mesmo se você achou que estava no banco local. Cada script imprime
`• Banco alvo: <host>/<banco>` antes de agir; confira. Para trabalhar no banco local, comente a linha (ou guarde-a num arquivo à parte e use `node --env-file`).
**Depois de cada migração nova, rode `npm run db:app-role` de novo** (as tabelas novas nascem com RLS ligado e o usuário do app só as enxerga depois disso).
Confira em **Storage** que o bucket `prestadores` existe e é *privado*.

### 3. Vercel

Importe o repositório (framework Next.js, detectado sozinho; o `vercel.json` fixa `npm ci` e a região) e defina as variáveis de **Production**:

| Variável | Valor |
| -------- | ----- |
| `DATABASE_URL` | transaction pooler com o usuário **do app**: `postgres://chamaai_app.<ref>:<APP_DB_PASSWORD>@aws-0-<regiao>.pooler.supabase.com:6543/postgres` (o `.<ref>` depois do usuário é exigido pelo pooler) |
| `DATABASE_SSL_CA` | o certificado raiz em PEM (aceita colar com quebras de linha reais) |
| `JWT_SECRET` | `openssl rand -base64 48` (≥ 32 caracteres) |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | a secret key do Supabase (marque como *Sensitive*; **nunca** use o prefixo `NEXT_PUBLIC_`) |
| `COOKIE_SECURE` | `true` |

Não coloque na Vercel: `MIGRATE_DATABASE_URL`, `ADMIN_*`, `APP_DB_PASSWORD`, `POSTGRES_*` nem `UPLOAD_DIR` (o disco da Vercel é só de leitura). O padrão `TRUSTED_PROXY_HOPS=1`
já serve: a Vercel sobrescreve `X-Forwarded-For` com o IP real do cliente. Faça o deploy e confira:

```bash
curl https://<seu-dominio>/api/health      # {"status":"ok"} = o app alcança o banco com o usuário restrito
```

Depois entre em `/admin` (o link não aparece no menu), faça um cadastro de teste com fotos e aprove-o: a foto deve aparecer na busca.

### O que muda por rodar na Vercel

- **Corpo de requisição de até 4,5 MB** (limite das funções da Vercel; acima disso ela responde `413` sem chamar o app). Por isso a foto que sobe tem teto de **1 MB**
  (`MAX_PHOTO_BYTES`): o navegador já a reduz para 1280 px/JPEG, o pior caso medido (ruído puro) fica em ~0,85 MB e uma foto de verdade em 150–500 KB.
  4 fotos + campos = no máximo ~4,3 MB, e `src/lib/limits.test.ts` falha se alguém aumentar isso além do limite da Vercel.
- **As fotos passam pelo app** (`/uploads/…` lê do bucket privado com a chave de servidor), porque a regra "só prestador aprovado aparece" mora no app. A resposta vai com
  `s-maxage=3600`, então o cache da Vercel absorve quase todas as visitas; uma foto de prestador recusado ou apagado pode continuar visível por até 1 h nesse cache.
- **Conexões com o banco**: cada instância abre até 5 (`DB_POOL_MAX`) pelo pooler, e `@vercel/functions` fecha as ociosas antes de a instância congelar.
- **Bloqueio de robôs (Vercel BotID) só existe aqui**: cadastro, login do admin, avaliação e pedido de orçamento passam por `isBot()` (`src/server/bot.ts`), e o navegador anexa
  o desafio invisível (`src/instrumentation-client.ts`). Fora da Vercel (Docker, `next start`) os dois lados ficam desligados de propósito: o script do desafio é servido pela plataforma e,
  sem ele, o `fetch` instrumentado travava os envios em "Enviando…". O lado do navegador liga por `BOTID_ENABLED`, fixado **no build** por `next.config.ts` (`VERCEL` definida ⇒ liga),
  e `src/server/bot.test.ts` trava esse desenho. Se criar outro envio público, liste-o em `instrumentation-client.ts` **e** chame `isBot()` no servidor.
- **Planos**: o plano Hobby da Vercel é só para uso não comercial; e projetos gratuitos do Supabase são **pausados após uma semana sem uso**. Confira os termos antes de publicar.

### Rotação de chaves e segredos

**Quando trocar:** na hora, se qualquer segredo passou por conversa, print, tela compartilhada, e-mail ou commit, ou se alguém que o conhecia saiu do projeto; fora isso,
de tempos em tempos. O repositório é **público**: se um segredo chegar a ser commitado, considere-o vazado, **troque primeiro** (reescrever o histórico não adianta, há forks
e caches) e só depois limpe. O GitHub tem *secret scanning* e *push protection* ligados, mas só pegam formatos conhecidos.

Os valores na Vercel são **Secret** (ocultos, não saem nem em `vercel env pull`): guarde cada valor novo no seu gerenciador de senhas antes de colocá-lo lá.
Mudar variável **só vale no próximo deploy** (`git push` ou `vercel redeploy`). Depois de qualquer rotação, confira: `curl https://<seu-dominio>/api/health` → `ok`,
entre em `/admin` e abra a foto de um prestador aprovado.

| Segredo | Como trocar | O que acontece |
| ------- | ----------- | -------------- |
| `JWT_SECRET` | `openssl rand -base64 48` → `vercel env rm JWT_SECRET production` → `vercel env add JWT_SECRET production` → deploy | **Todas as sessões do admin caem** (e os cookies de "dispositivo confiável"); é só entrar de novo. Não há período de convivência entre a chave velha e a nova. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → **Settings → API Keys**: crie uma secret key **nova** (`sb_secret_…`), troque na Vercel, faça o deploy, confira que as fotos abrem e **só então** apague a antiga | Sem queda, se essa ordem for seguida. Revogar antes do deploy derruba as fotos até o deploy terminar. |
| Senha do usuário do app (`chamaai_app`) | gere com `openssl rand -hex 24`; no `.env` local ponha em `APP_DB_PASSWORD` e rode `npm run db:app-role` (confira o `• Banco alvo:` que ele imprime); em seguida troque a senha dentro de `DATABASE_URL` na Vercel e faça o deploy | A senha nova vale **assim que o script roda**: o site no ar não abre conexões novas até o deploy terminar. Deixe a `DATABASE_URL` nova pronta e faça os dois passos em seguida. |
| Senha do dono do banco (`postgres`) | Supabase → **Database → Settings → Reset database password**; atualize `MIGRATE_DATABASE_URL` no `.env` **local** | O app não usa esse usuário: o site não é afetado. |
| Senha do admin | no painel, **Segurança da conta → Trocar senha** (as sessões dos outros aparelhos caem); se suspeitar de roubo de sessão, use também **Sair de todos os aparelhos** | O navegador atual continua logado. |
| `DATABASE_SSL_CA` | a raiz atual (*Supabase Root 2021 CA*) **vence em 26/04/2031**. Baixe a nova em **Database → Settings → SSL Configuration**, compare a impressão digital (`openssl x509 -in arquivo.crt -noout -fingerprint -sha256`) com a que o servidor apresenta (`openssl s_client -starttls postgres -connect <host-do-pooler>:6543 -showcerts`) e troque na Vercel | Se o Supabase anunciar uma raiz nova, **cole as duas no mesmo valor** (PEMs um depois do outro) durante a transição: o `pg` aceita várias, e o site não cai. Um certificado errado derruba a conexão com o banco. |

## Variáveis de ambiente

| Variável            | Padrão        | Para quê                                                              |
| ------------------- | ------------- | --------------------------------------------------------------------- |
| `DATABASE_URL`      | —             | Conexão Postgres (o compose monta sozinho para o container `app`)     |
| `UPLOAD_DIR`        | `./uploads`   | Pasta das fotos com `STORAGE_DRIVER=local` (`/data/uploads`, um volume, no Docker) |
| `STORAGE_DRIVER`    | `local` (na Vercel: `supabase`) | Onde ficam as fotos: `local` (disco) ou `supabase` (bucket privado) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | — | Obrigatórias com `STORAGE_DRIVER=supabase`. A chave é de **servidor** (secret key `sb_secret_…` ou `service_role`) |
| `SUPABASE_STORAGE_BUCKET` | `prestadores` | Nome do bucket privado (a migração `0005` cria o `prestadores`) |
| `DATABASE_SSL` / `DATABASE_SSL_CA` | auto | `disable`, `require` (criptografa, não confere o certificado) ou `verify` (confere; use com `DATABASE_SSL_CA`, o certificado raiz em PEM). Sem valor: `require` para hosts `*.supabase.co/.com`, `verify` se houver CA, senão `disable`. O `sslmode` da URL é ignorado em favor destas |
| `DB_POOL_MAX`       | `10` (na Vercel: `5`) | Conexões do app com o banco, por instância                |
| `MIGRATE_DATABASE_URL` | —          | Só para `db:migrate`, `db:app-role` e `admin:create`: conexão do **dono** das tabelas. Quando existe, esses scripts a usam no lugar de `DATABASE_URL` e imprimem o banco alvo. O `db:seed` a ignora de propósito |
| `COOKIE_SECURE`     | `false`       | **Use `true` em produção com HTTPS**, senão o login não é "secure"    |
| `APP_DB_USER` / `APP_DB_PASSWORD` | `chamaai_app` / — | Usuário do banco que o **app** usa, sem poder de superusuário nem DDL (veja "Banco de dados"). A senha é obrigatória no compose: ≥ 16 caracteres entre letras, dígitos e `. _ ~ -` (ela vai numa URL). Gere com `openssl rand -hex 24` |
| `TRUSTED_PROXY_HOPS` | `1`          | Quantos proxies de confiança ficam entre o cliente e o app (o Caddy do perfil `https` = 1; sem proxy = 0). Define de onde se lê o IP nos limites de tentativas |
| `APP_BIND`          | `127.0.0.1`   | Onde a porta do app é publicada. `0.0.0.0` abre para a rede em http puro (veja "Login do admin") |
| `SESSION_TTL_DAYS`  | `7`           | Duração total da sessão do admin (validade do JWT)                    |
| `SESSION_IDLE_HOURS` | `12`         | Horas sem usar o painel até a sessão cair (além do prazo total acima) |
| `QUOTE_RETENTION_DAYS` | `90`       | Dias até um pedido de orçamento (dados pessoais do cliente) ser apagado sozinho; `0` = nunca |
| `APP_MEM_LIMIT`     | `1g`          | Teto de memória do container `app` (`mem_limit` do compose)           |
| `JWT_SECRET`        | —             | **Obrigatória** (≥ 32 caracteres) para o app. Assina o JWT do admin. Gere com `openssl rand -base64 48`; trocar desloga todos os admins. Não é usada por `migrate`/`seed` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | —| Admin criado pelo `migrate`/`admin:create` (senha nova: ≥ 10 caracteres, até 72 bytes, com letras e números, sem conter o e-mail). O `.env` é a fonte da verdade: com a mesma senha rodar de novo não muda nada; com outra, redefine a senha e **encerra todas as sessões** |

## Telas e rotas (do HTML para o Next)

| Tela do protótipo        | Rota                          | Observações                                                                                   |
| ------------------------ | ----------------------------- | --------------------------------------------------------------------------------------------- |
| Aba "Encontrar serviço"  | `/`                           | Filtros no URL (`?q=&categoria=&cidade=&ordem=&pagina=`) — compartilháveis, voltar/avançar funcionam |
| Modal de perfil          | `/prestador/[id]`             | **Rota interceptada**: abre como modal por cima da busca/admin e, em link direto/recarga, vira página cheia |
| Aba "Sou prestador"      | `/cadastro`                   | Fotos reduzidas no navegador (1280 px, JPEG) antes do envio; o envio é `POST /api/cadastro` (rota, não Server Action) |
| Admin (login + painel)   | `/admin?aba=…&pagina=…`       | Sem link no menu: acesse digitando `/admin`. `aba` = `pendentes` (padrão), `aprovados`, `outros`, `avaliacoes`, `orcamentos` |
| Estados de erro / vazio  | `error.tsx`, `not-found.tsx`, estados em `results.tsx` | Mesmos textos do protótipo                                       |

Funcionalidades preservadas: busca sem acento com todas as palavras, ordenação (nota, menor preço com "a combinar" no fim, recentes),
chips com contagem, "pedir orçamento" (abre o WhatsApp com a mensagem pronta e guarda uma cópia para o admin), compartilhar
(Web Share / copiar link), avaliações com distribuição por estrelas (uma por aparelho), moderação (aprovar, recusar, pausar,
reativar, excluir com confirmação), apagar avaliações/orçamentos, impressão/PDF do painel, layout responsivo.

## Paginação

Toda lista de registros é paginada **no banco** (`limit`/`offset`, com `count(*)` para o total; nunca se carrega a tabela inteira). Os tamanhos ficam em
`PAGE_SIZE` (`src/lib/pagination.ts`):

| Lista | Por página | Como navega |
| --- | --- | --- |
| Busca pública (`/`) | 12 | `?pagina=N` (a página 1 não aparece na URL); trocar qualquer filtro volta à página 1 |
| Admin: cadastros pendentes | 10 (cartões grandes) | `?aba=pendentes&pagina=N` |
| Admin: aprovados, pausados/recusados, avaliações, orçamentos | 20 | `?aba=…&pagina=N` |
| Avaliações no perfil | 10 | botão **Ver mais avaliações** (Server Action `loadMoreReviews`), sem mudar a URL: o perfil abre como modal e não pode virar outra página |

- O paginador (`src/components/ui/pager.tsx`) são **links comuns**: funciona sem JavaScript, o botão voltar anda pelas páginas e cada página tem URL própria.
  No celular mostra "Página X de Y" no lugar da fileira de números.
- A página pedida é **limitada ao intervalo válido**: `?pagina=999` mostra a última e `?pagina=abc` (ou acima de `MAX_PAGE`) mostra a primeira. Uma lista que
  encolheu (o admin aprovou o último cadastro da página 3) não deixa uma página vazia para trás.
- Toda ordenação desempata por `id`, senão registros empatados (mesmo preço, mesma data) trocariam de lugar entre as páginas e um prestador apareceria duas
  vezes ou nenhuma.
- Os totais do painel (chips das abas e cartões de estatística) vêm de **uma consulta de contagem**, não do tamanho da página carregada.
  No perfil, a nota média e o gráfico de 5★ a 1★ também vêm do banco, então valem para todas as avaliações, não só para as 10 da tela.
- **Imprimir / PDF** no painel imprime só a página atual da lista (o paginador some na impressão).

## PWA (app instalável)

O Chama Aí pode ser instalado na tela inicial do celular ou como app no desktop.

| Peça | Onde | Para quê |
| --- | --- | --- |
| Manifest | `src/app/manifest.ts` (servido em `/manifest.webmanifest`) | nome, cores, `display: standalone`, ícones e atalho "Cadastrar" |
| Ícones | `public/icons/*.png`, `src/app/apple-icon.png` | 192/512 (`any`), 512 `maskable` (Android) e 180 opaco (iOS) |
| Service worker | `public/sw.js` | exigido para instalar; mostra `public/offline.html` sem internet |
| Botão "Instalar app" | `src/components/layout/pwa.tsx`, `src/lib/pwa-install.ts` | no rodapé, só no celular (o cabeçalho não tem mais o botão). Usa o prompt nativo quando o navegador oferece; **em qualquer navegador de celular, mesmo sem prompt** (http, iPhone, Firefox…), abre um passo a passo do navegador |

- **Ícone na barra de endereços**: é do navegador (Chrome/Edge no desktop). Ele aparece sozinho quando o app cumpre os critérios acima. No Chrome do
  Android a instalação fica no menu ⋮ → *Instalar app*; por isso o app também tem o próprio botão.
- **Botão no celular sem HTTPS**: ele aparece mesmo em `http://192.168.x.x:3000` (exige `APP_BIND=0.0.0.0`), mas sem HTTPS o navegador só consegue criar um **atalho** na tela inicial
  (abre dentro do navegador); a instalação como app de verdade e o modo offline exigem HTTPS. No desktop não há botão no app: use o ícone de instalar da barra de endereços do navegador.
- **Precisa de HTTPS** (ou `localhost`) para instalar de verdade. Abrir pelo IP da rede, como `http://192.168.x.x:3000`, **não** instala nem registra o service worker.
  Para o celular, use o HTTPS local da seção abaixo.
- **Cache**: o service worker nunca guarda páginas (o conteúdo é dinâmico e o `/admin` depende de sessão). Só guarda `/_next/static/*` (arquivos com hash)
  e a página offline. Ao mudar `public/sw.js` ou `public/offline.html`, aumente `VERSION` em `sw.js`.
- **Só em produção**: o registro do service worker é desligado em `npm run dev`.
- **Trocar o ícone**: edite os SVGs em `scripts/icons/` e rode `sh scripts/icons/generate.sh` (precisa do ImageMagick).
- O `Dockerfile` copia `public/` para a imagem final; sem isso o service worker e os ícones dariam 404.

## HTTPS local (para instalar o PWA no celular)

Um proxy [Caddy](https://caddyserver.com) (serviço `proxy`, perfil `https` do compose) termina o TLS com um certificado de uma **CA local sua**.

```bash
bash scripts/https/setup.sh        # gera a CA (uma vez) e o certificado com o IP atual da máquina
echo 'COMPOSE_PROFILES=https' >> .env   # já liga o proxy no `docker compose up -d`
docker compose up -d
```

| Endereço | O que é |
| --- | --- |
| `https://<ip>:8443` | o app por HTTPS (HTTP/2) — é este que permite **instalar** |
| `http://<ip>:8080` | página para **baixar e instalar a CA** no celular — **só existe enquanto você mantém o serviço `ca` ligado** (veja abaixo) |
| `http://localhost:3000` | o app sem HTTPS, só no próprio computador (a porta não é publicada na rede; `APP_BIND=0.0.0.0` a abre, mas aí o login do admin é recusado) |

**No celular** (mesmo Wi-Fi), **uma vez por aparelho**:

```bash
docker compose up -d ca      # liga a página da CA (http, porta 8080)
# no celular: abra http://<ip>:8080, CONFIRA a impressão digital, baixe e instale o certificado
docker compose stop ca       # desliga: ela não precisa ficar no ar
```

A página da CA é **http puro** (o celular ainda não confia no HTTPS), então alguém na mesma rede poderia trocar o certificado no caminho. Por isso ela fica
desligada e a impressão digital mostrada nela **não basta**: compare com a que o `setup.sh` imprimiu no computador (ou rode
`openssl x509 -in certs/ca/ca.crt -noout -fingerprint -sha256`). Se for diferente, não instale. Depois, abra `https://<ip>:8443` (a página traz o passo a
passo de Android e iPhone). O Android exige tela de bloqueio configurada para aceitar certificado de CA.

- **IP mudou** (o roteador renovou o endereço)? Rode `bash scripts/https/setup.sh` de novo e `docker compose restart proxy`. A CA é mantida, então o celular
  continua confiando; só o certificado do servidor é refeito. Nomes/IPs extras: `bash scripts/https/setup.sh 192.168.1.50 meu-pc.local`.
- **Validade**: o certificado do servidor vale 365 dias (a Apple recusa mais de 825); a CA, 10 anos. O `setup.sh` mostra a data de vencimento.
- **Segurança**: a CA só vale para IPs privados, `localhost` e `*.local` (*name constraints*): se `certs/ca/ca.key` vazar, ela ainda não emite certificado
  para `google.com`. Essa chave **nunca** vai para o container nem para a pasta servida pelo serviço `ca`. Mesmo assim, guarde-a e não a versione — `certs/` está no
  `.gitignore` e no `.dockerignore`. Se perdê-la, apague `certs/` e rode o script de novo (e reinstale a CA no celular).
- **Cookie de sessão**: recebe o atributo `Secure` automaticamente quando a requisição chega por HTTPS (`X-Forwarded-Proto`), sem precisar de `COOKIE_SECURE=true`.
  O **login do admin só é oferecido por HTTPS ou localhost** (veja "Login do admin").
- **Remover**: apague a CA nas configurações de certificados do celular e `docker compose --profile https down` (ou tire `COMPOSE_PROFILES` do `.env`).
- Só testa/desenvolve na máquina: **não use esta CA em produção**. Em produção, use um domínio real com certificado público (Let's Encrypt).

## Login do admin

- **HTTPS obrigatório**: fora de `localhost`, o formulário de login só aparece se a requisição chegou por HTTPS (o proxy precisa enviar
  `X-Forwarded-Proto: https`; o Caddy do compose já envia). Por http puro a senha e o cookie passariam em texto claro pela rede, então a
  página mostra um aviso no lugar do formulário e a Server Action também recusa. O servidor ainda envia `Strict-Transport-Security`.
- **Senha**: guardada só como hash **bcrypt** (custo 12, sal próprio por hash), calculado pelo pacote **nativo** `bcrypt` na thread pool
  (o `bcryptjs` rodava na mesma thread das requisições e uma enxurrada de logins travaria o site). Nunca é criptografada de forma reversível, então
  ninguém — nem quem acessa o banco — consegue "descriptografar" uma senha. Hashes antigos (scrypt) continuam valendo e são
  trocados por bcrypt no primeiro login. O bcrypt só lê os 72 primeiros bytes, por isso a política recusa senhas maiores.
- **Sessão**: cookie `httpOnly` + `SameSite=Lax` com um **JWT HS256** (`jose`) assinado com `JWT_SECRET`, com `iss`, `aud`, `exp`,
  `jti` e `ver`. A verificação aceita só HS256 (nunca `alg: none`). Sob HTTPS o cookie se chama `__Host-chamaai_admin` (prefixo `__Host-`: o navegador só o
  aceita com `Secure`, `Path=/` e sem `Domain`, e nenhum outro site/subdomínio consegue sobrescrevê-lo). Além do prazo total (`SESSION_TTL_DAYS`), a sessão
  cai depois de `SESSION_IDLE_HOURS` sem uso (`admin_sessions.last_seen_at`, regravado no máximo a cada 5 min).
- **Revogação**: o JWT sozinho não basta. O banco guarda o *hash* do `jti` em `admin_sessions`; o logout apaga a linha e o mesmo token
  deixa de valer. `admins.token_version` invalida todos os tokens quando a senha muda.
- **Força bruta**: 5 senhas erradas seguidas bloqueiam a conta por 15 min (no banco, sobrevive a reinício), além dos limites por requisição
  (10 tentativas por IP e 5 por e-mail+IP a cada 15 min, na tabela `rate_limits`: valem para todas as instâncias e sobrevivem a reinício). A tentativa é **reservada de forma atômica** (a linha do admin é travada com `FOR UPDATE` e a
  falha é contada antes de conferir a senha): 50 requisições simultâneas não testam 50 senhas, só passam as 5 primeiras. Um e-mail que não existe também
  bloqueia depois de 5 tentativas (`src/server/lockout.ts`, também no banco: um contador por instância quase nunca chegaria a 5 na Vercel e entregaria quais e-mails existem), então a resposta não revela se o e-mail existe.
- **Dono não fica trancado do lado de fora**: depois de um login bem-sucedido o navegador recebe o cookie `chamaai_trusted` (JWT de outra
  audiência, 30 dias, amarrado à versão da credencial). Com ele, o bloqueio por força bruta não impede o admin de entrar (ainda precisa da senha
  certa), então quem só descobriu o e-mail não consegue deixar o admin sem acesso. Trocar a senha invalida esse cookie. Se o bloqueio pegar o
  admin num navegador novo, ele expira sozinho em 15 min.
- **IP do cliente**: os limites usam o IP de `X-Forwarded-For` lido do FIM da lista, `TRUSTED_PROXY_HOPS` posições (o começo da lista é o cliente quem
  escreve). Isso só vale se o app não for alcançável sem passar pelo proxy: por isso a porta 3000 é publicada só em `127.0.0.1` (`APP_BIND`).
- **Autorização**: todo acesso restrito passa por `getAdmin()`/`requireAdmin()` (nega por padrão). `getAdminData()` exige admin por conta
  própria, mesmo que uma página esqueça de checar.
- **Trocar a senha**: no painel, em **Segurança da conta** (pede a senha atual, aplica a mesma política da criação e desconecta os outros aparelhos), ou
  edite `ADMIN_PASSWORD` no `.env` e rode `docker compose up -d` (ou `npm run admin:create`). **Sair de todos os aparelhos**, no mesmo lugar, encerra todas
  as sessões e esquece os dispositivos confiáveis. Não há recuperação de senha por e-mail.
- **Conferir o cadastro do prestador**: o WhatsApp informado não é verificado por código. Antes de aprovar, use o botão de WhatsApp do cartão do prestador
  (na aba Pendentes) para confirmar com a pessoa que o número é dela.

## Política de segurança do navegador (CSP)

O `src/proxy.ts` gera um **nonce novo por requisição** e envia `Content-Security-Policy` (montada em `src/server/csp.ts`): só roda o script que o Next marcou
com o nonce (e os que ele carregar), então um script injetado por XSS é bloqueado. Sem plugins (`object-src 'none'`), sem ser embutido em iframe
(`frame-ancestors 'none'`), `<base>` e formulários só do próprio site, e nenhuma origem externa liberada. Ficou `style-src 'unsafe-inline'` porque o app usa
`style={{…}}` e um nonce não cobre atributo `style`. Por usar nonce, **toda página precisa ser dinâmica** (renderizada por requisição): não use `generateStaticParams`
nem `export const dynamic = 'force-static'` em páginas HTML. O servidor também envia HSTS, `X-Frame-Options`, `nosniff` e `Referrer-Policy`.

## Containers

- `app` e `migrate` rodam **sem root** e sem capacidades do kernel (`cap_drop: [ALL]`, `no-new-privileges`); o `app` tem o sistema de arquivos **somente leitura**
  (as fotos vão para o volume `uploads`, o resto para `tmpfs`) e tetos de memória (`APP_MEM_LIMIT`) e de processos. O `migrate` usa o estágio `tools` do `Dockerfile`.
- As imagens usam tags (`node:24-alpine`, `postgres:17-alpine`, `caddy:2-alpine`) e **não** digests fixos: sem uma automação (Renovate/Dependabot) para atualizá-los,
  um digest fixo congelaria correções de segurança. Reconstrua periodicamente (`docker compose build --pull`).
- O `ADMIN_PASSWORD` fica em texto no `.env` (permissão `600`, fora do git e da imagem): é só a senha inicial; depois de entrar, troque-a pelo painel e apague a linha.

## Banco de dados: usuário restrito do app

O `POSTGRES_USER` que o compose cria é **superusuário**; ele fica só com o serviço `migrate`. O `app` conecta como `APP_DB_USER`
(`chamaai_app`), criado por `npm run db:app-role` (roda depois das migrações; é idempotente e usa `format(%I/%L)` do Postgres para citar nome e senha):
só `SELECT/INSERT/UPDATE/DELETE` nas tabelas do app, sem criar/alterar/apagar tabelas, sem `TRUNCATE`, sem `COPY ... PROGRAM` e sem ver `schema_migrations`.
Tabelas de migrações futuras já nascem acessíveis (`ALTER DEFAULT PRIVILEGES`). Assim, uma injeção de SQL num dia ruim não vira controle do banco.
Em `npm run dev` fora do Docker, `DATABASE_URL` pode continuar apontando para o superusuário.

**RLS (Supabase).** O Supabase publica o schema `public` numa API REST aberta a quem tem a chave `anon` e dá a esses papéis acesso total às tabelas novas, o que
exporia `admins` (hashes de senha) e `admin_sessions`. A migração `0005` liga **RLS em todas as tabelas** (sem política = negado) e, quando os papéis `anon`/`authenticated`
existem, **tira as permissões deles**: duas trilhas independentes, e cada uma sozinha já bloqueia (testado). O dono das tabelas, que roda as migrações, dispensa RLS; o usuário do app
ganha uma política `app_access` por tabela em `npm run db:app-role` (por isso rodá-lo de novo depois de migrações novas). Num Postgres comum a migração é inofensiva.

## Avaliações: anti-abuso

**Moderação prévia:** toda avaliação nova entra como `pending` (migração `0007`) e **não aparece para ninguém** (nem no perfil, nem na nota, nem na contagem) até o admin
aprovar na aba **Avaliações** do painel. Rejeitar apaga a avaliação. As que já existiam antes da migração foram marcadas como aprovadas. A consulta pública
(`getReviews` e a nota do prestador em `PROVIDER_SELECT`) filtra `status = 'approved'`, e `src/server/review-moderation.test.ts` trava isso. O padrão da coluna é `pending`:
um `insert` que esqueça o status cai na moderação, não no ar (por isso o `seed` grava `approved` de propósito).

"Uma por aparelho" depende de um cookie que o usuário apaga quando quer, então há travas que não dependem dele: no máximo 2 avaliações por IP para o
mesmo prestador a cada 24 h, 10 por IP por hora no total e um teto de **5 avaliações novas por prestador por hora** (no banco, contando as pendentes). Com a moderação,
uma campanha de avaliações falsas já não chega a mudar a nota, mas ainda pode encher a fila do admin.

## Limites de tamanho das entradas

Nada que o usuário envia é aceito sem teto, em camadas (cada uma vale sozinha, porque quem chama a rota ou a Server Action direto não passa pelo navegador):

| Camada | O que limita |
| ------ | ------------ |
| Navegador (`maxLength`, `src/lib/image.ts`) | Campos de texto no tamanho do schema; foto crua de até **30 MB** e **100 MP** (acima disso a aba travaria só para decodificar), reduzida para 1280 px antes de enviar |
| Proxy HTTPS (`deploy/Caddyfile`) | `/api/cadastro`: corpo de até **5 MB**. Todo o resto do site: **256 KB**. O que passar leva `413` sem chegar ao Node. (Na Vercel quem faz esse papel é a plataforma: 4,5 MB por requisição.) |
| Cadastro (`POST /api/cadastro`, `src/server/request.ts`) | Corpo de até **~4,3 MB** (`MAX_REGISTER_BODY_BYTES`, abaixo dos 4,5 MB da Vercel). O `Content-Length` é conferido antes de ler, e a leitura também **conta os bytes reais** (o cabeçalho pode faltar ou mentir) e cancela a conexão ao passar do teto: nunca guarda mais que isso em memória |
| Server Actions (`bodySizeLimit`, `next.config.ts`) | **100 KB** em *toda* action (login, avaliação, orçamento; o Next só permite um limite para todas). O upload de fotos **não** é uma Server Action justamente para isso: se fosse, o teto de todas teria de ser de ~9 MB |
| Servidor (`src/lib/schemas.ts`, `src/server/uploads.ts`) | Cada campo de texto tem teto (nome 80, cidade/bairro 60, descrição/detalhes 1000, comentário 500, e-mail 254, senha 72 bytes…) conferido antes de qualquer outro processamento; **4 fotos** de até **1 MB**, conferidas todas *antes* de decodificar a primeira; ~16 MP por foto |
| Banco (`CHECK` em `db/migrations`) | Os mesmos tetos dos textos gravados (nome, cidade, descrição, avaliação, orçamento), caso algo escape da aplicação |

Como o cadastro é uma rota comum, ele **não ganha de graça** a proteção contra CSRF que o Next dá às Server Actions: `POST /api/cadastro` confere sozinho
que o `Origin` é o próprio site (`isSameOrigin`, mesma regra do Next: `X-Forwarded-Host` ou `Host`) e responde `403` caso contrário. Também aplica o limite
de 5 cadastros por hora por IP **antes** de ler o corpo, e usa o status HTTP para dizer o tipo de falha (`403`, `413`, `415`, `422`, `429`).

Se você mudar `MAX_PHOTOS`/`MAX_PHOTO_BYTES` (`src/lib/constants.ts`), os `max_size` do Caddy precisam acompanhar (o do cadastro sempre maior que
`MAX_REGISTER_BODY_BYTES` e abaixo de 4,5 MB, o dos demais caminhos maior que o `bodySizeLimit`): `src/lib/limits.test.ts` falha quando eles ficam incoerentes.

## O que mudou em relação ao protótipo

O Supabase fazia três trabalhos que agora são do código:

- **Auth do admin** → tabelas `admins` / `admin_sessions`. Veja a seção abaixo.
- **RLS** → regras em `src/actions/*` e `src/server/*`: o público só enxerga prestadores `approved`; só admin altera/exclui;
  avaliação e orçamento só para prestador aprovado; toda Server Action (e o `POST /api/cadastro`) valida a entrada com Zod, e as de admin checam a sessão.
- **Storage** → fotos em `UPLOAD_DIR` (Docker/dev) ou num bucket privado do Supabase Storage (produção; veja `src/server/storage.ts`), servidas por `/uploads/[...path]`. O servidor confere o formato pelos *bytes* (JPEG/PNG/WebP), limita a 1 MB por
  foto/4 fotos e bloqueia path traversal, e **reencoda cada foto com o `sharp`**: o que é gravado é sempre uma imagem íntegra, sem EXIF/GPS e sem bytes escondidos
  depois dela, com no máximo ~16 megapixels (contra "bomba de descompressão"). Só as fotos de prestadores **aprovados** são públicas (as de cadastros pendentes,
  recusados ou pausados só abrem para o admin) e o cache é de 1 h, para uma foto removida não ficar um ano em cache.
  O bucket nunca é público: ninguém chega à foto sem passar por essa checagem.

Outras mudanças:

- O **modo demonstração** (dados em `localStorage`, senha `admin123`) foi removido; `npm run db:seed` o substitui.
- "Uma avaliação por aparelho" usa um cookie `httpOnly` (antes, `localStorage`). Continua sendo uma barreira leve, não anti-fraude.
- Links antigos `#prestador/<id>` viraram `/prestador/<id>`.

## Formatação e lint (Prettier + ESLint)

O estilo é **aspas simples** e **sem ponto-e-vírgula**, definido em `.prettierrc.json` (única fonte da verdade, lida também pelo editor):

```json
{ "semi": false, "singleQuote": true, "printWidth": 120 }
```

```bash
npm run format        # formata tudo com o Prettier (ts, tsx, js, mjs, mts, css)
npm run format:check  # só confere (bom para CI); não altera nada
npm run lint          # ESLint — a regra `prettier/prettier` acusa qualquer desvio de formatação
npm run lint:fix      # ESLint com correção automática (também formata)
```

- O ESLint usa `eslint-plugin-prettier` (em `eslint.config.mjs`, sempre por último): `eslint-config-prettier` desliga as regras de estilo que
  brigariam com o Prettier, e `prettier/prettier` aplica o `.prettierrc.json`. Por isso não há regras `quotes`/`semi` nativas do ESLint (obsoletas).
- **Atributos JSX** (`className="…"`) continuam com aspas duplas: é a convenção do JSX. Para trocar, adicione `"jsxSingleQuote": true`.
- O Prettier mantém aspas duplas em strings que contêm aspas simples (ex.: SQL com `'approved'`) para não encher o código de `\'`.
- Sem ponto-e-vírgula, o Prettier insere um `;` defensivo só quando a linha começa com `(`, `[` ou `` ` `` (ver ASI). É esperado.
- Não são formatados: `.md`, `.json`, `.html`, `.yml`, `.sql` e o que está no `.gitignore` (ver `.prettierignore`).
- `printWidth: 120` foi escolhido medindo o código existente: com o padrão (80) o Prettier reescreveria ~4.200 linhas só de reflow; com 120, ~2.800.

## Estrutura

```
db/migrations/        SQL versionado (tabela schema_migrations controla o que já rodou)
scripts/              migrate, db-app-role, seed, create-admin (rodam com tsx; também dentro do Docker); migration-url.ts aplica MIGRATE_DATABASE_URL
vercel.json           região e `npm ci` do deploy na Vercel
src/app/              rotas (page/layout), @modal (modal interceptado), /uploads, /api/health, /api/cadastro
src/actions/          Server Actions (mutations): engagement, admin (o cadastro é a rota /api/cadastro)
src/server/           db (+ db-config: SSL/pool), auth, queries, mutations, uploads (+ storage: disco ou Supabase), rate-limit, lockout, request (só no servidor)
src/lib/              constantes, formatação, schemas Zod, URL da busca (compartilhado cliente/servidor)
src/components/       ui/, layout/, search/, profile/, register/, admin/
```

## Limitações conhecidas / próximos passos

- **Sem paginação**: a busca lista todos os aprovados (igual ao protótipo). Com centenas de prestadores, pagine em `searchProviders`.
- **Limites de tentativas no Postgres**: cada checagem é uma consulta ao banco (janela fixa por chave). Só a **busca** usa um limitador em memória, por instância, porque acontece a cada tecla; ela é um freio de custo, não de abuso (para freio de verdade, use as regras de rate limit do Firewall da Vercel).
- **A moderação de avaliações é manual**: o admin precisa abrir a aba Avaliações para aprovar (o painel avisa quantas esperam). Não há e-mail nem notificação de avaliação nova.
- **Fotos**: com `STORAGE_DRIVER=local` ficam em disco (uma máquina só). Em escala, use o driver `supabase`, ou um bucket público + CDN para as fotos de aprovados (hoje elas passam pelo app para respeitar a aprovação).
- Sem recuperação de senha do admin por e-mail (use `npm run admin:create` com o servidor em mãos).
- O WhatsApp do prestador e o telefone do cliente no orçamento não são verificados por código (SMS/WhatsApp exigiria um serviço externo).
- O EXIF das fotos é removido no servidor depois de aplicar a orientação; fotos enviadas direto à action (sem passar pelo navegador) perdem só a metadata, não a rotação.
- Os arquivos `chama-ai.html` e `supabase-setup.sql` do protótipo original ficam em `legacy/` (só referência: não são servidos nem entram na imagem;
  o `chama-ai.html` tem uma senha de demonstração só do protótipo — veja `legacy/LEIA-ME.md`).
