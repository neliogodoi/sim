# Worker de cobrança Cloudflare

[Índice geral](../../README.md)

Este Worker implementa `POST /checkout`, `POST /sync` e `POST /webhook`. Checkout custa R$ 104,99 em pagamento único; o preço é definido no servidor e o acesso liberado não expira. O redirect do navegador não confirma pagamento.

## Fluxo

- O Worker valida o Firebase ID token pelo Firebase Auth, confirma `ownerUid` e `owners/{uid}` no Firestore e só então cria checkout.
- O Asaas recebe Pix e cartão. O Worker registra ID de checkout, casamento e proprietário no D1 e escreve apenas `status`, `provider` e `updatedAt` em `billing/current` via conta de serviço.
- O botão “Já paguei” consulta pagamentos do checkout diretamente no Asaas e só ativa o acesso quando encontrar pagamento confirmado no valor esperado.
- O webhook valida `asaas-access-token`, associa o ID de checkout a um registro criado pelo Worker, trata eventos repetidos por ID e ativa Premium somente em `CHECKOUT_PAID` com status `PAID`.
- D1 mantém a associação de checkouts e IDs de eventos para idempotência. Credenciais de Firebase e Asaas são secrets; nunca as coloque no bundle Angular.

## Diagnóstico remoto de uploads

O endpoint autenticado `POST /upload-diagnostic` recebe relatórios de upload do frontend e grava no D1 `upload_diagnostics`. Registra referência, etapa, tipo/tamanho do arquivo, status HTTP e características técnicas do navegador/rede. Não armazena imagem, nome do arquivo, URL completa, token Firebase ou UID; o UID é usado apenas como hash para limitar o envio a 100 relatórios por hora. Relatórios com mais de 30 dias são removidos quando chega um novo registro.

Quando um upload falha, o campo mostra uma referência e permite copiar o relatório técnico. Para localizar um relatório no D1:

```bash
npx wrangler d1 execute sim-asaas-billing --remote --config workers/asaas/wrangler.jsonc --command "SELECT reference, created_at, report_json FROM upload_diagnostics WHERE reference = 'REFERENCIA'"
```

O frontend envia o relatório usando o Firebase ID token e a URL base do Worker configurada em `ASAAS_API_URL`. O endpoint aceita origens HTTPS e exige autenticação; a lista de origens não substitui a autorização por token.

## Desenvolvimento local

1. O Worker local valida tokens no Firebase configurado; a aplicação local usa os emuladores. Evite usar o Worker local para checkout se não quiser gravar estado de cobrança no Firestore real.
2. Crie uma chave de API Asaas Sandbox e um token de webhook seguro. Para Sandbox, use `ASAAS_API_BASE_URL=https://api-sandbox.asaas.com/v3`; o Worker deriva o host da página de checkout.
3. Copie `.dev.vars.example` para `.dev.vars` e preencha os valores de teste. O `.dev.vars` é ignorado pelo Git.
4. Rode `npm run billing:typecheck`, `npm run billing:d1:migrate:local` e `npm run billing:dev`.
5. Configure `ASAAS_API_URL=http://localhost:8787` ao gerar o ambiente frontend e use o Firebase de teste.

O webhook local precisa receber uma URL pública de teste, por exemplo via Cloudflare Tunnel. Use somente a Sandbox do Asaas durante validação.

## Publicar no Cloudflare para Sandbox

O D1 remoto `sim-asaas-billing` já está criado e migrado. A configuração usa o projeto Firebase existente `draw-holy`; não é necessário criar outro projeto. Como esse é o projeto de produção, até um checkout Sandbox cria/atualiza `billing/current` no Firestore real. Para enviar credenciais sem colocá-las no chat:

1. Em `vars` do `wrangler.jsonc`, configure `FIREBASE_API_KEY` com a chave Web já usada pela aplicação e `APP_ORIGIN` com a origem HTTPS exata do app. `ASAAS_API_BASE_URL` aponta para Sandbox.
2. A chave JSON de conta de serviço do `draw-holy` já foi convertida localmente para `.cloudflare-secrets`. Ela contém `project_id`, `client_email` e `private_key`; mantenha o arquivo protegido e não o envie pelo chat nem faça commit.
3. Abra `.cloudflare-secrets` localmente e preencha `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN`. O arquivo é ignorado pelo Git. Não envie a chave privada no chat.
4. O primeiro deploy usa `npm run billing:bootstrap` para criar o Worker; depois carregue os secrets com `npx wrangler secret bulk workers/asaas/.cloudflare-secrets --config workers/asaas/wrangler.jsonc` e publique a configuração com `npm run billing:deploy`.
5. O Worker está publicado em `https://sim-asaas-billing.nelioapp.workers.dev`; o webhook Sandbox configurado é `https://sim-asaas-billing.nelioapp.workers.dev/webhook`, com o token local e os eventos `CHECKOUT_PAID`, `CHECKOUT_CANCELED` e `CHECKOUT_EXPIRED`.

## Preparar produção

1. Crie um D1 próprio para produção, configure seu ID em `wrangler.jsonc` e aplique `npm run billing:d1:migrate:remote`.
2. Configure os secrets listados em `wrangler.jsonc` com `npx wrangler secret put NOME`, usando o projeto Firebase e credenciais de produção. A chave privada de serviço deve ser de uma conta com permissões mínimas necessárias.
3. Defina `ASAAS_API_BASE_URL=https://api.asaas.com/v3` e `APP_ORIGIN` para a origem exata do app. Faça `npm run billing:deploy`.
4. Configure o webhook Asaas para `https://<worker>/webhook`, com o mesmo `ASAAS_WEBHOOK_TOKEN` e eventos `CHECKOUT_PAID`, `CHECKOUT_CANCELED` e `CHECKOUT_EXPIRED`.
5. Configure `ASAAS_API_URL` do frontend com a URL do Worker e gere um novo build.

Não execute a migração de billing nem publique regras Firestore como parte do deploy deste Worker. Esses passos operacionais estão no [guia de segurança](../../docs/seguranca/README.md).

## Limites conhecidos

- `sync` reconcilia o pagamento consultando a API Asaas; o webhook continua sendo a fonte principal de atualização automática.
- D1 mantém IDs de webhook sem expiração para preservar a deduplicação.
- A configuração ativa usa a Sandbox do Asaas e o projeto Firebase de produção `draw-holy`; testes de checkout escrevem o estado de billing nesse Firestore.
