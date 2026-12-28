# Bruma

Ferramenta pessoal do Gui (Studio GH): todas as imagens de uma pasta do
Google Drive e das subpastas numa galeria achatada única, com estrelas,
favoritos, aprovação, triagem rápida, duplicatas exatas e Saúde do Drive.
Os arquivos nunca mudam de lugar. O Drive é somente leitura nesta versão:
mandar pra lixeira continua na versão do Muse. Os grupos são virtuais,
guardados no D1: pilha de versões da mesma obra, sem tocar no Drive.
Links de aprovação abrem sem login pra pessoa aprovar, rejeitar e
comentar os itens compartilhados. Álbuns virtuais são muitos para
muitos, um arquivo pode estar em vários, e tags manuais convivem com
tags automáticas derivadas de caminho, coleção, ano e tipo, marcadas
como automáticas. O Bruma ainda não reconhece conteúdo visual: a
estrutura aceita importar tags de uma classificação visual depois. Duplicatas são decididas vendo:
escolhe a cópia que fica, as outras entram numa fila de limpeza
exportável, aprovada com o Jake e executada na lixeira do Drive com
conferência visual em lote. O site nunca apaga do Drive.

## Arquitetura

- Frontend: GitHub Pages em https://studio-gh.github.io/bruma/
  (`index.html`, arquivo único, sem dados do Drive embutidos)
- API: Cloudflare Worker `bruma-api` em
  https://bruma-api.studio-gh.workers.dev (`worker/index.js`)
- Banco: Cloudflare D1 `bruma-db` (binding `DB`)
- Login e Drive: Google OAuth 2.0 direto no Worker, escopo
  `openid email profile drive.readonly`, `access_type=offline`.
  Tokens do Google ficam criptografados no D1 (AES-GCM) e o Worker renova
  o acesso sozinho com o refresh token. Sessão própria com token Bearer.
- Custo: planos gratuitos do GitHub Pages e do Cloudflare. Sem pausa por
  inatividade.

## Rotas do Worker

- `GET /health` (público, confere o D1)
- `GET /auth/google`, `GET /auth/google/callback`
- `POST /auth/exchange`, `GET /auth/me`, `POST /auth/logout`
- `GET /api/galleries`, `GET /api/galleries/:id/assets`,
  `DELETE /api/galleries/:id`
- `GET /api/assets?limit=&offset=` (catálogo do usuário com as avaliações)
- `GET /api/annotations`, `PUT /api/annotations/:assetId`
  (`rating` 0 a 5, `favorite`, `status` none/approved/rejected)
- `GET /api/groups`, `POST /api/groups` (`{name, description, asset_ids}`),
  `PUT /api/groups/:id` (nome, descrição, capa), `DELETE /api/groups/:id`
  (desfaz o grupo, não apaga arquivos), `POST /api/groups/:id/items`,
  `DELETE /api/groups/:id/items/:assetId`, `PUT /api/groups/:id/order`.
  Um arquivo pertence a no máximo um grupo.
- `POST /api/shares` (dono): cria link a partir de seleção
  (`{source_type: "selection", asset_ids}`), grupo
  (`{source_type: "group", group_id}`) ou coleção
  (`{source_type: "collection", collection: "Área / Coleção"}`), com
  `title` e `expires_in_days` opcionais. O link é um snapshot: os itens
  ficam congelados no momento da criação e mudanças posteriores na
  coleção ou no grupo não entram nele. Só o hash do token fica no banco,
  o endereço completo aparece uma única vez, na criação.
  `GET /api/shares` lista com contagens, `GET /api/shares/:id/feedback`
  mostra o retorno por item e por pessoa, `DELETE /api/shares/:id`
  revoga. Sem teto de links.
- `GET /api/public/shares/:token` e
  `POST /api/public/shares/:token/feedback` (público, sem login): só os
  itens daquele link, sem caminho do Drive. Quem tem o link vê as
  miniaturas daqueles itens. Link revogado ou expirado responde erro
  claro. Aprovar, rejeitar e comentar por item, com nome opcional.
