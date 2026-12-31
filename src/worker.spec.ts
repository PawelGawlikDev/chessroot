import worker from '../worker';

const publicKey = '233a91f6b7eaa12f742ee61b87e71d9e';
const envelopeHeaders = { 'content-type': 'application/x-sentry-envelope' };
const assets = { fetch: vi.fn() };

describe('Sentry tunnel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    assets.fetch.mockReset();
  });

  it('forwards valid Sentry envelopes only to the configured project endpoint', async () => {
    const upstreamResponse = new Response('accepted', { status: 200 });
    const upstreamFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upstreamResponse);
    const request = new Request(
      `https://chess.example/_sentry?sentry_version=7&sentry_key=${publicKey}&sentry_client=browser%2F1&other=ignored`,
      { method: 'POST', headers: envelopeHeaders, body: '{"event_id":"test"}' },
    );

    const response = await worker.fetch(request, { ASSETS: assets });

    expect(response).toBe(upstreamResponse);
    expect(upstreamFetch).toHaveBeenCalledOnce();
    const [target, init] = upstreamFetch.mock.calls[0];
    expect(String(target)).toBe(
      'https://o4512125933977600.ingest.de.sentry.io/api/4512193809416272/envelope/?sentry_version=7&sentry_key=233a91f6b7eaa12f742ee61b87e71d9e&sentry_client=browser%2F1',
    );
    expect(init?.method).toBe('POST');
    const forwardedHeaders = new Headers(init?.headers);
    expect(forwardedHeaders.get('content-type')).toBe('application/x-sentry-envelope');
    expect(forwardedHeaders.get('sentry-client')).toBe('browser/1');
    expect(await new Response(init?.body).text()).toBe('{"event_id":"test"}');
  });

  it('rejects non-POST requests to the tunnel', async () => {
    const response = await worker.fetch(new Request('https://chess.example/_sentry'), {
      ASSETS: assets,
    });

    expect(response.status).toBe(405);
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it('rejects requests that are not valid for the configured Sentry project', async () => {
    const response = await worker.fetch(
      new Request('https://chess.example/_sentry?sentry_version=7&sentry_key=wrong', {
        method: 'POST',
        headers: envelopeHeaders,
        body: 'payload',
      }),
      { ASSETS: assets },
    );

    expect(response.status).toBe(400);
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it('passes unrelated paths through to static assets', async () => {
    const assetResponse = new Response('app');
    assets.fetch.mockResolvedValue(assetResponse);

    const response = await worker.fetch(new Request('https://chess.example/'), {
      ASSETS: assets,
    });

    expect(response).toBe(assetResponse);
    expect(assets.fetch).toHaveBeenCalledOnce();
  });
});
