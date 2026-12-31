// @ts-nocheck
const SENTRY_TUNNEL_PATH = '/_sentry';
const SENTRY_INGEST_URL =
  'https://o4512125933977600.ingest.de.sentry.io/api/4512193809416272/envelope/';
const SENTRY_PUBLIC_KEY = '233a91f6b7eaa12f742ee61b87e71d9e';

export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === SENTRY_TUNNEL_PATH) {
      if (request.method !== 'POST') {
        return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
      }

      if (
        request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !==
          'application/x-sentry-envelope' ||
        url.searchParams.get('sentry_version') !== '7' ||
        url.searchParams.get('sentry_key') !== SENTRY_PUBLIC_KEY
      ) {
        return new Response('Bad request', { status: 400 });
      }

      const upstreamUrl = new URL(SENTRY_INGEST_URL);
      for (const key of ['sentry_version', 'sentry_key', 'sentry_client']) {
        const value = url.searchParams.get(key);
        if (value !== null) upstreamUrl.searchParams.set(key, value);
      }

      const headers = new Headers({
        'content-type': 'application/x-sentry-envelope',
      });
      const client = url.searchParams.get('sentry_client');
      if (client) headers.set('sentry-client', client);

      return fetch(upstreamUrl, {
        method: 'POST',
        headers,
        body: request.body,
      });
    }

    return env.ASSETS.fetch(request);
  },
};