- `GET /api/albums`, `POST /api/albums` (`{name, description, asset_ids}`),
  `PUT /api/albums/:id` (nome, descrição, capa), `DELETE /api/albums/:id`
  (exclui só o álbum), `POST /api/albums/:id/items`,
  `DELETE /api/albums/:id/items/:assetId`. Um arquivo pode estar em
  vários álbuns.
- `GET /api/tags` (resumo com contagem e atribuições),
  `POST /api/tags` (`{asset_ids, tags}`, manual),
  `POST /api/tags/remove`, `POST /api/tags/import` (mesmo corpo, grava
  `source: imported`, pronto pra classificação visual futura).
- `GET /api/duplicates/decisions`, `PUT /api/duplicates/decisions/:md5`
  (`{keep_asset_id, status}` decided ou skipped), `DELETE` desfaz.
  Decisão por grupo de md5 idêntico, validada contra o workspace.
- `POST /api/sync` (`{folder_id}` na primeira chamada, depois
  `{folder_id, queue}` até `done: true`). Varre em lotes de pastas pra
  respeitar o limite de subrequests do Worker, salva todos os arquivos
  (não só imagens) com caminho, tamanho, md5 e data de modificação.

## Banco

Tabelas existentes: `users`, `workspaces`, `oauth_states`, `auth_codes`,
`sessions`, `cloud_connections`, `galleries`, `assets`.

A migração `migrations/0002_annotations_assets.sql` é idempotente e
aditiva: cria `annotations` (avaliação por usuário e arquivo) e os índices,
e o Worker adiciona as colunas `path`, `size_bytes`, `md5_checksum` e
`modified_at` em `assets` na primeira requisição, conferindo antes via
PRAGMA. Nada é apagado. Rodar o SQL na mão no D1 também funciona.

A migração `migrations/0003_groups.sql` cria `groups` e `group_items`
(ordem dos itens, capa, nome e descrição), também idempotente e aplicada
pelo Worker na primeira requisição. Health responde `version: "d1-v3"`.

A migração `migrations/0004_shares.sql` cria `shares`, `share_items` e
`share_feedback`, idempotente e aplicada pelo Worker na primeira
requisição. Health responde `version: "d1-v4"`.

## Variáveis do Worker

Texto (já no `wrangler.jsonc`):

- `APP_ORIGIN=https://studio-gh.github.io`
- `APP_URL=https://studio-gh.github.io/bruma/`
- `WORKER_URL=https://bruma-api.studio-gh.workers.dev`

Secrets (só no painel do Cloudflare, nunca no repositório):

- `GOOGLE_CLIENT_ID` (termina em `.apps.googleusercontent.com`)
- `GOOGLE_CLIENT_SECRET`
- `TOKEN_ENCRYPTION_KEY`

## Google OAuth

- Origem JavaScript autorizada: `https://studio-gh.github.io`
- URI de redirecionamento autorizada:
  `https://bruma-api.studio-gh.workers.dev/auth/google/callback`
- API do Google Drive ativada no projeto.
- App em modo de teste: só contas cadastradas como testadoras entram.

## Publicação

1. Merge desta PR publica o frontend no GitHub Pages.
2. O Worker é publicado à parte: `wrangler deploy` com login na conta, ou
   colando `worker/index.js` no editor do painel do Cloudflare.
   Publicar o Worker novo não apaga variáveis, secrets nem o D1.
3. Conferir `GET /health` respondendo `version: "d1-v4"`.
4. Abrir o site, entrar com o Google e sincronizar a pasta
   `01_Studio GH` (`1TUPpPJkNPq4yA69L4vRMuXu5P5slNYkk`).

## Testes

`npm test` roda os testes de contrato entre frontend e Worker.

A migração `migrations/0005_duplicate_decisions.sql` cria
`duplicate_decisions`, idempotente e aplicada pelo Worker na primeira
requisição. Se a cota diária de escrita do D1 gratuito estiver estourada,
a criação adia sozinha e as decisões ficam no navegador até sincronizar.
Health responde `version: "d1-v5"`.

A migração `migrations/0006_albums_tags.sql` cria `albums`,
`album_items` e `asset_tags`, idempotente e aplicada pelo Worker na
primeira requisição. Health responde `version: "d1-v6"`.
