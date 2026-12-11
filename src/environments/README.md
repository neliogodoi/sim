# Ambiente e integrações

[Índice geral](../../README.md)

## Configuração

`environment.ts` define desenvolvimento e `environment.production.ts` define produção. O build de produção substitui o primeiro pelo segundo. `npm start` usa Auth/Firestore Emulator no projeto isolado `demo-sim`; produção não conecta ao emulador. O app mantém a configuração cliente Firebase necessária para produção.

Os providers registrados são Authentication e Firestore. Não há provider de Firebase Storage na configuração atual: imagens são enviadas pelo serviço de R2.

| Variável | Destino gerado | Uso |
| --- | --- | --- |
| `R2_UPLOAD_URL` | `r2Upload.url` | URL completa do endpoint de upload |
| `R2_UPLOAD_TOKEN` | `r2Upload.token` | Header `x-upload-token` |
| `ASAAS_API_URL` | `asaas.apiUrl` | URL base do backend Asaas autenticado |

O `.env.example` lista as variáveis de R2 e `ASAAS_API_URL`, que aponta para o Worker Cloudflare publicado. A configuração do build de produção da Vercel também injeta essa URL. Não coloque a chave privada do Asaas aqui. O token de upload também será incluído no JavaScript distribuído e não pode ser tratado como segredo inacessível ao público.

O [gerador](../../scripts/README.md) dá precedência às variáveis do processo sobre `.env`. Mudanças exigem nova geração/rebuild, inclusive em deploy: não são configurações lidas em runtime do servidor.

## Firebase

Login/cadastro dependem dos provedores de autenticação e domínios autorizados no projeto Firebase. Google tenta popup e usa redirect em erros específicos de bloqueio/ambiente incompatível; fechamento do popup não conclui login.

Os documentos e regras estão descritos no [núcleo](../app/core/README.md) e no [guia de acesso](../../docs/seguranca/README.md). Configurar o frontend não publica regras nem cria um casamento `default`. Não existe seed automatizado neste repositório.

## Contrato R2 esperado pelo cliente

`R2UploadService.uploadImage(file)` exige URL/token não vazios, MIME começando por `image/`, arquivo não vazio e tamanho de até 5 MiB. Após a resposta, o navegador também confirma que a URL retornada carrega uma imagem válida; respostas com objeto vazio/inválido falham com mensagem para tentar novamente. O timeout do POST é de 30 segundos e a verificação da imagem tem limite de 15 segundos.

```http
POST <R2_UPLOAD_URL>
content-type: <MIME do arquivo>
x-upload-token: <token configurado>

<ArrayBuffer com os bytes do arquivo; não é multipart/form-data>
```

Resposta de sucesso: JSON `{ "key": "covers/...", "url": "https://...", "sizeBytes": 123 }` ou, para compatibilidade, texto começando por `http`. A requisição deve retornar status HTTP de sucesso e uma URL. O Worker compara os bytes recebidos aos gravados no R2 e rejeita corpo vazio ou divergente; erros JSON podem informar `expectedBytes`, `receivedBytes` e `storedBytes`.

O código do Worker, bucket, autorização e CORS estão em [workers/r2-upload](../../workers/r2-upload/README.md). Para chamadas entre origens, o servidor aceita apenas as origens configuradas. A validação de tamanho/tipo no navegador não substitui validação no servidor.

Falhas de upload geram um diagnóstico remoto autenticado no Worker Cloudflare, armazenado no D1 por até 30 dias. O relatório registra somente metadados técnicos; a interface exibe uma referência e permite copiar o diagnóstico, sem incluir imagem, nome do arquivo ou token.

## Backend de cobrança Cloudflare

O frontend usa `ASAAS_API_URL` como URL base do Worker Cloudflare. Implementação, configuração e fluxo de deploy estão em [workers/asaas](../../workers/asaas/README.md). O Worker valida o Firebase ID token em `Authorization: Bearer`, confere a propriedade do casamento, define o preço e fala com a API Asaas sem expor a chave no navegador.

```http
POST <ASAAS_API_URL>/checkout
Content-Type: application/json
```

```json
{
  "weddingId": "slug-ou-id",
  "coupleNames": "Nomes do casal",
  "successUrl": "<origem>/admin/pagamento?status=success",
  "cancelUrl": "<origem>/admin/pagamento?status=cancel"
}
```

Resposta: `{ checkoutUrl: string }`. O backend grava dados privados em `weddings/{id}/billing/current`; o cliente não recebe nem persiste IDs de cobrança.

```http
POST <ASAAS_API_URL>/sync
Content-Type: application/json
```

Corpo: `{ "weddingId": "slug-ou-id" }`. A rota requer token e propriedade. A regra Firestore bloqueia escritas do cliente em `billing/current`. A confirmação deve vir de webhook Asaas autenticado, não do redirect.

O Worker publicado é `https://sim-asaas-billing.nelioapp.workers.dev`; no momento, ele usa o Asaas Sandbox. A configuração só deve ser alterada para cobrança real quando houver uma chave de API Asaas de produção e o Worker for publicado com a URL base de produção.

## Outras dependências externas

Leaflet usa tiles do OpenStreetMap; links de localização abrem Google Maps. O utilitário de imagem adapta URLs do Google Drive. WhatsApp, clipboard, compartilhamento nativo e impressão são acionados pelo navegador. Não há API própria para enviar mensagens ou gerenciar fotos do álbum externo.
