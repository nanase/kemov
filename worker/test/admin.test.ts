import { env } from 'cloudflare:test';

import type { CertsCache } from '../src/lib/access';
import { handleAdminRequest } from '../src/admin';
import { accessToken, certsFetch, signedAccessToken } from './access-token';
import { clearEverything } from './reset-db';
import { SAVE_FAILED } from '../src/lib/refusal';

/** Routing and the Access and ADMIN_EMAILS checks in front of it; what an authorized caller can do is #144's own scope. */

const AUD = 'test-access-aud';
// wrangler.toml's own ACCESS_TEAM_DOMAIN, which cloudflare:test's env already carries as a real [vars] entry.
const TEAM = 'nanase.cloudflareaccess.com';
const NOW_SECONDS = Math.floor(Date.now() / 1000);
// What ADMIN_EMAILS holds in every test that is not about the list itself: the address validPayload names.
const ADMIN_EMAILS = 'admin@example.com';

const validPayload = (overrides: Record<string, unknown> = {}) => ({
  aud: AUD,
  email: 'admin@example.com',
  iss: `https://${TEAM}`,
  exp: NOW_SECONDS + 3600,
  ...overrides,
});

// aud/teamDomain are typed as string on Env, same as every other secret or
// var in it, but an unregistered one is undefined at runtime - see the
// comment on Env.ACCESS_AUD. Required parameters rather than ones defaulting
// to AUD/TEAM: a default is skipped only when the caller omits the argument,
// not when it passes undefined explicitly, so a default here would have
// silently swallowed the tests that need a real undefined.
//
// fetchImpl defaults to undefined, which handleAdminRequest forwards
// straight through to verifyAccess's own default (the global fetch) - a test
// that reaches the key fetch passes one of its own instead, paired with a
// certsCache of its own: verifyAccess's own default cache is shared by every
// call that omits one, and every test here signs its own key pair, so a
// second test sharing the first test's cached (and now wrong) key would fail
// to verify a signature that is actually valid.
function request(
  path: string,
  token: string | null,
  aud: string | undefined,
  teamDomain: string | undefined = TEAM,
  fetchImpl?: typeof fetch,
  assets?: Fetcher,
  method?: string,
) {
  const init: RequestInit = { method };

  if (token !== null) init.headers = { 'Cf-Access-Jwt-Assertion': token };

  return handleAdminRequest(
    new Request(`https://kemov.nanase.cc${path}`, init),
    { ...env, ACCESS_AUD: aud, ACCESS_TEAM_DOMAIN: teamDomain, ADMIN_EMAILS } as typeof env,
    undefined,
    fetchImpl,
    fetchImpl === undefined ? undefined : (new Map() as CertsCache),
    assets,
  );
}

/** A fake `ASSETS` that answers `path` with `status`/`body`, and 404 for anything else - the same shape pages.test.ts's own uses. */
function fakeAssets(pages: Readonly<Record<string, { status: number; body: string }>>): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      const page = pages[path];

      if (page === undefined) return new Response('not found', { status: 404 });

      return new Response(page.body, { status: page.status });
    },
  } as unknown as Fetcher;
}

