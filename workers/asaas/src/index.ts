interface Env {
	FIREBASE_API_KEY: string;
	FIREBASE_SERVICE_ACCOUNT_JSON_B64: string;
	ASAAS_API_KEY: string;
	ASAAS_WEBHOOK_TOKEN: string;
	ASAAS_API_BASE_URL: string;
	APP_ORIGIN: string;
	BILLING_DB: D1Database;
}

interface CheckoutInput {
	weddingId?: unknown;
	successUrl?: unknown;
	cancelUrl?: unknown;
}

interface AsaasCheckoutResponse {
	id?: string;
	errors?: { description?: string }[];
}

interface FirestoreDocument {
	fields?: Record<string, { stringValue?: string }>;
}

interface WebhookPayload {
	id?: string;
	event?: string;
	checkout?: { id?: string; status?: string };
}

interface PaymentsResponse {
	data?: { id?: string; status?: string; value?: number }[];
}

interface UploadDiagnosticInput {
	reference?: unknown;
	startedAt?: unknown;
	device?: unknown;
	file?: unknown;
	endpointOrigin?: unknown;
	events?: unknown;
}

interface FirebaseServiceAccount {
	type: string;
	project_id: string;
	client_email: string;
	private_key: string;
}

const PRICE_CENTS = 10_499;
const PAYMENT_SUCCESS_PATH = '/admin/pagamento?status=success';
const PAYMENT_CANCEL_PATH = '/admin/pagamento?status=cancel';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
let cachedAccessToken: { token: string; expiresAt: number } | undefined;
let cachedServiceAccount: FirebaseServiceAccount | undefined;

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			return await routeRequest(request, env);
		} catch (error) {
			if (error instanceof HttpError) return json({ error: error.message }, error.status, corsHeaders(request, env));
			console.error('Billing worker request failed', error instanceof Error ? error.message : 'unknown error');
			return json({ error: 'O serviço de pagamento não conseguiu concluir a solicitação.' }, 500, corsHeaders(request, env));
		}
	},
} satisfies ExportedHandler<Env>;

async function routeRequest(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	if (url.pathname === '/health' && request.method === 'GET') return json({ status: 'ok' });

	if (request.method === 'OPTIONS') {
		if (!isAllowedOrigin(request.headers.get('Origin'))) return new Response(null, { status: 403 });
		return new Response(null, { status: 204, headers: corsHeaders(request, env) });
	}

	if (url.pathname === '/webhook' && request.method === 'POST') return receiveWebhook(request, env);
	if (request.headers.get('Origin') && !isAllowedOrigin(request.headers.get('Origin'))) {
		return json({ error: 'Origem não autorizada.' }, 403);
	}

	if (url.pathname === '/upload-diagnostic' && request.method === 'POST') return receiveUploadDiagnostic(request, env);
	if (url.pathname === '/checkout' && request.method === 'POST') return createCheckout(request, env);
	if (url.pathname === '/sync' && request.method === 'POST') return syncCheckout(request, env);
	return json({ error: 'Rota não encontrada.' }, 404, corsHeaders(request, env));
}

