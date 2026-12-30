import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { GTM_CONTAINER_ID } from '../analytics.config';

type AnalyticsEventValue = string | number | boolean | null;
export type AnalyticsEventParameters = Record<string, AnalyticsEventValue>;

type DataLayerEvent = { event: string } & AnalyticsEventParameters;

declare global {
  interface Window {
    dataLayer?: DataLayerEvent[];
  }
}

@Injectable({ providedIn: 'root' })
export class AnalyticsService {
  private readonly router = inject(Router);
  private initialized = false;

  public initialize(): void {
    if (this.initialized || typeof window === 'undefined') return;

    this.initialized = true;

    if (this.isLocalhost() && !this.isLocalGtmEnabled()) {
      this.listenForPageViews();
      return;
    }

    if (!GTM_CONTAINER_ID) return;

    window.dataLayer ??= [];
    window.dataLayer.push({ event: 'gtm.js', 'gtm.start': Date.now() });

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_CONTAINER_ID)}`;
    document.head.appendChild(script);

    this.listenForPageViews();
  }

  public track(eventName: string, parameters: AnalyticsEventParameters = {}): void {
    const payload = { ...parameters, event: eventName };

    if (typeof window === 'undefined') return;

    if (this.isLocalhost() && !this.isLocalGtmEnabled()) {
      console.debug('[Analytics]', payload);
      return;
    }

    if (!GTM_CONTAINER_ID) return;

    window.dataLayer ??= [];
    window.dataLayer.push(payload);
  }

  private listenForPageViews(): void {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.track('page_view', { page_path: event.urlAfterRedirects });
      });
  }

  private isLocalhost(): boolean {
    return window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  }

  private isLocalGtmEnabled(): boolean {
    return new URLSearchParams(window.location.search).get('gtm_debug') === '1';
  }
}
