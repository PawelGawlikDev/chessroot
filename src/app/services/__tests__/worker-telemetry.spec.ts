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
});