async function createCheckout(request: Request, env: Env): Promise<Response> {
	const uid = await authenticateUser(request, env);
	const input = await readJson<CheckoutInput>(request);
	const weddingId = validWeddingId(input.weddingId);
	const wedding = await requireWeddingOwner(weddingId, uid, env);
	const appOrigin = request.headers.get('Origin') || env.APP_ORIGIN;
	const successUrl = callbackUrl(input.successUrl, appOrigin, PAYMENT_SUCCESS_PATH);
	const cancelUrl = callbackUrl(input.cancelUrl, appOrigin, PAYMENT_CANCEL_PATH);
	const externalReference = crypto.randomUUID();

	const asaasResponse = await fetch(`${trimEnd(env.ASAAS_API_BASE_URL)}/checkouts`, {
		method: 'POST',
		headers: { access_token: env.ASAAS_API_KEY, 'content-type': 'application/json', 'User-Agent': 'SIM/1.0.0' },
		body: JSON.stringify({
			billingTypes: ['PIX', 'CREDIT_CARD'],
			chargeTypes: ['DETACHED'],
			minutesToExpire: 1440,
			externalReference,
			callback: { successUrl, cancelUrl, expiredUrl: cancelUrl },
			items: [{ name: 'Plano SIM Premium', description: wedding.coupleNames || 'Acesso Premium do casamento', quantity: 1, value: PRICE_CENTS / 100 }],
		}),
	});
	const checkout: AsaasCheckoutResponse = await asaasResponse.json<AsaasCheckoutResponse>().catch(() => ({} as AsaasCheckoutResponse));
	if (!asaasResponse.ok || !checkout.id) {
		console.error('Asaas checkout rejected', asaasResponse.status, checkout.errors?.[0]?.description || 'invalid response');
		return json({ error: 'O Asaas não conseguiu criar o checkout.' }, 502, corsHeaders(request, env));
	}

	const now = new Date().toISOString();
	await env.BILLING_DB.prepare(
		`INSERT INTO checkouts (checkout_id, wedding_id, owner_uid, external_reference, status, created_at)
		 VALUES (?, ?, ?, ?, 'PENDING', ?)`,
	).bind(checkout.id, weddingId, uid, externalReference, now).run();

	await writeBilling(weddingId, { status: 'pending', provider: 'asaas', updatedAt: now }, env);
	const checkoutBaseUrl = asaasCheckoutBaseUrl(env.ASAAS_API_BASE_URL);
	return json({ checkoutUrl: `${checkoutBaseUrl}/checkoutSession/show?id=${encodeURIComponent(checkout.id)}` }, 200, corsHeaders(request, env));
}

async function syncCheckout(request: Request, env: Env): Promise<Response> {
	const uid = await authenticateUser(request, env);
	const input = await readJson<{ weddingId?: unknown }>(request);
	const weddingId = validWeddingId(input.weddingId);
	await requireWeddingOwner(weddingId, uid, env);
	const record = await env.BILLING_DB.prepare(
		' SELECT checkout_id FROM checkouts WHERE wedding_id = ? AND owner_uid = ? ORDER BY created_at DESC LIMIT 1',
	).bind(weddingId, uid).first<{ checkout_id: string }>();
	if (!record) return json({ status: 'inactive' }, 200, corsHeaders(request, env));

	const paymentsUrl = new URL(`${trimEnd(env.ASAAS_API_BASE_URL)}/payments`);
	paymentsUrl.searchParams.set('checkoutSession', record.checkout_id);
	paymentsUrl.searchParams.set('limit', '100');
	const response = await fetch(paymentsUrl, { headers: { access_token: env.ASAAS_API_KEY, 'User-Agent': 'SIM/1.0.0' } });
	if (!response.ok) return json({ error: 'Não foi possível consultar o Asaas.' }, 502, corsHeaders(request, env));
	const payments = await response.json<PaymentsResponse>();
	const paid = payments.data?.find((payment) =>
		(payment.status === 'CONFIRMED' || payment.status === 'RECEIVED') && Math.round(Number(payment.value) * 100) === PRICE_CENTS,
	);
	if (paid) {
		const now = new Date().toISOString();
		await writeBilling(weddingId, { status: 'active', provider: 'asaas', updatedAt: now }, env);
		await env.BILLING_DB.prepare('UPDATE checkouts SET status = ? WHERE checkout_id = ?').bind('PAID', record.checkout_id).run();
	}
	return json({ status: paid ? 'active' : 'pending' }, 200, corsHeaders(request, env));
}

