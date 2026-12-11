import { Auth } from '@angular/fire/auth';
import { Injectable, inject } from '@angular/core';

import { UploadDiagnosticReport, saveUploadDiagnostic } from '../utils/upload-diagnostics';
import { environment } from '../../../environments/environment';

interface R2UploadResponse {
	url?: string;
	error?: string;
	expectedBytes?: number;
	receivedBytes?: number;
	storedBytes?: number;
	sizeBytes?: number;
}

export class UploadDiagnosticError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UploadDiagnosticError';
	}
}

@Injectable({
	providedIn: 'root',
})
export class R2UploadService {
	private readonly auth = inject(Auth);

	async uploadImage(file: File): Promise<string> {
		const uploadUrl = environment.r2Upload.url.trim();
		const uploadToken = environment.r2Upload.token.trim();
		const diagnostic = this.createDiagnostic(file, uploadUrl);
		this.record(diagnostic, 'selected');

		try {
			if (!uploadUrl || !uploadToken) {
				throw this.fail(diagnostic, 'configuration', 'Upload R2 nao configurado.', {
					urlConfigured: !!uploadUrl,
					tokenConfigured: !!uploadToken,
				});
			}

			if (!file.type.startsWith('image/')) {
				throw this.fail(diagnostic, 'validation_type', 'Selecione um arquivo de imagem.', {
					mimeAccepted: false,
				});
			}

			if (file.size === 0) {
				throw this.fail(diagnostic, 'validation_empty', 'A imagem está vazia. Selecione o arquivo novamente.', {
					mimeAccepted: true,
				});
			}

			if (file.size > 5 * 1024 * 1024) {
				throw this.fail(diagnostic, 'validation_size', 'A imagem deve ter no maximo 5 MB.', {
					maximumBytes: 5 * 1024 * 1024,
				});
			}

			let body: ArrayBuffer;
			try {
				body = await file.arrayBuffer();
			} catch (error) {
				throw this.fail(diagnostic, 'body_read_failed', 'Não foi possível ler a imagem no aparelho. Selecione o arquivo novamente.', {
					errorName: error instanceof Error ? error.name : typeof error,
					fileBytes: file.size,
				});
			}

			if (body.byteLength !== file.size) {
				throw this.fail(diagnostic, 'body_size_mismatch', 'A imagem foi lida incompleta no aparelho. Selecione o arquivo novamente.', {
					fileBytes: file.size,
					bodyBytes: body.byteLength,
				});
			}
			const abortController = new AbortController();
			const timeoutId = window.setTimeout(() => abortController.abort(), 30_000);
			const requestStartedAt = performance.now();

			this.record(diagnostic, 'request_started', {
				method: 'POST',
				contentType: file.type,
				bodyBytes: body.byteLength,
			});

			let response: Response;
			try {
				response = await fetch(uploadUrl, {
					method: 'POST',
					headers: {
						'content-type': file.type,
						'x-upload-token': uploadToken,
					},
					body,
					signal: abortController.signal,
				});
			} catch (error) {
				const timedOut = error instanceof DOMException && error.name === 'AbortError';
				throw this.fail(
					diagnostic,
					timedOut ? 'request_timeout' : 'network_error',
					timedOut
						? 'O upload demorou demais para responder. Verifique a imagem no R2 e tente novamente.'
						: 'Falha de rede ao enviar a imagem. Verifique a conexão e tente novamente.',
					{
						errorName: error instanceof Error ? error.name : typeof error,
						online: navigator.onLine,
						durationMs: Math.round(performance.now() - requestStartedAt),
					},
				);
			} finally {
				window.clearTimeout(timeoutId);
			}

			const contentType = response.headers.get('content-type') || '';
			const responseData = await this.readResponse(response);
			this.record(diagnostic, 'response_received', {
				status: response.status,
				ok: response.ok,
				contentType,
				durationMs: Math.round(performance.now() - requestStartedAt),
				urlReturned: !!responseData.url,
				serverErrorReturned: !!responseData.error,
			});

			if (!response.ok || !responseData.url) {
				const message = response.status === 413
					? 'A imagem deve ter no máximo 5 MB.'
					: 'Não foi possível enviar a imagem agora. Tente novamente.';
				throw this.fail(diagnostic, 'server_rejected', message, {
					status: response.status,
					contentType,
					urlReturned: !!responseData.url,
					...(responseData.expectedBytes === undefined ? {} : { expectedBytes: responseData.expectedBytes }),
					...(responseData.receivedBytes === undefined ? {} : { receivedBytes: responseData.receivedBytes }),
					...(responseData.storedBytes === undefined ? {} : { storedBytes: responseData.storedBytes }),
				});
			}
			if (responseData.sizeBytes !== undefined && responseData.sizeBytes !== file.size) {
				throw this.fail(diagnostic, 'server_size_mismatch', 'A imagem foi gravada incompleta. Tente enviar novamente.', {
					fileBytes: file.size,
					storedBytes: responseData.sizeBytes,
				});
			}

			await this.verifyUploadedImage(responseData.url, diagnostic);
			this.record(diagnostic, 'completed');
			void this.submitRemote(diagnostic);
			return responseData.url;
		} catch (error) {
			if (error instanceof UploadDiagnosticError) throw error;
			throw this.fail(diagnostic, 'unexpected_error', 'Nao foi possivel enviar a imagem. Tente novamente.', {
				errorName: error instanceof Error ? error.name : typeof error,
			});
		}
	}