describe('handleAdminRequest', () => {
  test('answers /admin/api/me with the email Access identified', async () => {
    const { token, certs } = await signedAccessToken(validPayload());

    const response = await request('/admin/api/me', token, AUD, TEAM, certsFetch(certs));

    expect(response.status).toEqual(200);
    expect(await response.json()).toEqual({ email: 'admin@example.com' });
  });

  test('refuses a method other than GET on /admin/api/me with 405 and Allow: GET', async () => {
    const { token, certs } = await signedAccessToken(validPayload());
    const response = await handleAdminRequest(
      new Request('https://kemov.nanase.cc/admin/api/me', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': token, 'Sec-Fetch-Site': 'same-origin' },
      }),
      { ...env, ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: TEAM, ADMIN_EMAILS } as typeof env,
      undefined,
      certsFetch(certs),
      new Map() as CertsCache,
    );

    expect(response.status).toEqual(405);
    expect(response.headers.get('Allow')).toEqual('GET');
    // #291: nothing the screen does asks this, so the sentence is a general one.
    expect(await response.json()).toEqual({ error: '処理に失敗しました', detail: 'POST is not allowed here' });
  });

  test('refuses a request with no Access token', async () => {
    expect((await request('/admin/api/me', null, AUD)).status).toEqual(401);
  });

  test('refuses a header that is not a JWT', async () => {
    expect((await request('/admin/api/me', 'not-a-jwt', AUD)).status).toEqual(401);
  });

  test('refuses an aud that does not match', async () => {
    const token = accessToken(validPayload({ aud: 'other-aud' }));

    expect((await request('/admin/api/me', token, AUD)).status).toEqual(401);
  });

  test('refuses every /admin/api/* request when ACCESS_AUD is not registered', async () => {
    const token = accessToken(validPayload());

    expect((await request('/admin/api/me', token, undefined)).status).toEqual(401);
  });

  test('refuses every /admin/api/* request when ACCESS_TEAM_DOMAIN is not registered', async () => {
    const token = accessToken(validPayload());

    expect((await request('/admin/api/me', token, AUD, undefined)).status).toEqual(401);
  });

  test('answers 404 for an /admin/api path that does not exist', async () => {
    const { token, certs } = await signedAccessToken(validPayload());

    const response = await request('/admin/api/nothing', token, AUD, TEAM, certsFetch(certs));

    expect(response.status).toEqual(404);
    expect(await response.json()).toEqual({ error: '処理に失敗しました', detail: 'no endpoint at /admin/api/nothing' });
  });

  // Not part of /admin/api, so there is nothing to authorize - these answer
  // the admin page without a token, the same as any other path under here.
  test('answers the admin page for /admin paths outside /admin/api, without a token', async () => {
    const assets = fakeAssets({ '/admin/': { status: 200, body: '<!doctype html><title>けもV 管理</title>' } });

    for (const path of ['/admin', '/admin/', '/admin/footprints', '/admin/publish/nope']) {
      const response = await request(path, null, AUD, TEAM, undefined, assets);

      expect(response.status).toEqual(200);
      expect(await response.text()).toContain('けもV 管理');
    }
  });

  test('answers the admin page from ASSETS whatever the path, not a per-page file', async () => {
    const assets = fakeAssets({ '/admin/other-page.html': { status: 200, body: 'wrong file' } });

    expect((await request('/admin/footprints', null, AUD, TEAM, undefined, assets)).status).toEqual(404);
  });

  test('answers 405 for a method other than GET/HEAD outside /admin/api', async () => {
    const assets = fakeAssets({ '/admin/': { status: 200, body: '<!doctype html>' } });
    const response = await request('/admin/footprints', null, AUD, TEAM, undefined, assets, 'POST');

    expect(response.status).toEqual(405);
    expect(response.headers.get('Allow')).toEqual('GET, HEAD');
  });
});