async function receiveWebhook(request: Request, env: Env): Promise<Response> {
	if (!constantTimeEqual(request.headers.get('asaas-access-token') || '', env.ASAAS_WEBHOOK_TOKEN)) {
		return json({ error: 'Webhook não autenticado.' }, 401);
	}
	const payload = await readJson<WebhookPayload>(request);
	if (!payload.id || !payload.event || !payload.checkout?.id) return json({ error: 'Evento inválido.' }, 400);
	const alreadyHandled = await env.BILLING_DB.prepare('SELECT event_id FROM webhook_events WHERE event_id = ?')
		.bind(payload.id).first<{ event_id: string }>();
	if (alreadyHandled) return json({ received: true });

	const record = await env.BILLING_DB.prepare(
		'SELECT wedding_id, status FROM checkouts WHERE checkout_id = ? LIMIT 1',
	).bind(payload.checkout.id).first<{ wedding_id: string; status: string }>();
	if (record && payload.event === 'CHECKOUT_PAID' && payload.checkout.status === 'PAID') {
		await writeBilling(record.wedding_id, { status: 'active', provider: 'asaas', updatedAt: new Date().toISOString() }, env);
		await env.BILLING_DB.prepare('UPDATE checkouts SET status = ? WHERE checkout_id = ?').bind('PAID', payload.checkout.id).run();
	} else if (record && (payload.event === 'CHECKOUT_CANCELED' || payload.event === 'CHECKOUT_EXPIRED')) {
		await env.BILLING_DB.prepare('UPDATE checkouts SET status = ? WHERE checkout_id = ?')
			.bind(payload.event === 'CHECKOUT_CANCELED' ? 'CANCELED' : 'EXPIRED', payload.checkout.id).run();
	}

	await env.BILLING_DB.prepare('INSERT INTO webhook_events (event_id, received_at) VALUES (?, ?)')
		.bind(payload.id, new Date().toISOString()).run();
	return json({ received: true });
}

async function receiveUploadDiagnostic(request: Request, env: Env): Promise<Response> {
	const uid = await authenticateUser(request, env);
	const report = sanitizeUploadDiagnostic(await readJson<UploadDiagnosticInput>(request));
	const userHash = await hashValue(uid);
	const now = new Date().toISOString();

	await env.BILLING_DB.prepare("DELETE FROM upload_diagnostics WHERE julianday(created_at) < julianday('now', '-30 days')").run();
	const recent = await env.BILLING_DB.prepare(
		"SELECT COUNT(*) AS count FROM upload_diagnostics WHERE user_hash = ? AND julianday(created_at) >= julianday('now', '-1 hour')",
	).bind(userHash).first<{ count: number }>();
	if ((recent?.count || 0) >= 100) throw new HttpError(429, 'Limite temporário de diagnósticos atingido.');

	await env.BILLING_DB.prepare(
		'INSERT OR IGNORE INTO upload_diagnostics (reference, user_hash, created_at, report_json) VALUES (?, ?, ?, ?)',
	).bind(report.reference, userHash, now, JSON.stringify(report)).run();
	return json({ received: true }, 202, corsHeaders(request, env));
}

function sanitizeUploadDiagnostic(input: UploadDiagnosticInput): Record<string, unknown> {
	if (!input || typeof input !== 'object' || typeof input.reference !== 'string' || !/^[A-Z0-9]{8,16}$/.test(input.reference)) {
		throw new HttpError(400, 'Diagnóstico inválido.');
	}
	const device = asRecord(input.device);
	const file = asRecord(input.file);
	const allowedDataKeys = new Set([
		'method', 'contentType', 'durationMs', 'status', 'ok', 'urlReturned', 'serverErrorReturned',
		'errorName', 'online', 'maximumBytes', 'mimeAccepted', 'timeoutMs', 'width', 'height',
		'urlConfigured', 'tokenConfigured', 'effectiveType', 'rtt', 'downlink', 'workerConfigured', 'authenticated',
		'bodyBytes', 'fileBytes', 'expectedBytes', 'receivedBytes', 'storedBytes', 'sizeBytes',
	]);
	const events = Array.isArray(input.events) ? input.events.slice(-24).map((value) => {
		const event = asRecord(value);
		const data = asRecord(event.data);
		const safeData: Record<string, string | number | boolean> = {};
		for (const [key, value] of Object.entries(data)) {
			if (!allowedDataKeys.has(key)) continue;
			if (typeof value === 'string') safeData[key] = value.slice(0, 120);
			else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) safeData[key] = value;
		}
		return {
			time: safeText(event.time, 40),
			stage: safeText(event.stage, 40).replace(/[^a-zA-Z0-9_-]/g, ''),
			data: safeData,
		};
	}) : [];

	return {
		reference: input.reference,
		startedAt: safeText(input.startedAt, 40),
		device: {
			userAgent: safeText(device.userAgent, 500),
			language: safeText(device.language, 24),
			online: device.online === true,
			effectiveType: safeText(device.effectiveType, 16),
			rtt: safeNumber(device.rtt, 0, 120_000),
			downlink: safeNumber(device.downlink, 0, 10_000),
		},
		file: {
			type: safeText(file.type, 100),
			sizeBytes: safeNumber(file.sizeBytes, 0, 100 * 1024 * 1024),
		},
		endpointOrigin: safeOrigin(input.endpointOrigin),
		events,
	};
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeText(value: unknown, maximumLength: number): string {
	return typeof value === 'string' ? value.slice(0, maximumLength) : '';
}

