import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Auth } from '@angular/fire/auth';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../../environments/environment';
import { Wedding, WeddingBilling } from '../models/wedding.models';

export interface AsaasCheckoutResponse {
	checkoutUrl: string;
}

@Injectable({
	providedIn: 'root',
})
export class BillingService {
	private readonly http = inject(HttpClient);
	private readonly auth = inject(Auth);

	isPremium(billing?: WeddingBilling | null): boolean {
		if (!billing || billing.status !== 'active') {
			return false;
		}

		if (!billing.premiumUntil) {
			return true;
		}

		const expiresAt = new Date(billing.premiumUntil).getTime();
		return Number.isFinite(expiresAt) && expiresAt > Date.now();
	}

	async createAsaasCheckout(wedding: Wedding): Promise<AsaasCheckoutResponse> {
		const apiUrl = this.asaasApiUrl();
		const origin = window.location.origin;
		const token = await this.auth.currentUser?.getIdToken();
		if (!token) throw new Error('Entre novamente para iniciar o pagamento.');
		return firstValueFrom(
			this.http.post<AsaasCheckoutResponse>(`${apiUrl}/checkout`, {
				weddingId: wedding.slug || wedding.id,
				coupleNames: wedding.coupleNames,
				successUrl: `${origin}/admin/pagamento?status=success`,
				cancelUrl: `${origin}/admin/pagamento?status=cancel`,
			}, { headers: { Authorization: `Bearer ${token}` } }),
		);
	}

	async syncAsaasBilling(weddingId: string): Promise<void> {
		const apiUrl = this.asaasApiUrl();
		const token = await this.auth.currentUser?.getIdToken();
		if (!token) throw new Error('Entre novamente para consultar o pagamento.');
		await firstValueFrom(this.http.post<void>(`${apiUrl}/sync`, { weddingId }, {
			headers: { Authorization: `Bearer ${token}` },
		}));
	}

	private asaasApiUrl(): string {
		const apiUrl = environment.asaas?.apiUrl?.trim();
		if (!apiUrl) {
			throw new Error('Configure ASAAS_API_URL apontando para o backend de pagamentos.');
		}

		return apiUrl.replace(/\/+$/, '');
	}
}
