import { ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideFirebaseApp, initializeApp } from '@angular/fire/app';
import { connectAuthEmulator, provideAuth, getAuth } from '@angular/fire/auth';
import { connectFirestoreEmulator, provideFirestore, getFirestore } from '@angular/fire/firestore';
import { provideHttpClient } from '@angular/common/http';
import { provideServiceWorker } from '@angular/service-worker';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { environment } from '../environments/environment';
import { GlobalErrorHandler } from './core/handlers/error.handler';

export const appConfig: ApplicationConfig = {
	providers: [
		provideBrowserGlobalErrorListeners(),
		provideRouter(routes),
		provideHttpClient(),
		provideFirebaseApp(() => initializeApp(environment.firebase)),
		provideAuth(() => {
			const auth = getAuth();
			if (!environment.production && environment.useEmulators) {
				connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
			}
			return auth;
		}),
		provideFirestore(() => {
			const firestore = getFirestore();
			if (!environment.production && environment.useEmulators) {
				connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
			}
			return firestore;
		}),
		provideServiceWorker('ngsw-worker.js', {
			enabled: environment.production || environment.serviceWorkerEnabled,
			registrationStrategy: 'registerWhenStable:30000',
		}),
		{ provide: ErrorHandler, useClass: GlobalErrorHandler },
	],
};