describe('ADMIN_EMAILS', () => {
  /** `/admin/api/me` with a validly signed token for `email`, against an env whose ADMIN_EMAILS is `adminEmails`. */
  async function me(email: string, adminEmails: string | undefined, path = '/admin/api/me'): Promise<Response> {
    const { token, certs } = await signedAccessToken(validPayload({ email }));

    return handleAdminRequest(
      new Request(`https://kemov.nanase.cc${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      { ...env, ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: TEAM, ADMIN_EMAILS: adminEmails } as typeof env,
      undefined,
      certsFetch(certs),
      new Map() as CertsCache,
    );
  }

  test('lets an address on the list through', async () => {
    const response = await me('admin@example.com', 'other@example.com,admin@example.com');

    expect(response.status).toEqual(200);
    expect(await response.json()).toEqual({ email: 'admin@example.com' });
  });

  test('ignores case, spaces around an address, and empty entries in the list', async () => {
    expect((await me('Admin@Example.com', ' ,other@example.com , ADMIN@example.com ,')).status).toEqual(200);
  });

  test('refuses a validly signed token for an address that is not on the list with 401', async () => {
    const response = await me('stranger@example.com', 'admin@example.com');

    expect(response.status).toEqual(401);
    expect(await response.json()).toEqual({
      error: 'ログインを確認できませんでした',
      detail: 'not authorized by Cloudflare Access',
    });
  });

  test('does not take a longer address that merely contains a listed one', async () => {
    expect((await me('xadmin@example.com', 'admin@example.com')).status).toEqual(401);
    expect((await me('admin@example.com.evil.test', 'admin@example.com')).status).toEqual(401);
  });

  test('refuses everyone when ADMIN_EMAILS is not registered', async () => {
    expect((await me('admin@example.com', undefined)).status).toEqual(401);
  });

  test('refuses everyone when ADMIN_EMAILS is empty or only separators', async () => {
    expect((await me('admin@example.com', '')).status).toEqual(401);
    expect((await me('admin@example.com', ' , ,')).status).toEqual(401);
  });

  test('refuses an address that is not on the list on a route that does not exist, too', async () => {
    expect((await me('stranger@example.com', 'admin@example.com', '/admin/api/nothing')).status).toEqual(401);
  });

  // The list is checked before the same-origin check, so a write from an address that is not on it is a 401, not a 403.
  test('refuses a write from an address that is not on the list with 401, not 403', async () => {
    const { token, certs } = await signedAccessToken(validPayload({ email: 'stranger@example.com' }));
    const response = await handleAdminRequest(
      new Request('https://kemov.nanase.cc/admin/api/footprints/events', {
        method: 'POST',
        headers: {
          'Cf-Access-Jwt-Assertion': token,
          'Sec-Fetch-Site': 'same-origin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      { ...env, ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: TEAM, ADMIN_EMAILS } as typeof env,
      undefined,
      certsFetch(certs),
      new Map() as CertsCache,
    );

    expect(response.status).toEqual(401);
  });
});

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const { token, certs } = await signedAccessToken(validPayload());

  return handleAdminRequest(
    new Request(`https://kemov.nanase.cc${path}`, {
      ...init,
      // A browser sends this on every request the admin page makes itself.
      headers: { 'Sec-Fetch-Site': 'same-origin', ...init.headers, 'Cf-Access-Jwt-Assertion': token },
    }),
    { ...env, ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: TEAM, ADMIN_EMAILS } as typeof env,
    undefined,
    certsFetch(certs),
    new Map() as CertsCache,
  );
}

describe('writes to /admin/api', () => {
  const jsonPost = (headers: Record<string, string>) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({}),
  });
  // `call` adds Sec-Fetch-Site itself; these tests need to control both headers, so they send their own.
  async function send(init: RequestInit, path = '/admin/api/footprints/events'): Promise<Response> {
    const { token, certs } = await signedAccessToken(validPayload());

    return handleAdminRequest(
      new Request(`https://kemov.nanase.cc${path}`, {
        ...init,
        headers: { ...init.headers, 'Cf-Access-Jwt-Assertion': token },
      }),
      { ...env, ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: TEAM, ADMIN_EMAILS } as typeof env,
      undefined,
      certsFetch(certs),
      new Map() as CertsCache,
    );
  }

  test('refuses a POST from another origin with 403', async () => {
    const response = await send(jsonPost({ Origin: 'https://example.com' }));

    expect(response.status).toEqual(403);
  });

  test('refuses a POST marked cross-site with 403, whatever Origin says', async () => {
    const response = await send(jsonPost({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://kemov.nanase.cc' }));

    expect(response.status).toEqual(403);
  });

  test('refuses a POST with neither Sec-Fetch-Site nor Origin with 403', async () => {
    expect((await send(jsonPost({}))).status).toEqual(403);
  });

  test('refuses a body-less POST from another origin with 403', async () => {
    const response = await send(
      { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } },
      '/admin/api/collect-tasks/channel_stats/UCaaa/retry',
    );

    expect(response.status).toEqual(403);
  });

  test('lets a POST through when Sec-Fetch-Site is same-origin', async () => {
    const response = await send(jsonPost({ 'Sec-Fetch-Site': 'same-origin' }));

    expect(response.status).not.toEqual(403);
  });

  test('lets a POST through when Sec-Fetch-Site is absent and Origin is this origin', async () => {
    const response = await send(jsonPost({ Origin: 'https://kemov.nanase.cc' }));

    expect(response.status).not.toEqual(403);
  });

  test('lets a GET through whatever the headers say', async () => {
    const response = await send({
      method: 'GET',
      headers: { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://example.com' },
    });

    expect(response.status).toEqual(200);
  });

  test('refuses a body that is not application/json with 415', async () => {
    const response = await call('/admin/api/footprints/events', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });

    expect(response.status).toEqual(415);
  });

  test('accepts application/json with parameters', async () => {
    const response = await call('/admin/api/footprints/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: '{}',
    });

    expect(response.status).not.toEqual(415);
  });

  test('refuses a body over 1 MiB with 413', async () => {
    const response = await call('/admin/api/footprints/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ memo: 'a'.repeat(1024 * 1024) }),
    });

    expect(response.status).toEqual(413);
  });

  test('refuses an oversize body whose Content-Length is missing, by counting what it reads', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    const response = await call('/admin/api/footprints/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);

    expect(response.status).toEqual(413);
  });
});

