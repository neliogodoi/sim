import { Injectable, inject } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, Observable, combineLatest, distinctUntilChanged, filter, map, shareReplay, startWith } from 'rxjs';

import { DEFAULT_WEDDING_ID } from './wedding.service';

const ACTIVE_WEDDING_KEY = 'sim.activeWeddingId';

@Injectable({
  providedIn: 'root',
})
export class WeddingContextService {
  private readonly router = inject(Router);
  private readonly selectedWeddingId = new BehaviorSubject<string>(this.storedWeddingId());
  private readonly routeUrl$ = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map((event) => event.urlAfterRedirects),
    startWith(this.router.url),
  );

  readonly activeWeddingId$ = combineLatest([this.selectedWeddingId, this.routeUrl$]).pipe(
    map(([weddingId, url]) => (this.isDemoUrl(url) ? DEFAULT_WEDDING_ID : weddingId)),
    distinctUntilChanged(),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  publicWeddingId$(route: ActivatedRoute): Observable<string> {
    return route.paramMap.pipe(map((params) => params.get('slug') || DEFAULT_WEDDING_ID));
  }

  currentAdminWeddingId(): string {
    return this.isDemoUrl(this.router.url) ? DEFAULT_WEDDING_ID : this.selectedWeddingId.value;
  }

  setActiveWeddingId(weddingId: string): void {
    const value = this.normalizeWeddingId(weddingId);
    if (value === DEFAULT_WEDDING_ID || !value) {
      localStorage.removeItem(ACTIVE_WEDDING_KEY);
      this.selectedWeddingId.next('');
      return;
    }

    localStorage.setItem(ACTIVE_WEDDING_KEY, value);
    this.selectedWeddingId.next(value);
  }

  slugPath(path = ''): string[] {
    const weddingId = this.currentAdminWeddingId();
    return ['/', weddingId, path].filter(Boolean);
  }

  private storedWeddingId(): string {
    const stored = localStorage.getItem(ACTIVE_WEDDING_KEY) || '';
    const weddingId = this.normalizeWeddingId(stored);
    if (weddingId === DEFAULT_WEDDING_ID) {
      localStorage.removeItem(ACTIVE_WEDDING_KEY);
      return '';
    }
    return weddingId;
  }

  private normalizeWeddingId(value: string): string {
    return (
      value
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
    );
  }

  private isDemoUrl(url: string): boolean {
    return url.startsWith('/demo') || url.startsWith('/default/admin');
  }
}
