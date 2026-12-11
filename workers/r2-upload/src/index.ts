interface Env {
	SIM_BUCKET: R2Bucket;
	UPLOAD_TOKEN: string;
	PUBLIC_BASE_URL: string;
}

const ALLOWED_ORIGINS = ['http://localhost:4200', 'https://sim-psi-nine.vercel.app'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const origin = request.headers.get('origin') || '';
		const headers = cors(origin);

		if (request.method === 'OPTIONS') {
			return new Response(null, {
				status: ALLOWED_ORIGINS.includes(origin) ? 204 : 403,
				headers,
			});
		}

		if (!ALLOWED_ORIGINS.includes(origin)) {
			return json({ error: 'Origin not allowed' }, 403, headers);
		}

		if (request.method !== 'POST') {
			return json({ error: 'Method not allowed' }, 405, headers);
		}

		const uploadToken = request.headers.get('x-upload-token');
		if (!uploadToken || uploadToken !== env.UPLOAD_TOKEN) {
			return json({ error: 'Unauthorized' }, 401, headers);
		}

		const contentType = (request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
		if (!contentType.startsWith('image/')) {
			return json({ error: 'Only image uploads are allowed' }, 400, headers);
		}

		let body: ArrayBuffer;
		try {
			body = await request.arrayBuffer();
		} catch {
			return json({ error: 'Could not read image body' }, 400, headers);
		}

		const declaredLength = request.headers.get('content-length');
		const declaredBytes = declaredLength === null ? undefined : Number(declaredLength);
		if (body.byteLength === 0) {
			console.error('R2 image request body is empty', { declaredBytes: declaredBytes ?? null });
			return json({ error: 'Image body is empty', expectedBytes: declaredBytes, receivedBytes: 0 }, 400, headers);
		}
		if (body.byteLength > MAX_UPLOAD_BYTES) {
			return json({ error: 'Image must be smaller than 5 MB' }, 413, headers);
		}
		if (declaredBytes !== undefined && Number.isFinite(declaredBytes) && declaredBytes !== body.byteLength) {
			console.warn('R2 image Content-Length differs from received body', {
				declaredBytes,
				receivedBytes: body.byteLength,
			});
		}

		const key = `covers/${crypto.randomUUID()}.${extensionFromContentType(contentType)}`;
		let storedObject: R2Object | null;
		try {
			storedObject = await env.SIM_BUCKET.put(key, body, {
				httpMetadata: {
					contentType,
					cacheControl: 'public, max-age=31536000, immutable',
				},
			});
		} catch (error) {
			console.error('R2 image write failed', error instanceof Error ? error.name : 'unknown error');
			return json({ error: 'Could not store image in R2' }, 502, headers);
		}

		if (!storedObject || storedObject.size !== body.byteLength) {
			try {
				await env.SIM_BUCKET.delete(key);
			} catch {
				console.error('Could not remove invalid R2 image object');
			}
			console.error('R2 image size mismatch', {
				key,
				expectedBytes: body.byteLength,
				storedBytes: storedObject?.size ?? null,
			});
			return json({
				error: 'Image was not stored completely. Please retry the upload.',
				expectedBytes: body.byteLength,
				storedBytes: storedObject?.size ?? 0,
			}, 502, headers);
		}

		const publicBaseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, '');
		return json({ key, url: `${publicBaseUrl}/${key}`, sizeBytes: storedObject.size }, 200, headers);
	},
} satisfies ExportedHandler<Env>;

function extensionFromContentType(contentType: string): string {
	if (contentType.includes('webp')) return 'webp';
	if (contentType.includes('png')) return 'png';
	if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
	return 'jpg';
}

function cors(origin: string): HeadersInit {
	const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
	return {
		'access-control-allow-origin': allowedOrigin,
		'access-control-allow-methods': 'POST, OPTIONS',
		'access-control-allow-headers': 'content-type, x-upload-token',
		vary: 'Origin',
	};
}

function json(data: Record<string, unknown>, status: number, headers: HeadersInit): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
	});
}
