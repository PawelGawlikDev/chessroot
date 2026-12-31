import { InjectionToken, Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { GTM_CONTAINER_ID } from '../analytics.config';

declare const SENTRY_ENVIRONMENT: string;

export const ANALYTICS_PRODUCTION = new InjectionToken<boolean>('ANALYTICS_PRODUCTION', {
  factory: () => typeof SENTRY_ENVIRONMENT !== 'undefined' && SENTRY_ENVIRONMENT === 'production',
});

type AnalyticsEventValue = string | number | boolean | null;
export type AnalyticsEventParameters = Record<string, AnalyticsEventValue>;

type DataLayerEvent = { event: string } & AnalyticsEventParameters;

const TELEMETRY_FIELDS: Record<string, readonly string[]> = {
  page_view: ['page_path'],
  lichess_login_started: [],
  lichess_logout: [],
  explorer_engine_enabled: [],
  games_fetch: ['source', 'phase', 'platform', 'game_count', 'analyzed_count', 'unlocked_count'],
  engine_analysis: ['phase', 'search_mode'],
  achievement_unlocked: ['achievement_key'],
};

const SAFE_PAGE_PATHS = new Set(['/', '/achievements', '/tools', '/explorer']);

declare global {
  interface Window {
    dataLayer?: DataLayerEvent[];
  }
}

@Injectable({ providedIn: 'root' })
export class AnalyticsService {
  private readonly router = inject(Router);
  private readonly production = inject(ANALYTICS_PRODUCTION);
  private initialized = false;

  public initialize(): void {
    if (this.initialized || typeof window === 'undefined') return;

    this.initialized = true;

    if (!this.production) {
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

    if (!this.production) {
      console.debug('[Analytics]', payload);
      return;
    }

    if (!GTM_CONTAINER_ID) return;

    window.dataLayer ??= [];
    window.dataLayer.push(payload);
    this.sendTelemetry(payload);
  }

  private listenForPageViews(): void {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.track('page_view', { page_path: event.urlAfterRedirects });
      });
  }

  private sendTelemetry(payload: DataLayerEvent): void {
    const fields = TELEMETRY_FIELDS[payload.event];
    if (!fields) return;

    const event: Record<string, string | number> = { event: payload.event };
    for (const field of fields) {
      const value = payload[field];
      if (field === 'page_path') {
        if (typeof value !== 'string') continue;
        const path = value.split(/[?#]/, 1)[0];
        event[field] = SAFE_PAGE_PATHS.has(path) ? path : 'other';
      } else if (field === 'platform') {
        if (value === 'lichess' || value === 'chess.com') event[field] = value;
      } else if (field === 'search_mode') {
        if (value === 'depth' || value === 'time') event[field] = value;
      } else if (field === 'source') {
        if (value === 'explorer' || value === 'achievements' || value === 'insights') {
          event[field] = value;
        }
      } else if (field === 'phase') {
        if (value === 'started' || value === 'completed' || value === 'stopped') {
          event[field] = value;
        }
      } else if (field === 'achievement_key') {
        if (typeof value === 'string' && /^[A-Za-z0-9:]{1,64}$/.test(value)) {
          event[field] = value;
        }
      } else if (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= 0 &&
        value <= 1_000_000
      ) {
        event[field] = value;
      }
    }

    try {
      void fetch('/_telemetry', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Telemetry must not interfere with the action that emitted the event.
    }
  }
}
