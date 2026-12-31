import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ANALYTICS_PRODUCTION, AnalyticsService } from '../analytics.service';

describe('AnalyticsService', () => {
  let existingDataLayer: typeof window.dataLayer;

  beforeEach(() => {
    existingDataLayer = window.dataLayer;
    window.history.replaceState({}, '', '/');
    window.dataLayer = undefined;
    document
      .querySelectorAll('script[src*="googletagmanager.com"]')
      .forEach((script) => script.remove());
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
    window.dataLayer = existingDataLayer;
    document
      .querySelectorAll('script[src*="googletagmanager.com"]')
      .forEach((script) => script.remove());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs analytics payloads on localhost without loading GTM', () => {
    const service = TestBed.inject(AnalyticsService);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    service.initialize();
    service.track('test_event', { source: 'unit_test' });

    expect(window.dataLayer).toBeUndefined();
    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
    expect(debug).toHaveBeenCalledWith('[Analytics]', {
      event: 'test_event',
      source: 'unit_test',
    });
  });

  it('does not load GTM or push events outside production, even when explicitly enabled', () => {
    window.history.replaceState({}, '', '/?gtm_debug=1');
    const service = TestBed.inject(AnalyticsService);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    service.initialize();
    service.track('test_event', { source: 'non_production' });

    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
    expect(window.dataLayer).toBeUndefined();
    expect(debug).toHaveBeenCalledWith('[Analytics]', {
      event: 'test_event',
      source: 'non_production',
    });
  });

  it('does not enable localhost GTM for other query parameter values', () => {
    window.history.replaceState({}, '', '/?gtm_debug=true');
    const service = TestBed.inject(AnalyticsService);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    service.initialize();
    service.track('test_event');

    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
    expect(window.dataLayer).toBeUndefined();
    expect(debug).toHaveBeenCalled();
  });

  it('mirrors only allowlisted production events to the same-origin telemetry endpoint', () => {
    TestBed.overrideProvider(ANALYTICS_PRODUCTION, { useValue: true });
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = TestBed.inject(AnalyticsService);

    service.track('page_view', {
      page_path: '/achievements?username=private#results',
      username: 'private',
    });

    expect(window.dataLayer?.at(-1)).toEqual({
      event: 'page_view',
      page_path: '/achievements?username=private#results',
      username: 'private',
    });
    expect(fetchMock).toHaveBeenCalledWith('/_telemetry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'page_view', page_path: '/achievements' }),
      keepalive: true,
    });
  });

  it('does not send telemetry or load GTM outside production', () => {
    TestBed.overrideProvider(ANALYTICS_PRODUCTION, { useValue: false });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const service = TestBed.inject(AnalyticsService);

    service.initialize();
    service.track('lichess_login_started');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.dataLayer).toBeUndefined();
    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
  });

  it('sends allowlisted games and engine taxonomy to first-party telemetry without unsafe fields', () => {
    TestBed.overrideProvider(ANALYTICS_PRODUCTION, { useValue: true });
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = TestBed.inject(AnalyticsService);

    service.track('games_fetch', {
      source: 'insights',
      phase: 'completed',
      platform: 'lichess',
      game_count: 7,
      username: 'private',
    });
    service.track('engine_analysis', { phase: 'stopped', search_mode: 'depth', fen: 'private' });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/_telemetry',
      expect.objectContaining({
        body: JSON.stringify({
          event: 'games_fetch',
          source: 'insights',
          phase: 'completed',
          platform: 'lichess',
          game_count: 7,
        }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/_telemetry',
      expect.objectContaining({
        body: JSON.stringify({
          event: 'engine_analysis',
          phase: 'stopped',
          search_mode: 'depth',
        }),
      }),
    );
    expect(window.dataLayer?.slice(-2)).toEqual([
      {
        event: 'games_fetch',
        source: 'insights',
        phase: 'completed',
        platform: 'lichess',
        game_count: 7,
        username: 'private',
      },
      { event: 'engine_analysis', phase: 'stopped', search_mode: 'depth', fen: 'private' },
    ]);
  });

  it('ignores telemetry transport failures', () => {
    TestBed.overrideProvider(ANALYTICS_PRODUCTION, { useValue: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const service = TestBed.inject(AnalyticsService);

    expect(() => service.track('lichess_logout')).not.toThrow();
    expect(window.dataLayer?.at(-1)).toEqual({ event: 'lichess_logout' });
  });
});
