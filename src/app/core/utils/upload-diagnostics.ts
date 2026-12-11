export interface UploadDiagnosticEvent {
	time: string;
	stage: string;
	data?: Record<string, string | number | boolean | null>;
}

export interface UploadDiagnosticReport {
	reference: string;
	startedAt: string;
	device: {
		userAgent: string;
		language: string;
		online: boolean;
		effectiveType?: string;
		rtt?: number;
		downlink?: number;
	};
	file: { type: string; sizeBytes: number };
	endpointOrigin?: string;
	events: UploadDiagnosticEvent[];
}

const STORAGE_KEY = 'sim.upload.diagnostics.v1';
const MAX_REPORTS = 8;

export function saveUploadDiagnostic(report: UploadDiagnosticReport): void {
	try {
		const stored = sessionStorage.getItem(STORAGE_KEY);
		const reports = stored ? (JSON.parse(stored) as UploadDiagnosticReport[]) : [];
		const updated = [...reports.filter((item) => item.reference !== report.reference), report].slice(-MAX_REPORTS);
		sessionStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
	} catch {
		// Diagnósticos são best-effort; o upload não depende do armazenamento do navegador.
	}
}

export function latestUploadDiagnosticText(): string {
	try {
		const stored = sessionStorage.getItem(STORAGE_KEY);
		const reports = stored ? (JSON.parse(stored) as UploadDiagnosticReport[]) : [];
		const latest = reports.at(-1);
		return latest ? JSON.stringify(latest, null, 2) : 'Nenhum diagnóstico de upload disponível.';
	} catch {
		return 'O navegador não permitiu ler o diagnóstico local.';
	}
}
