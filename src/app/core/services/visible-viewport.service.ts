import { DestroyRef, Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

@Injectable({ providedIn: 'root' })
export class VisibleViewportService {
	private readonly platformId = inject(PLATFORM_ID);
	private readonly destroyRef = inject(DestroyRef);

	constructor() {
		if (!isPlatformBrowser(this.platformId)) return;

		const viewport = window.visualViewport;
		const updateInset = () => {
			const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
			const inset = Math.max(0, window.innerHeight - visibleBottom);
			document.documentElement.style.setProperty('--visible-viewport-bottom-inset', `${Math.ceil(inset)}px`);
		};

		updateInset();
		window.addEventListener('resize', updateInset, { passive: true });
		viewport?.addEventListener('resize', updateInset, { passive: true });
		viewport?.addEventListener('scroll', updateInset, { passive: true });

		this.destroyRef.onDestroy(() => {
			window.removeEventListener('resize', updateInset);
			viewport?.removeEventListener('resize', updateInset);
			viewport?.removeEventListener('scroll', updateInset);
			document.documentElement.style.removeProperty('--visible-viewport-bottom-inset');
		});
	}
}
