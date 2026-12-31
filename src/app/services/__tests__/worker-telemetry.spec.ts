import worker from '../../../../worker';

type AssetFetcher = { fetch(request: Request): Promise<Response> };
const assets = { fetch: vi.fn() } as unknown as AssetFetcher;
const environment = { ASSETS: assets, ENVIRONMENT: 'production' };

function request(body: string, options: { method?: string; contentType?: string } = {}): Request {
  return new Request('https://chessroot.org/_telemetry', {
    method: options.method ?? 'POST',
    headers: options.contentType ? { 'content-type': options.contentType } : undefined,
    body: options.method === 'GET' ? undefined : body,
  });
}

describe('Worker telemetry endpoint', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('accepts and logs only a structured allowlisted event', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const response = await worker.fetch(
      request(
        JSON.stringify({
          event: 'games_fetch',
          source: 'explorer',
          phase: 'completed',
          platform: 'lichess',
          game_count: 21,
          analyzed_count: 18,
        }),
        { contentType: 'application/json; charset=utf-8' },
      ),
      environment,
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(log).toHaveBeenCalledWith('analytics_event', {
      event: 'games_fetch',
      source: 'explorer',
      phase: 'completed',
      platform: 'lichess',
      game_count: 21,
      analyzed_count: 18,
    });
  });

  it.each(['explorer', 'achievements', 'insights'])(
    'accepts games_fetch for the %s source',
    async (source) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const response = await worker.fetch(
        request(
          JSON.stringify({ event: 'games_fetch', source, phase: 'started', platform: 'lichess' }),
          { contentType: 'application/json' },
        ),
        environment,
      );

      expect(response.status).toBe(204);
      expect(log).toHaveBeenCalledWith('analytics_event', {
        event: 'games_fetch',
        source,
        phase: 'started',
        platform: 'lichess',
      });
    },
  );

  it.each(['started', 'stopped'])('accepts engine_analysis phase %s', async (phase) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const response = await worker.fetch(
      request(JSON.stringify({ event: 'engine_analysis', phase, search_mode: 'depth' }), {
        contentType: 'application/json',
      }),
      environment,
    );

    expect(response.status).toBe(204);
    expect(log).toHaveBeenCalledWith('analytics_event', {
      event: 'engine_analysis',
      phase,
      search_mode: 'depth',
    });
  });

  it.each([
    ['wrong method', request('', { method: 'GET' }), 405],
    ['wrong content type', request('{}', { contentType: 'text/plain' }), 415],
    ['invalid JSON', request('{', { contentType: 'application/json' }), 400],
    [
      'unknown event',
      request('{"event":"custom_event"}', { contentType: 'application/json' }),
      400,
    ],
    [
      'unapproved field',
      request('{"event":"lichess_logout","username":"private"}', {
        contentType: 'application/json',
      }),
      400,
    ],
    [
      'invalid parameter value',
      request('{"event":"engine_analysis","phase":"started","search_mode":"private"}', {
        contentType: 'application/json',
      }),
      400,
    ],
    [
      'unapproved games fetch source',
      request('{"event":"games_fetch","source":"private","phase":"started"}', {
        contentType: 'application/json',
      }),
      400,
    ],
    [
      'invalid engine analysis phase',
      request('{"event":"engine_analysis","phase":"completed"}', {
        contentType: 'application/json',
      }),
      400,
    ],
    [
      'username in telemetry',
      request(
        '{"event":"games_fetch","source":"insights","phase":"started","username":"private"}',
        { contentType: 'application/json' },
      ),
      400,
    ],
    [
      'oversized body',
      request(JSON.stringify({ event: 'lichess_logout', extra: 'x'.repeat(2048) }), {
        contentType: 'application/json',
      }),
      413,
    ],
  ])('rejects %s without logging', async (_label, telemetryRequest, status) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const response = await worker.fetch(telemetryRequest, environment);

    expect(response.status).toBe(status);
    expect(await response.text()).toBe('');
    expect(log).not.toHaveBeenCalled();
  });

  it('does not expose the endpoint in the development Worker', async () => {
    const fallback = new Response('asset');
    const developmentWorker = {
      ...environment,
      ENVIRONMENT: 'development',
      ASSETS: { fetch: vi.fn().mockResolvedValue(fallback) } as unknown as AssetFetcher,
    };

    const response = await worker.fetch(
      request('{"event":"lichess_logout"}', { contentType: 'application/json' }),
      developmentWorker,
    );

    expect(response).toBe(fallback);
  });

  it('forwards SDK tunnel envelopes to the fixed Sentry endpoint', async () => {
    const envelope =
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://233a91f6b7eaa12f742ee61b87e71d9e@o4512125933977600.ingest.de.sentry.io/4512193809416272"}\n{"type":"event"}\n{}';
    const upstreamResponse = new Response('accepted', { status: 200 });
    let forwardedBody: Uint8Array | undefined;
    const upstreamFetch = vi.fn(async (_url: URL, init: RequestInit) => {
      forwardedBody = new Uint8Array(await new Response(init.body).arrayBuffer());
      return upstreamResponse;
    });
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://chessroot.org/_sentry', {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelope,
      }),
      environment,
    );

    expect(response).toBe(upstreamResponse);
    expect(upstreamFetch).toHaveBeenCalledOnce();
    const [upstreamUrl, init] = upstreamFetch.mock.calls[0];
    expect(upstreamUrl.toString()).toBe(
      'https://o4512125933977600.ingest.de.sentry.io/api/4512193809416272/envelope/?sentry_version=7&sentry_key=233a91f6b7eaa12f742ee61b87e71d9e',
    );
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/x-sentry-envelope');
    expect(init.body).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(forwardedBody)).toBe(envelope);
    expect(new URL(upstreamUrl).searchParams.has('sentry_key')).toBe(true);
  });

  it('rejects non-envelope Sentry tunnel requests without forwarding', async () => {
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://chessroot.org/_sentry?sentry_version=7&sentry_key=invalid', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      environment,
    );

    expect(response.status).toBe(400);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed envelope header', 'not-json\n{"type":"event"}\n{}'],
    [
      'mismatched DSN',
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://attacker@example.com/1"}\n{"type":"event"}\n{}',
    ],
  ])('rejects %s without forwarding', async (_label, envelope) => {
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://chessroot.org/_sentry', {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelope,
      }),
      environment,
    );

    expect(response.status).toBe(400);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('rejects oversized Sentry envelopes without forwarding', async () => {
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);
    const envelope =
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://233a91f6b7eaa12f742ee61b87e71d9e@o4512125933977600.ingest.de.sentry.io/4512193809416272"}\n' +
      'x'.repeat(1024 * 1024);

    const response = await worker.fetch(
      new Request('https://chessroot.org/_sentry', {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelope,
      }),
      environment,
    );

    expect(response.status).toBe(413);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('forwards arbitrary binary attachment bytes unchanged', async () => {
    const header =
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://233a91f6b7eaa12f742ee61b87e71d9e@o4512125933977600.ingest.de.sentry.io/4512193809416272"}\n';
    const headerBytes = new TextEncoder().encode(header);
    const envelopeBytes = new Uint8Array([...headerBytes, 0x00, 0xff, 0xc3, 0x28, 0x80]);
    const upstreamFetch = vi.fn(async (_url: URL, init: RequestInit) => {
      const received = new Uint8Array(await new Response(init.body).arrayBuffer());
      expect(received).toEqual(envelopeBytes);
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://chessroot.org/_sentry', {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelopeBytes,
      }),
      environment,
    );

    expect(response.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledOnce();
  });

  it('forwards a chunked no-Content-Length SDK envelope with exact binary bytes', async () => {
    const header =
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://233a91f6b7eaa12f742ee61b87e71d9e@o4512125933977600.ingest.de.sentry.io/4512193809416272"}\n';
    const headerBytes = new TextEncoder().encode(header);
    const envelopeBytes = new Uint8Array([...headerBytes, 0x00, 0xff, 0xc3, 0x28, 0x80]);
    const chunks = [
      envelopeBytes.slice(0, 40),
      envelopeBytes.slice(40, headerBytes.length),
      envelopeBytes.slice(headerBytes.length),
    ];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const upstreamFetch = vi.fn(async (_url: URL, init: RequestInit) => {
      const received = new Uint8Array(await new Response(init.body).arrayBuffer());
      expect(received).toEqual(envelopeBytes);
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', upstreamFetch);

    const request = new Request('https://chessroot.org/_sentry', {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope' },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(request.headers.has('content-length')).toBe(false);

    const response = await worker.fetch(request, environment);

    expect(response.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledOnce();
  });

  it('rejects a chunked oversized no-Content-Length envelope without forwarding', async () => {
    const header =
      '{"event_id":"0123456789abcdef0123456789abcdef","dsn":"https://233a91f6b7eaa12f742ee61b87e71d9e@o4512125933977600.ingest.de.sentry.io/4512193809416272"}\n';
    const headerBytes = new TextEncoder().encode(header);
    const attachmentChunk = new Uint8Array(256 * 1024).fill(0xff);
    const chunks = [
      headerBytes,
      attachmentChunk,
      attachmentChunk,
      attachmentChunk,
      attachmentChunk,
      attachmentChunk,
    ];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);

    const request = new Request('https://chessroot.org/_sentry', {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope' },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(request.headers.has('content-length')).toBe(false);

    const response = await worker.fetch(request, environment);

    expect(response.status).toBe(413);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });
});