function safeNumber(value: unknown, minimum: number, maximum: number): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : null;
}

function safeOrigin(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	try {
		const parsed = new URL(value);
		return parsed.origin === value ? parsed.origin : null;
	} catch {
		return null;
	}
}

async function hashValue(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function authenticateUser(request: Request, env: Env): Promise<string> {
	const authorization = request.headers.get('Authorization') || '';
	const match = authorization.match(/^Bearer\s+(.+)$/i);
	if (!match) throw new HttpError(401, 'Entre novamente para continuar.');
	const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ idToken: match[1] }),
	});
	if (!response.ok) throw new HttpError(401, 'Token Firebase inválido ou expirado.');
	const result = await response.json<{ users?: { localId?: string; disabled?: boolean }[] }>();
	const user = result.users?.[0];
	if (!user?.localId || user.disabled) throw new HttpError(401, 'Conta Firebase indisponível.');
	return user.localId;
}

async function requireWeddingOwner(weddingId: string, uid: string, env: Env): Promise<{ coupleNames?: string }> {
	const [weddingResponse, ownerResponse] = await Promise.all([
		firestoreFetch(`weddings/${encodeURIComponent(weddingId)}`, env),
		firestoreFetch(`weddings/${encodeURIComponent(weddingId)}/owners/${encodeURIComponent(uid)}`, env),
	]);
	if (weddingResponse.status === 404 || ownerResponse.status === 404) throw new HttpError(403, 'Você não é proprietário deste casamento.');
	if (!weddingResponse.ok || !ownerResponse.ok) throw new Error('Firestore ownership lookup failed.');
	const wedding = await weddingResponse.json<FirestoreDocument>();
	if (wedding.fields?.ownerUid?.stringValue !== uid || weddingId === 'default') {
		throw new HttpError(403, 'Você não é proprietário deste casamento.');
	}
	return { coupleNames: wedding.fields?.coupleNames?.stringValue };
}

async function writeBilling(weddingId: string, billing: { status: string; provider: string; updatedAt: string }, env: Env): Promise<void> {
	const token = await firestoreAccessToken(env);
	const serviceAccount = firebaseServiceAccount(env);
	const name = `projects/${serviceAccount.project_id}/databases/(default)/documents/weddings/${weddingId}/billing/current`;
	const endpoint = new URL(`https://firestore.googleapis.com/v1/${name}`);
	for (const field of Object.keys(billing)) endpoint.searchParams.append('updateMask.fieldPaths', field);
	const response = await fetch(endpoint, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({ fields: {
			status: { stringValue: billing.status },
			provider: { stringValue: billing.provider },
			updatedAt: { stringValue: billing.updatedAt },
		} }),
	});
	if (!response.ok) throw new Error(`Firestore billing write failed (${response.status}).`);
}