	private createDiagnostic(file: File, uploadUrl: string): UploadDiagnosticReport {
		const connection = (navigator as Navigator & {
			connection?: { effectiveType?: string; rtt?: number; downlink?: number };
		}).connection;
		let endpointOrigin: string | undefined;
		try {
			endpointOrigin = uploadUrl ? new URL(uploadUrl).origin : undefined;
		} catch {
			endpointOrigin = 'invalid-url';
		}

		return {
			reference: this.createReference(),
			startedAt: new Date().toISOString(),
			device: {
				userAgent: navigator.userAgent,
				language: navigator.language,
				online: navigator.onLine,
				effectiveType: connection?.effectiveType,
				rtt: connection?.rtt,
				downlink: connection?.downlink,
			},
			file: { type: file.type || 'unknown', sizeBytes: file.size },
			endpointOrigin,
			events: [],
		};
	}

	private createReference(): string {
		const value = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		return value.replace(/-/g, '').slice(0, 12).toUpperCase();
	}

	private record(
		diagnostic: UploadDiagnosticReport,
		stage: string,
		data?: Record<string, string | number | boolean | null>,
		failed = false,
	): void {
		diagnostic.events.push({ time: new Date().toISOString(), stage, data });
		saveUploadDiagnostic(diagnostic);
		const entry = { reference: diagnostic.reference, stage, ...data };
		if (failed) console.error('[SIM image upload]', entry);
		else console.info('[SIM image upload]', entry);
	}

	private fail(
		diagnostic: UploadDiagnosticReport,
		stage: string,
		message: string,
		data?: Record<string, string | number | boolean | null>,
	): UploadDiagnosticError {
		this.record(diagnostic, stage, data, true);
		void this.submitRemote(diagnostic);
		return new UploadDiagnosticError(message);
	}

	private async submitRemote(diagnostic: UploadDiagnosticReport): Promise<void> {
		const apiUrl = environment.asaas?.apiUrl?.trim().replace(/\/+$/, '');
		const user = this.auth.currentUser;
		if (!apiUrl || !user) {
			this.record(diagnostic, 'remote_submission_skipped', {
				workerConfigured: !!apiUrl,
				authenticated: !!user,
			}, true);
			return;
		}

		this.record(diagnostic, 'remote_submission_started');
		try {
			const token = await user.getIdToken();
			const response = await fetch(`${apiUrl}/upload-diagnostic`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'content-type': 'application/json',
				},
				body: JSON.stringify(diagnostic),
				keepalive: true,
			});
			this.record(diagnostic, response.ok ? 'remote_submission_accepted' : 'remote_submission_rejected', {
				status: response.status,
			}, !response.ok);
		} catch (error) {
			this.record(diagnostic, 'remote_submission_failed', {
				errorName: error instanceof Error ? error.name : typeof error,
			}, true);
		}
	}

	private verifyUploadedImage(url: string, diagnostic: UploadDiagnosticReport): Promise<void> {
		return new Promise((resolve, reject) => {
			const image = new Image();
			let finished = false;
			const finishWithError = (stage: string, message: string, data: Record<string, string | number | boolean | null>) => {
				if (finished) return;
				finished = true;
				window.clearTimeout(timeoutId);
				image.onload = null;
				image.onerror = null;
				image.src = '';
				reject(this.fail(diagnostic, stage, message, data));
			};
			const timeoutId = window.setTimeout(() => {
				finishWithError('image_verification_timeout', 'Não foi possível confirmar a imagem enviada. Tente enviar novamente.', {
					timeoutMs: 15_000,
				});
			}, 15_000);

			this.record(diagnostic, 'image_verification_started');
			image.onload = () => {
				if (image.naturalWidth > 0 && image.naturalHeight > 0) {
					finished = true;
					window.clearTimeout(timeoutId);
					this.record(diagnostic, 'image_verified', {
						width: image.naturalWidth,
						height: image.naturalHeight,
					});
					resolve();
				} else {
					finishWithError('image_invalid', 'O arquivo salvo no R2 está vazio ou inválido. Tente enviar novamente.', {
						width: image.naturalWidth,
						height: image.naturalHeight,
					});
				}
			};
			image.onerror = () => {
				finishWithError('image_load_error', 'O arquivo salvo no R2 está vazio ou inválido. Tente enviar novamente.', {
					width: image.naturalWidth,
					height: image.naturalHeight,
				});
			};
			image.src = url;
		});
	}

	private async readResponse(response: Response): Promise<Partial<R2UploadResponse> & { error?: string }> {
		const contentType = response.headers.get('content-type') || '';

		if (contentType.includes('application/json')) {
			return (await response.json().catch(() => ({}))) as Partial<R2UploadResponse> & { error?: string };
		}

		const text = (await response.text().catch(() => '')).trim();
		if (text.startsWith('http')) {
			return { url: text };
		}

		return text ? { error: text } : {};
	}
}