const put = (path: string, body: unknown) =>
  call(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// What each footprints route actually does is footprints.test.ts and
// footprints-publish.test.ts's job. This only checks that a path and a
// method reach the function that owns them.
describe('handleAdminRequest routing to footprints', () => {
  beforeEach(clearEverything);

  const minimalEventBody = {
    datePrecision: 'day',
    startDate: '2025-01-01',
    startsAt: null,
    endDate: null,
    kind: 'other',
    emphasized: false,
    title: 'x',
    place: null,
    supplement: null,
    videoId: null,
    memo: null,
    channelIds: [],
    sources: [],
  };

  const post = (path: string, body: unknown) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('routes GET and POST /admin/api/footprints/events', async () => {
    expect((await call('/admin/api/footprints/events')).status).toEqual(200);

    const created = await post('/admin/api/footprints/events', minimalEventBody);

    expect(created.status).toEqual(201);

    const wrongMethod = await call('/admin/api/footprints/events', { method: 'DELETE' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET, POST');
  });

  test('routes GET, PUT and DELETE /admin/api/footprints/events/:eventId', async () => {
    const created = await post('/admin/api/footprints/events', minimalEventBody);
    const { event } = (await created.json()) as { event: { eventId: number } };

    expect((await call(`/admin/api/footprints/events/${event.eventId}`)).status).toEqual(200);

    const updated = await put(`/admin/api/footprints/events/${event.eventId}`, minimalEventBody);

    expect(updated.status).toEqual(200);

    const deleted = await call(`/admin/api/footprints/events/${event.eventId}`, { method: 'DELETE' });

    expect(deleted.status).toEqual(200);
  });

  // #309: a DELETE sends the version it read in its query, having no body.
  test('holds DELETE /admin/api/footprints/events/:eventId to the version in its query', async () => {
    const created = await post('/admin/api/footprints/events', minimalEventBody);
    const { event } = (await created.json()) as { event: { eventId: number; version: number } };
    const path = `/admin/api/footprints/events/${event.eventId}`;

    await put(path, { ...minimalEventBody, version: event.version });

    expect((await call(`${path}?version=abc`, { method: 'DELETE' })).status).toEqual(400);
    expect((await call(`${path}?version=${event.version}`, { method: 'DELETE' })).status).toEqual(409);
    expect((await call(`${path}?version=${event.version + 1}`, { method: 'DELETE' })).status).toEqual(200);
  });

  test('answers 404 for a non-numeric event id', async () => {
    expect((await call('/admin/api/footprints/events/not-a-number')).status).toEqual(404);
  });

  test('answers 404 for an event id outside the safe integer range', async () => {
    expect((await call('/admin/api/footprints/events/99999999999999999999')).status).toEqual(404);
  });

  test('routes POST .../publish and .../withdraw', async () => {
    const fields = { ...minimalEventBody, sources: [] };
    const created = await post('/admin/api/footprints/events', fields);
    const { event } = (await created.json()) as { event: { eventId: number } };

    // 「公開」 sends the fields, the same as a PUT (#281).
    const published = await post(`/admin/api/footprints/events/${event.eventId}/publish`, fields);

    expect(published.status).toEqual(200);

    const withdrawn = await post(`/admin/api/footprints/events/${event.eventId}/withdraw`, fields);

    expect(withdrawn.status).toEqual(200);

    const unknownAction = await post(`/admin/api/footprints/events/${event.eventId}/nope`, {});

    expect(unknownAction.status).toEqual(404);
  });

  test('routes GET /admin/api/footprints/pending and POST /admin/api/footprints/publish', async () => {
    expect((await call('/admin/api/footprints/pending')).status).toEqual(200);
    expect((await post('/admin/api/footprints/publish', {})).status).toEqual(200);
  });

  test('routes POST /admin/api/footprints/bulk-publish (#321)', async () => {
    expect((await post('/admin/api/footprints/bulk-publish', { ids: [1] })).status).toEqual(200);
    expect((await post('/admin/api/footprints/bulk-publish', { ids: [] })).status).toEqual(400);
    expect((await call('/admin/api/footprints/bulk-publish')).status).toEqual(405);
  });

  test('routes GET /admin/api/drafts, and nothing at /admin/api/inbox', async () => {
    expect((await call('/admin/api/drafts')).status).toEqual(200);
    expect((await post('/admin/api/drafts', {})).status).toEqual(405);
    expect((await call('/admin/api/inbox')).status).toEqual(404);
    expect((await call('/admin/api/inbox/review')).status).toEqual(404);
  });
});

// What each resource actually does with a valid save or delete is
// members.test.ts, video-overrides.test.ts and snapshot-exclusions.test.ts's
// own job. This only checks that a path and a method reach the function that
// owns them, since that wiring is this file's, not theirs.
describe("handleAdminRequest routing to task 12's resources", () => {
  beforeEach(clearEverything);

  async function insertChannel(channelId: string): Promise<void> {
    await env.DB.prepare(
      `INSERT INTO channel (channel_id, name, fullname, color_key, color_sub, color_light, color_back, activity_start_date)
       VALUES (?1, ?1, ?1, '#000000', '#000000', '#000000', '#000000', '2021-01-01')`,
    )
      .bind(channelId)
      .run();
  }

  test('routes GET /admin/api/members', async () => {
    await insertChannel('UCaaa');

    expect((await call('/admin/api/members')).status).toEqual(200);
  });

  test('routes PUT /admin/api/members/:id, and refuses other methods', async () => {
    await insertChannel('UCaaa');

    const response = await put('/admin/api/members/UCaaa', {
      name: 'x',
      fullname: 'x',
      globalname: null,
      twitter: null,
      twitch: null,
      colorKey: '#000000',
      colorSub: '#000000',
      colorLight: '#000000',
      colorBack: '#000000',
      activityStartDate: '2021-01-01',
      activityEndDate: null,
    });

    expect(response.status).toEqual(200);

    const refused = await call('/admin/api/members/UCaaa', { method: 'PATCH' });

    expect(refused.status).toEqual(405);
    expect(refused.headers.get('Allow')).toEqual('PUT, DELETE');
  });

  test('routes POST and PUT /admin/api/members, DELETE .../:id, and refuses other methods', async () => {
    await insertChannel('UCaaa');

    const post = (path: string, body: unknown) =>
      call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const added = await post('/admin/api/members', {
      channelId: 'UCnnnnnnnnnnnnnnnnnnnnnn',
      name: 'x',
      fullname: 'x',
      colorKey: '#000000',
      colorSub: '#000000',
      colorLight: '#000000',
      colorBack: '#000000',
      activityStartDate: '2021-01-01',
      activityEndDate: null,
    });

    expect(added.status).toEqual(201);

    const reordered = await put('/admin/api/members', { order: ['UCnnnnnnnnnnnnnnnnnnnnnn', 'UCaaa'] });

    expect(reordered.status).toEqual(200);

    const deleted = await call('/admin/api/members/UCnnnnnnnnnnnnnnnnnnnnnn', { method: 'DELETE' });

    expect(deleted.status).toEqual(200);

    const refused = await call('/admin/api/members', { method: 'DELETE' });

    expect(refused.status).toEqual(405);
    expect(refused.headers.get('Allow')).toEqual('GET, POST, PUT');
  });

  test('refuses a PUT body that is not valid JSON', async () => {
    await insertChannel('UCaaa');

    const response = await call('/admin/api/members/UCaaa', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });

    expect(response.status).toEqual(400);
    expect(await response.json()).toEqual({ error: SAVE_FAILED, detail: 'body must be valid JSON' });
  });

  test('refuses a PUT body that is not a JSON object', async () => {
    await insertChannel('UCaaa');

    const response = await put('/admin/api/members/UCaaa', [1, 2, 3]);

    expect(response.status).toEqual(400);
    expect(await response.json()).toEqual({ error: SAVE_FAILED, detail: 'body must be a JSON object' });
  });

  test('routes GET /admin/api/video-overrides and PUT/DELETE .../:videoId', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO video (video_id, channel_id, title, published_at, availability, live_broadcast_content, fetched_at)
       VALUES ('vid1', 'UCaaa', 't', '2026-09-01T00:00:00Z', 'public', 'none', '2026-09-01T00:00:00Z')`,
    ).run();

    expect((await call('/admin/api/video-overrides')).status).toEqual(200);

    const saved = await put('/admin/api/video-overrides/vid1', { title: 'x' });

    expect(saved.status).toEqual(200);

    const deleted = await call('/admin/api/video-overrides/vid1', { method: 'DELETE' });

    expect(deleted.status).toEqual(200);

    const wrongMethod = await call('/admin/api/video-overrides/vid1', { method: 'PATCH' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('PUT, DELETE');
  });

  test('routes GET /admin/api/snapshot-exclusions and PUT/DELETE .../:channelId/:fetchedAt', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO channel_snapshot (channel_id, fetched_at, subscriber_count, view_count, video_count)
       VALUES ('UCaaa', '2026-09-08T00:00:00Z', 100, 200, 3)`,
    ).run();

    expect((await call('/admin/api/snapshot-exclusions')).status).toEqual(200);

    const saved = await put('/admin/api/snapshot-exclusions/UCaaa/2026-09-08T00:00:00Z', { reason: 'x' });

    expect(saved.status).toEqual(200);

    const deleted = await call('/admin/api/snapshot-exclusions/UCaaa/2026-09-08T00:00:00Z', { method: 'DELETE' });

    expect(deleted.status).toEqual(200);
  });

  // fetched_at (2026-09-08T00:00:00Z) has colons, which encodeURIComponent -
  // the ordinary way to build a path segment from an arbitrary string -
  // turns into %3A. A router that only split on '/' and never decoded would
  // look up a fetched_at that never matches any row.
  test('decodes a percent-encoded fetchedAt path segment', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO channel_snapshot (channel_id, fetched_at, subscriber_count, view_count, video_count)
       VALUES ('UCaaa', '2026-09-08T00:00:00Z', 100, 200, 3)`,
    ).run();

    const path = `/admin/api/snapshot-exclusions/UCaaa/${encodeURIComponent('2026-09-08T00:00:00Z')}`;
    const saved = await put(path, { reason: 'x' });

    expect(saved.status).toEqual(200);
  });

  test('routes GET/POST /admin/api/source-whitelist and PUT/DELETE .../:prefix', async () => {
    expect((await call('/admin/api/source-whitelist')).status).toEqual(200);

    const added = await call('/admin/api/source-whitelist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefix: 'https://partner.example/news/' }),
    });

    expect(added.status).toEqual(201);

    const wrongMethod = await call('/admin/api/source-whitelist', { method: 'DELETE' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET, POST');

    // A prefix is a URL, so it is one percent-encoded path segment: the
    // slashes inside it must not be read as more segments.
    const path = `/admin/api/source-whitelist/${encodeURIComponent('https://partner.example/news/')}`;

    expect((await put(path, { note: 'x' })).status).toEqual(200);

    const refused = await call(path, { method: 'PATCH' });

    expect(refused.status).toEqual(405);
    expect(refused.headers.get('Allow')).toEqual('PUT, DELETE');

    expect((await call(path, { method: 'DELETE' })).status).toEqual(200);
    expect((await call(path, { method: 'DELETE' })).status).toEqual(404);
  });

  test('routes GET /admin/api/videos, and refuses other methods', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO video (video_id, channel_id, title, published_at, availability, live_broadcast_content, fetched_at)
       VALUES ('vid1', 'UCaaa', 't', '2026-09-01T00:00:00Z', 'public', 'none', '2026-09-01T00:00:00Z')`,
    ).run();

    expect((await call('/admin/api/videos')).status).toEqual(200);

    const wrongMethod = await call('/admin/api/videos', { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET');
  });

  test('routes GET /admin/api/snapshots, and refuses other methods', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO channel_snapshot (channel_id, fetched_at, subscriber_count, view_count, video_count)
       VALUES ('UCaaa', '2026-09-08T00:00:00Z', 100, 200, 3)`,
    ).run();

    expect((await call('/admin/api/snapshots')).status).toEqual(200);

    const wrongMethod = await call('/admin/api/snapshots', { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET');
  });

  test('routes GET /admin/api/collect-tasks, and refuses other methods', async () => {
    expect((await call('/admin/api/collect-tasks')).status).toEqual(200);

    const wrongMethod = await call('/admin/api/collect-tasks', { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET');
  });

  test('routes POST /admin/api/collect-tasks/:kind/:targetId/retry|ack, and refuses other methods', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO collect_task (kind, target_id, state, attempts, updated_at)
       VALUES ('channel_stats', 'UCaaa', 'failed', 1, '2026-09-01T00:00:00Z')`,
    ).run();

    expect((await call('/admin/api/collect-tasks/channel_stats/UCaaa/retry', { method: 'POST' })).status).toEqual(200);
    expect((await call('/admin/api/collect-tasks/channel_stats/UCaaa/ack', { method: 'POST' })).status).toEqual(200);

    const wrongMethod = await call('/admin/api/collect-tasks/channel_stats/UCaaa/ack');

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('POST');
  });

  test('routes POST /admin/api/collect-tasks/:kind/:targetId/unavailable, and 404s an unknown action', async () => {
    await insertChannel('UCaaa');
    await env.DB.prepare(
      `INSERT INTO video (video_id, channel_id, title, published_at, availability, live_broadcast_content, fetched_at)
       VALUES ('vid1', 'UCaaa', 't', '2026-09-01T00:00:00Z', 'public', 'none', '2026-09-01T00:00:00Z')`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO collect_task (kind, target_id, state, attempts, updated_at)
       VALUES ('video_update', 'vid1', 'failed', 1, '2026-09-01T00:00:00Z')`,
    ).run();

    expect((await call('/admin/api/collect-tasks/video_update/vid1/unavailable', { method: 'POST' })).status).toEqual(
      200,
    );
    expect((await call('/admin/api/collect-tasks/video_update/vid1/nope', { method: 'POST' })).status).toEqual(404);
  });

  test('routes GET /admin/api/revisions and /admin/api/revisions/:id, and refuses other methods', async () => {
    await env.DB.prepare(
      `INSERT INTO revision (entity, entity_key, action, body) VALUES ('channel', 'UCaaa', 'save', '{}')`,
    ).run();

    const row = await env.DB.prepare('SELECT revision_id FROM revision').first<{ revision_id: number }>();

    expect((await call('/admin/api/revisions')).status).toEqual(200);
    expect((await call(`/admin/api/revisions/${row!.revision_id}`)).status).toEqual(200);
    expect((await call('/admin/api/revisions/999999')).status).toEqual(404);

    const wrongMethod = await call('/admin/api/revisions', { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET');
  });

  test('routes GET /admin/api/publications, and refuses other methods', async () => {
    expect((await call('/admin/api/publications')).status).toEqual(200);

    const wrongMethod = await call('/admin/api/publications', { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET');
  });
});

// What each genet route actually does is genet-people.test.ts,
// genet-tunes.test.ts, genet-streams.test.ts and genet-publish.test.ts's own
// job. This only checks that a path and a method reach the function that
// owns them.
describe('handleAdminRequest routing to genet', () => {
  beforeEach(clearEverything);

  const post = (path: string, body: unknown) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('routes GET and POST /admin/api/genet/people, and GET/PUT/DELETE .../:personId', async () => {
    expect((await call('/admin/api/genet/people')).status).toEqual(200);

    const created = await post('/admin/api/genet/people', { name: 'x', link: null, memo: null });

    expect(created.status).toEqual(201);

    const { person } = (await created.json()) as { person: { personId: number } };

    expect((await call(`/admin/api/genet/people/${person.personId}`)).status).toEqual(200);

    const updated = await put(`/admin/api/genet/people/${person.personId}`, { name: 'y', link: null, memo: null });

    expect(updated.status).toEqual(200);

    const deleted = await call(`/admin/api/genet/people/${person.personId}`, { method: 'DELETE' });

    expect(deleted.status).toEqual(200);
  });

  test('answers 404 for a non-numeric personId', async () => {
    expect((await call('/admin/api/genet/people/not-a-number')).status).toEqual(404);
  });

  test('answers 404 for a personId outside the safe integer range', async () => {
    expect((await call('/admin/api/genet/people/99999999999999999999')).status).toEqual(404);
  });

  const minimalTuneBody = {
    title: 'x',
    originalTitle: null,
    subtunes: [],
    attributes: [],
    videos: [],
    scores: [],
    memo: null,
  };

  test('routes GET and POST /admin/api/genet/tunes, and GET/PUT/DELETE .../:tuneId', async () => {
    expect((await call('/admin/api/genet/tunes')).status).toEqual(200);

    const created = await post('/admin/api/genet/tunes', minimalTuneBody);

    expect(created.status).toEqual(201);

    const { tune } = (await created.json()) as { tune: { tuneId: number } };

    expect((await call(`/admin/api/genet/tunes/${tune.tuneId}`)).status).toEqual(200);

    const updated = await put(`/admin/api/genet/tunes/${tune.tuneId}`, minimalTuneBody);

    expect(updated.status).toEqual(200);

    const deleted = await call(`/admin/api/genet/tunes/${tune.tuneId}`, { method: 'DELETE' });

    expect(deleted.status).toEqual(200);
  });

  const minimalStreamBody = {
    videoId: 'abcdefghijk',
    videoType: 'live',
    title: 'x',
    shortTitle: null,
    publishedAt: '2026-01-01T00:00:00Z',
    categories: [],
    keywords: [],
    memo: null,
    performances: [],
  };

  test('routes GET and POST /admin/api/genet/streams, and GET/PUT/DELETE .../:videoId', async () => {
    expect((await call('/admin/api/genet/streams')).status).toEqual(200);

    const created = await post('/admin/api/genet/streams', minimalStreamBody);

    expect(created.status).toEqual(201);

    expect((await call('/admin/api/genet/streams/abcdefghijk')).status).toEqual(200);

    const updated = await put('/admin/api/genet/streams/abcdefghijk', minimalStreamBody);

    expect(updated.status).toEqual(200);

    const deleted = await call('/admin/api/genet/streams/abcdefghijk', { method: 'DELETE' });

    expect(deleted.status).toEqual(200);
  });

  test('routes POST .../publish and .../withdraw', async () => {
    await post('/admin/api/genet/streams', minimalStreamBody);

    // no performances, so publish refuses with 400 - still proves the route
    // was reached rather than falling through to a 404.
    const published = await post('/admin/api/genet/streams/abcdefghijk/publish', {});

    expect(published.status).toEqual(400);

    // A draft cannot be withdrawn, so 409 - the route was reached all the same.
    const withdrawn = await post('/admin/api/genet/streams/abcdefghijk/withdraw', {});

    expect(withdrawn.status).toEqual(409);

    const unknownAction = await post('/admin/api/genet/streams/abcdefghijk/nope', {});

    expect(unknownAction.status).toEqual(404);
  });

  test('routes GET /admin/api/genet/pending and POST /admin/api/genet/publish', async () => {
    expect((await call('/admin/api/genet/pending')).status).toEqual(200);
    expect((await post('/admin/api/genet/publish', {})).status).toEqual(200);
  });

  test('routes POST /admin/api/genet/bulk-publish (#321)', async () => {
    expect((await post('/admin/api/genet/bulk-publish', { ids: ['abcdefghijk'] })).status).toEqual(200);
    expect((await post('/admin/api/genet/bulk-publish', { ids: [] })).status).toEqual(400);
    expect((await call('/admin/api/genet/bulk-publish')).status).toEqual(405);
  });
});

// What each route actually does is subscriber-milestones.test.ts and
// subscriber-milestones-publish.test.ts's own job. This only checks that a
// path and a method reach the function that owns them.
describe('handleAdminRequest routing to subscriber milestones', () => {
  beforeEach(async () => {
    await clearEverything();
    await env.DB.prepare(
      `INSERT INTO channel (channel_id, name, fullname, color_key, color_sub, color_light, color_back, activity_start_date)
       VALUES ('UCaaa', 'a', 'a', '#000000', '#000000', '#000000', '#000000', '2021-01-01')`,
    ).run();
  });

  const minimalMilestoneBody = {
    channelId: 'UCaaa',
    datePrecision: 'day',
    reachedDate: '2024-01-30',
    subscriberCount: 20000,
    announcedBy: 'member',
    eventId: null,
    memo: null,
    sources: [],
  };

  const post = (path: string, body: unknown) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  async function createMilestone(): Promise<number> {
    const created = await post('/admin/api/subscribers/milestones', minimalMilestoneBody);
    const { milestone } = (await created.json()) as { milestone: { milestoneId: number } };

    return milestone.milestoneId;
  }

  test('routes GET and POST /admin/api/subscribers/milestones', async () => {
    expect((await call('/admin/api/subscribers/milestones')).status).toEqual(200);
    expect((await post('/admin/api/subscribers/milestones', minimalMilestoneBody)).status).toEqual(201);

    const wrongMethod = await call('/admin/api/subscribers/milestones', { method: 'DELETE' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET, POST');
  });

  test('routes GET, PUT and DELETE /admin/api/subscribers/milestones/:milestoneId', async () => {
    const milestoneId = await createMilestone();

    expect((await call(`/admin/api/subscribers/milestones/${milestoneId}`)).status).toEqual(200);
    expect((await put(`/admin/api/subscribers/milestones/${milestoneId}`, minimalMilestoneBody)).status).toEqual(200);
    expect((await call(`/admin/api/subscribers/milestones/${milestoneId}`, { method: 'DELETE' })).status).toEqual(200);

    const wrongMethod = await call(`/admin/api/subscribers/milestones/${milestoneId}`, { method: 'POST' });

    expect(wrongMethod.status).toEqual(405);
    expect(wrongMethod.headers.get('Allow')).toEqual('GET, PUT, DELETE');
  });

  test('answers 404 for a milestone id that is not a safe positive integer', async () => {
    expect((await call('/admin/api/subscribers/milestones/not-a-number')).status).toEqual(404);
    expect((await call('/admin/api/subscribers/milestones/99999999999999999999')).status).toEqual(404);
  });

  test('routes POST .../publish and .../withdraw', async () => {
    const milestoneId = await createMilestone();

    // No sources, so publish refuses with 400, and a draft cannot be
    // withdrawn - each still proves the route was reached rather than
    // falling through to a 404. Both send the fields, as a PUT does (#283).
    expect(
      (await post(`/admin/api/subscribers/milestones/${milestoneId}/publish`, minimalMilestoneBody)).status,
    ).toEqual(400);
    expect(
      (await post(`/admin/api/subscribers/milestones/${milestoneId}/withdraw`, minimalMilestoneBody)).status,
    ).toEqual(409);
    expect((await post(`/admin/api/subscribers/milestones/${milestoneId}/nope`, {})).status).toEqual(404);
    expect((await call(`/admin/api/subscribers/milestones/${milestoneId}/publish`)).status).toEqual(405);
  });

  test('routes POST /admin/api/subscribers/source-check', async () => {
    const checked = await post('/admin/api/subscribers/source-check', {
      channelId: 'UCaaa',
      announcedBy: 'member',
      urls: [],
    });

    expect(checked.status).toEqual(200);
    expect(await checked.json()).toEqual({ marks: [], enough: false });
    expect((await call('/admin/api/subscribers/source-check')).status).toEqual(405);
  });

  test('routes GET /admin/api/subscribers/pending and POST /admin/api/subscribers/publish', async () => {
    expect((await call('/admin/api/subscribers/pending')).status).toEqual(200);
    expect((await post('/admin/api/subscribers/publish', {})).status).toEqual(200);
    expect((await call('/admin/api/subscribers/publish')).status).toEqual(405);
  });

  test('routes POST /admin/api/subscribers/bulk-publish (#321)', async () => {
    expect((await post('/admin/api/subscribers/bulk-publish', { ids: [1] })).status).toEqual(200);
    expect((await post('/admin/api/subscribers/bulk-publish', { ids: [] })).status).toEqual(400);
    expect((await call('/admin/api/subscribers/bulk-publish')).status).toEqual(405);
  });
});