async function firestoreFetch(path: string, env: Env): Promise<Response> {
	const token = await firestoreAccessToken(env);
	const projectId = firebaseServiceAccount(env).project_id;
	return fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}`, {
		headers: { Authorization: `Bearer ${token}` },
	});
}

async function firestoreAccessToken(env: Env): Promise<string> {
	if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) return cachedAccessToken.token;
	const now = Math.floor(Date.now() / 1000);
	const serviceAccount = firebaseServiceAccount(env);
	const assertion = await signJwt({
		iss: serviceAccount.client_email,
		scope: FIRESTORE_SCOPE,
		aud: 'https://oauth2.googleapis.com/token',
		iat: now,
		exp: now + 3600,
	}, serviceAccount.private_key);
	const response = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
	});
	const tokenResponse = await response.json<{ access_token?: string; expires_in?: number }>();
	if (!response.ok || !tokenResponse.access_token) throw new Error('Could not obtain Firestore access token.');
	cachedAccessToken = { token: tokenResponse.access_token, expiresAt: Date.now() + (tokenResponse.expires_in || 3600) * 1000 };
	return tokenResponse.access_token;
}

function firebaseServiceAccount(env: Env): FirebaseServiceAccount {
	if (cachedServiceAccount) return cachedServiceAccount;
	try {
		const decoded = Uint8Array.from(atob(env.FIREBASE_SERVICE_ACCOUNT_JSON_B64), (char) => char.charCodeAt(0));
		const account = JSON.parse(new TextDecoder().decode(decoded)) as Partial<FirebaseServiceAccount>;
		if (account.type !== 'service_account' || !account.project_id || !account.client_email || !account.private_key) {
			throw new Error('Invalid Firebase service account JSON.');
		}
		cachedServiceAccount = account as FirebaseServiceAccount;
		return cachedServiceAccount;
	} catch {
		throw new Error('Firebase service account secret is missing or invalid.');
	}
}

async function signJwt(payload: Record<string, string | number>, privateKey: string): Promise<string> {
	const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
	const body = base64UrlEncode(JSON.stringify(payload));
	const signingInput = `${header}.${body}`;
	const pem = privateKey.replace(/\\n/g, '\n').replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
	const keyBytes = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0));
	const key = await crypto.subtle.importKey('pkcs8', keyBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
	const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
	return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
}

function validWeddingId(value: unknown): string {
	if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(value) || value === 'default') {
		throw new HttpError(400, 'Identificador de casamento inválido.');
	}
	return value;
}

function callbackUrl(value: unknown, origin: string, path: string): string {
	const expected = new URL(path, origin).toString();
	if (typeof value !== 'string' || value !== expected) throw new HttpError(400, 'URL de retorno inválida.');
	return expected;
}

async function readJson<T>(request: Request): Promise<T> {
	const length = Number(request.headers.get('content-length') || 0);
	if (length > 16_384) throw new HttpError(413, 'Solicitação muito grande.');
	const body = await request.text();
	if (new TextEncoder().encode(body).byteLength > 16_384) throw new HttpError(413, 'Solicitação muito grande.');
	try {
		return JSON.parse(body) as T;
	} catch {
		throw new HttpError(400, 'Corpo JSON inválido.');
	}
}

function corsHeaders(request: Request, env: Env): HeadersInit {
	const origin = request.headers.get('Origin');
	if (!origin || !isAllowedOrigin(origin)) return {};
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Methods': 'POST, OPTIONS',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Max-Age': '86400',
		Vary: 'Origin',
	};
}

function isAllowedOrigin(origin: string | null): boolean {
	if (!origin) return false;
	try {
		const parsed = new URL(origin);
		return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
	} catch {
		return false;
	}
}

function json(value: unknown, status = 200, headers: HeadersInit = {}): Response {
	return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}

function constantTimeEqual(left: string, right: string): boolean {
	if (left.length !== right.length || !right) return false;
	let difference = 0;
	for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
	return difference === 0;
}

function base64UrlEncode(value: string): string {
	return base64UrlEncodeBytes(new TextEncoder().encode(value));
}

function base64UrlEncodeBytes(value: Uint8Array): string {
	let binary = '';
	for (const byte of value) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function trimEnd(value: string): string {
	return value.replace(/\/+$/, '');
}

function asaasCheckoutBaseUrl(apiBaseUrl: string): string {
	const hostname = new URL(apiBaseUrl).hostname;
	if (hostname === 'api-sandbox.asaas.com') return 'https://sandbox.asaas.com';
	if (hostname === 'api.asaas.com') return 'https://asaas.com';
	throw new Error('Asaas API base URL must use the official Sandbox or Production host.');
}

class HttpError extends Error {
	constructor(readonly status: number, message: string) {
		super(message);
	}
}
