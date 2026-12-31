// @ts-nocheck
const SENTRY_TUNNEL_PATH = '/_sentry';
const SENTRY_INGEST_URL =
  'https://o4512125933977600.ingest.de.sentry.io/api/4512193809416272/envelope/';
const SENTRY_PUBLIC_KEY = '233a91f6b7eaa12f742ee61b87e71d9e';
const TELEMETRY_PATH = '/_telemetry';
const MAX_TELEMETRY_BYTES = 2048;

const TELEMETRY_FIELDS: Record<string, readonly string[]> = {
  page_view: ['page_path'],
  lichess_login_started: [],
  lichess_logout: [],
  explorer_engine_enabled: [],
  games_fetch: ['source', 'phase', 'platform', 'game_count', 'analyzed_count', 'unlocked_count'],
  engine_analysis: ['phase', 'search_mode'],
  achievement_unlocked: ['achievement_key'],
};

const SAFE_PAGE_PATHS = new Set(['/', '/achievements', '/tools', '/explorer', 'other']);
const SAFE_ACHIEVEMENT_KEYS = new Set([
  'castleAfterMove40',
  'pawnCheckmate',
  'g5mate',
  'enPassantCheckmate',
  'castleKingsideWithCheckmate',
  'castleQueensideWithCheckmate',
  'checkmateWithKing',
  'promoteToBishopCheckmate',
  'promoteToKnightCheckmate',
  'promotePawnBeforeMoveNumber',
  'smotheredMate',
  'smotheredPorkMate',
  'blockCheckWithCheckmate',
  'royalFamilyFork',
  'noCapturesBeforeMoveNumber',
  'rosenTrap',
  'castleFork',
  'avoidTheFlagCheckmate',
  'checkmateWithTenthSecondLeft',
  'consecutiveCapturesSameSquare',
  'ohNoMyQueen',
  'lefongTrap',
  'flagOpponentWhoHadMateInOne',
  'pawnStormOpening',
  'quadrupledPawns',
  'pawnCube',
  'pawnCubeCenter',
  'pawnX',
  'pawnDiamond',
  'pawnDiamondSolid',
  'doublePawnDiamond',
  'knightCube',
  'knightRectangle',
  'connectEightOnRank',
  'connectEightOnRank:4',
  'connectEightOnRank:5',
  'connectEightOnRank:6',
  'connectEightOnRank:7',
  'sixPawnsInTheSameFile',
  'connectDiagonally',
  'connectDiagonally:5',
  'connectDiagonally:6',
  'stalemateTricks',
  'bishopAndKnightMate',
  'twoBishopMate',
  'fourKnightMate',
  'fourKnightCubeMate',
  'sixKnightRectangleMate',
  'winInsufficientMaterial',
  'clutchPawn',
  'doubleCheckCheckmate',
  'monaLisaCheckmate',
  'checkmateAtMoveNumber:2',
  'checkmateAtMoveNumber:3',
  'checkmateAtMoveNumber:4',
]);

function noContent(status: number): Response {
  return new Response(null, { status });
}

async function readBoundedBody(request: Request): Promise<string | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TELEMETRY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function validateTelemetry(value: unknown): Record<string, string | number> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (typeof payload.event !== 'string') return null;

  const allowedFields = TELEMETRY_FIELDS[payload.event];
  if (!allowedFields) return null;
  if (
    (payload.event === 'games_fetch' &&
      (!('source' in payload) || !('phase' in payload) || !('platform' in payload))) ||
    (payload.event === 'engine_analysis' && !('phase' in payload))
  ) {
    return null;
  }
  const keys = Object.keys(payload);
  if (keys.some((key) => key !== 'event' && !allowedFields.includes(key))) return null;

  const result: Record<string, string | number> = { event: payload.event };
  for (const field of allowedFields) {
    if (!(field in payload)) continue;
    const fieldValue = payload[field];
    if (field === 'source') {
      if (fieldValue !== 'explorer' && fieldValue !== 'achievements' && fieldValue !== 'insights') {
        return null;
      }
      result[field] = fieldValue;
    } else if (field === 'phase') {
      if (
        (payload.event === 'games_fetch' &&
          fieldValue !== 'started' &&
          fieldValue !== 'completed') ||
        (payload.event === 'engine_analysis' &&
          fieldValue !== 'started' &&
          fieldValue !== 'stopped')
      ) {
        return null;
      }
      result[field] = fieldValue;
    } else if (field === 'platform') {
      if (fieldValue !== 'lichess' && fieldValue !== 'chess.com') return null;
      result[field] = fieldValue;
    } else if (field === 'page_path') {
      if (typeof fieldValue !== 'string' || !SAFE_PAGE_PATHS.has(fieldValue)) return null;
      result[field] = fieldValue;
    } else if (field === 'search_mode') {
      if (fieldValue !== 'depth' && fieldValue !== 'time') return null;
      result[field] = fieldValue;
    } else if (field === 'achievement_key') {
      if (typeof fieldValue !== 'string' || !SAFE_ACHIEVEMENT_KEYS.has(fieldValue)) return null;
      result[field] = fieldValue;
    } else {
      if (
        typeof fieldValue !== 'number' ||
        !Number.isSafeInteger(fieldValue) ||
        fieldValue < 0 ||
        fieldValue > 1_000_000
      ) {
        return null;
      }
      result[field] = fieldValue;
    }
  }

  return result;
}

async function handleTelemetry(request: Request): Promise<Response> {
  if (request.method !== 'POST') return noContent(405);
  if (
    request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !==
    'application/json'
  ) {
    return noContent(415);
  }

  const body = await readBoundedBody(request);
  if (body === null) return noContent(413);

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return noContent(400);
  }

  const event = validateTelemetry(value);
  if (!event) return noContent(400);

  console.log('analytics_event', event);
  return noContent(204);
}

export default {
  async fetch(request: Request, env: { ASSETS: Fetcher; ENVIRONMENT?: string }): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === TELEMETRY_PATH && env.ENVIRONMENT === 'production') {
      return handleTelemetry(request);
    }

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
