import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AnalyticsService } from '../analytics.service';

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

  it('loads GTM and pushes custom events on localhost when explicitly enabled', () => {
    window.history.replaceState({}, '', '/?gtm_debug=1');
    const service = TestBed.inject(AnalyticsService);

    service.initialize();
    service.track('test_event', { source: 'localhost_opt_in' });

    expect(
      document.querySelector<HTMLScriptElement>('script[src*="googletagmanager.com"]')?.src,
    ).toBe('https://www.googletagmanager.com/gtm.js?id=GTM-M8VFHJ7B');
    expect(window.dataLayer).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'gtm.js' }),
        { event: 'test_event', source: 'localhost_opt_in' },
      ]),
    );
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
});
