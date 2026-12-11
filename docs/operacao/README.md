# Operação, validação e diagnóstico

[Índice geral](../../README.md)

## Desenvolvimento

1. Instale dependências com `npm ci` a partir do lockfile.
2. Crie `.env` a partir do exemplo se necessário e configure as integrações.
3. `npm start` inicia Auth/Firestore Emulator no projeto isolado `demo-sim`; builds de produção não usam emuladores.
4. Execute `npm start` e abra `http://localhost:4200`.

O Worker Cloudflare de cobrança tem fluxo de desenvolvimento separado: configure `workers/asaas/.dev.vars`, aplique a migração D1 local e execute `npm run billing:dev`. Use projeto Firebase de teste e Asaas Sandbox; detalhes em [workers/asaas](../../workers/asaas/README.md).

O CLI instalado aceita Node `^20.19.0 || ^22.12.0 || >=24.0.0`; o gerenciador declarado é npm 10.9.2. Para configuração detalhada, veja [ambientes](../../src/environments/README.md).

## Build e publicação

`npm run build` gera o ambiente e executa o build de produção. A saída de navegador fica em `dist/sim/browser` no builder atual. O build usa substituição de ambiente, hashing de arquivos, otimização e service worker.

Budgets configurados: bundle inicial avisa em 800 kB e falha em 1 MB; CSS por componente avisa em 11 kB e falha em 12 kB. `qrcode` e `leaflet` estão explicitamente permitidos como dependências CommonJS.

`vercel.json` define o build de produção com `ASAAS_API_URL`, publica `dist/sim/browser` e reescreve rotas para `/index.html`. O deploy do app é feito pela Vercel ao enviar alterações para o Git. `firebase.json` configura Firestore e emuladores; não é o destino de publicação do app.

`firebase.json` aponta para `firestore.rules` e configura Auth/Firestore Emulator. Publicar frontend não publica regras. Antes da primeira publicação das regras novas, faça backup e revise a migração documentada em [segurança](../seguranca/README.md). `firebase deploy --only firestore:rules --project <projeto>` altera autorização remota; confira explicitamente o projeto.

## Validação disponível

`npm test` executa testes de regras pelo Firebase Emulator Suite. Não há lint/E2E configurados. O build não valida regras remotas nem backend Asaas.

Para mudanças no frontend, a compilação é uma verificação básica; não valida regras Firestore, funcionamento das APIs externas ou layout. Para documentação, confira links relativos, nomes, comandos e correspondência com o código.

## Roteiro manual em ambiente de teste

| Área | Verificação |
| --- | --- |
| Navegação | Entrada direta, reload de rota com slug, rotas admin e aliases de demo |
| Autenticação | Cadastro/login por senha, Google, cancelamento e retorno por redirect |
| Contexto | Seleção de dois casamentos sem mistura de dados; retorno após visitar demo |
| Cobrança | Estado inativo, ativo, expirado e erro; usar backend de teste para checkout |
| CRUD | Criar/editar/excluir entidade descartável, sem acessar dados reais |
| RSVP | Convite individual e aberto; três respostas e quantidade com acompanhantes |
| Recados | Envio, leitura pública, ocultação e exclusão |
| Imagens/mapa | Tipo/tamanho inválido, sucesso/erro de upload, coordenadas e links |
| Tema | Receita, fonte, persistência, contraste visual e layout móvel |
| Convites | Dados personalizados, QR code, imagens/fontes carregadas e `?print=1` |
| PWA | Instalação, atualização e shell; confirmar separadamente dependências de rede |
| Acesso | `npm test`: anônimo, proprietário, usuário sem vínculo, público e demo |

## Diagnóstico

| Sintoma | Onde investigar |
| --- | --- |
| Import de `environment.generated` ausente | Executar gerador ou usar scripts npm |
| Upload não configurado | Variáveis R2 no build; endpoint não está neste repo |
| Falha no upload | CORS, token, limite de 5 MiB, MIME, timeout e formato da resposta |
| Diagnóstico de upload | Referência exibida no campo; consultar `upload_diagnostics` no D1 do Worker |
| Checkout não inicia | `ASAAS_API_URL`, Worker ativo, token Firebase e secrets Asaas/Cloudflare |
| Pagamento não libera painel | `billing/current`, D1, webhook `CHECKOUT_PAID` e token configurado no Asaas |
| Lista vazia inesperada | Permissões, weddingId, rede; o serviço converte erros em lista vazia |
| Casamento incorreto no painel | `sim.activeWeddingId` e efeito da visita à demo |
| Google login falha | Provedor/domínio autorizado e suporte a popup/redirect |
| Impressão incompleta | Template SVG, caminhos de fontes, carregamento de imagens e estilos de impressão |
| Versão antiga da interface | Cache do navegador e ciclo de atualização do service worker |

Antes de migrar dados existentes, rode `FIREBASE_PROJECT_ID=<projeto> npm run migrate:security:dry-run`, revise a saída e só aplique com autorização operacional explícita.
