# Bruma

Ferramenta pessoal do Gui (Studio GH) para ver e avaliar os arquivos do
Google Drive numa galeria achatada: todas as imagens das pastas e
subpastas numa visão única, com estrelas, favoritas, aprovar e rejeitar,
triagem rápida, duplicatas e Saúde do Drive.

Não é produto e não está à venda. O link é público, mas o acesso é só
com login Google, e o catálogo fica atrás das policies de RLS do
Supabase. Nenhum dado do Drive está embutido nesta página.

## Como funciona

- `index.html` único no GitHub Pages, identidade azul e branco de nuvem,
  vidro fosco, Fraunces e DM Sans.
- Login Google via Supabase Auth, escopo `drive.readonly`. Esta versão
  não move nem apaga nada no Drive.
- A sincronização varre a pasta `01_Studio GH` e as subpastas e salva
  metadados na tabela `assets`. As avaliações vivem em `annotations`.
- O app do Google está em modo Testing: só contas cadastradas como
  testadoras entram.
- A autorização do Google dura cerca de 1 hora. Se a sincronização parar,
  saia, entre de novo e rode outra vez.

## Passo único no Supabase

Antes da primeira sincronização completa, rode uma vez o arquivo
`supabase/bruma-web.sql` no SQL Editor do Supabase. Ele só adiciona
colunas de caminho, tamanho e impressão de conteúdo, mais os campos de
avaliação. Sem ele a galeria abre, mas duplicatas e Saúde do Drive ficam
incompletas e as avaliações ficam guardadas só no navegador, com aviso
na tela.

## Fase 2, ainda não aqui

- Mandar pra lixeira e agrupar com atalhos no Drive. Exige ampliar o
  escopo OAuth de leitura para escrita, decisão separada. Por enquanto
  isso continua na versão do Muse.
- Semelhança visual.
- Renovação automática do token do Google via Edge Function.
