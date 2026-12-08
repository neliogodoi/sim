import { chmod, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const keyPath = process.argv[2];
if (!keyPath) {
	throw new Error('Uso: npm run billing:prepare-firebase-secret -- /caminho/para/serviceAccountKey.json');
}

const repoRoot = process.cwd();
const workerDirectory = resolve(repoRoot, 'workers/asaas');
const inputPath = resolve(keyPath);
const outputPath = resolve(workerDirectory, '.cloudflare-secrets');
const account = JSON.parse(await readFile(inputPath, 'utf8'));

if (account.type !== 'service_account' || !account.project_id || !account.client_email || !account.private_key) {
	throw new Error('O JSON não parece ser uma chave válida de conta de serviço Firebase/Google.');
}

let lines;
try {
	lines = (await readFile(outputPath, 'utf8')).split(/\r?\n/);
} catch {
	lines = (await readFile(resolve(workerDirectory, '.cloudflare-secrets.example'), 'utf8')).split(/\r?\n/);
}

const keyName = 'FIREBASE_SERVICE_ACCOUNT_JSON_B64';
const encodedAccount = Buffer.from(JSON.stringify(account)).toString('base64');
const existingIndex = lines.findIndex((line) => line.startsWith(`${keyName}=`));
if (existingIndex === -1) lines.unshift(`${keyName}=${encodedAccount}`);
else lines[existingIndex] = `${keyName}=${encodedAccount}`;

await writeFile(outputPath, `${lines.filter((line, index) => line || index < lines.length - 1).join('\n')}\n`, { mode: 0o600 });
await chmod(outputPath, 0o600);
process.stdout.write('Arquivo workers/asaas/.cloudflare-secrets atualizado; o conteúdo da chave não foi exibido.\n');
