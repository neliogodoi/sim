# Acesso, limitações e migração

[Índice geral](../../README.md)

Este guia descreve as regras e o cliente no repositório. Não comprova que as regras tenham sido publicadas nem que o backend externo esteja atualizado.

## Regras implementadas

`isOwner` exige o documento `owners/{uid}` e `ownerUid` correspondente no casamento. O cliente só cria casamento com seu próprio UID como proprietário; criação, vínculo e índice do usuário são gravados em lote. O cliente não pode transferir ou alterar o proprietário. `default` é somente leitura em todas as coleções.

| Recurso | Leitura | Escrita |
| --- | --- | --- |
| Casamento | `default`, publicado ou proprietário | Criação autenticada com `ownerUid` próprio; atualização pelo dono sem billing/ownerUid |
| Proprietários | Próprio UID | Criação vinculada ao `ownerUid`; atualização e exclusão negadas ao cliente |
| Cobrança | Proprietário | Escrita negada ao cliente em `billing/current` |
| Convidados | Documento individual: quem lê casamento; lista: proprietário ou demo | RSVP público com campos e contagens validados; administração pelo proprietário |
| Agenda, presentes, músicas, padrinhos e pessoas | Conforme status público e regras por coleção | Proprietário; respostas públicas de convite limitadas a status/data |
| Recados | Proprietário, demo ou recado visível em casamento publicado | Criação pública com limites de conteúdo; moderação pelo proprietário |
| Índice `userWeddings` | Próprio usuário | Índice próprio ou do proprietário; não concede acesso por si só |

## Limites e migração

- O backend de cobrança Cloudflare está em [workers/asaas](../../workers/asaas/README.md). Ele valida o Firebase ID token e propriedade, define preço no servidor, consulta Asaas e atualiza `billing/current` via conta de serviço; o webhook valida `asaas-access-token` e deduplica eventos em D1. Ainda precisa ser configurado e implantado com secrets e D1 de cada ambiente. O cliente Firestore não pode escrever em `billing/current`.
- Antes de publicar regras novas, faça backup e rode `FIREBASE_PROJECT_ID=<projeto> npm run migrate:security:dry-run`. O script define `ownerUid` quando existe exatamente um proprietário e move o `billing` antigo para `billing/current`. Registros sem dono único aparecem para tratamento manual. Revise toda a saída antes de aplicar com `FIREBASE_PROJECT_ID=<projeto> npm run migrate:security`.
- Links individuais de RSVP continuam sendo um fator de posse: quem souber o ID pode responder, limitado aos campos e quantidades aceitos. Regras não implementam moderação, CAPTCHA nem rate limit de recados.
- O endpoint Asaas deve autenticar `Authorization: Bearer` e o webhook deve validar `asaas-access-token` e deduplicar eventos. Redirecionamento do checkout não confirma pagamento.
- O token R2 continua visível no bundle frontend e deve ser tratado como público; controles contra abuso pertencem ao endpoint de upload.
- O convite de padrinhos usa `bypassSecurityTrustHtml` com SVG de template local. Não aceite SVG/HTML arbitrário sem revisar sanitização.

## Validação

`npm test` executa testes das regras no Firebase Emulator Suite para anônimo, proprietário, usuário sem vínculo, dados públicos, RSVP, recados e demo. Isso não valida o serviço Asaas nem prova que regras remotas foram publicadas.

Outras limitações existentes: leituras do serviço convertem erros em `[]`/`undefined`; não há paginação nem exclusão em cascata; páginas públicas de agenda, padrinhos e músicas não têm rotas ativas; o relatório pode contar pessoas repetidas e inclui recusados no total.
