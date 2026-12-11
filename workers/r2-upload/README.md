# Worker de upload R2

Worker `sim` em `https://sim.nelioapp.workers.dev`, responsável por receber uploads binários e gravar no bucket R2 `sim`.

## Proteções do upload

- Aceita apenas `POST` das origens listadas no código e valida `x-upload-token`.
- Lê o corpo binário da requisição e rejeita arquivo vazio ou tamanho acima de 5 MiB. Se `Content-Length` divergir dos bytes recebidos, registra o dado para diagnóstico, mas usa o tamanho real do corpo.
- Compara os bytes recebidos com `R2Object.size` após a gravação. Em divergência, tenta apagar o objeto incompleto e retorna erro HTTP em vez de uma URL de sucesso.
- As variáveis `PUBLIC_BASE_URL` e o secret `UPLOAD_TOKEN` já configurados no painel são preservados por `keep_vars`; o secret não é consultado nem salvo neste repositório.

## Publicar

Wrangler autenticado no Cloudflare:

```bash
npx wrangler deploy --config workers/r2-upload/wrangler.jsonc
```

O arquivo declara o Worker e o binding R2 existentes. Mantenha `PUBLIC_BASE_URL` e `UPLOAD_TOKEN` configurados em **Workers & Pages → sim → Settings → Variables and Secrets**.
