import { env } from 'cloudflare:test';

import {
  liveBodies,
  liveBodiesOf,
  loggedRevisions,
  loggedRevisionsOf,
  publishChange,
  publishChanges,
  isBehind,
  REBUILD_LIMIT,
  republish,
  type LatestRevisionRow,
  type LoggedRevision,
  type PublishTarget,
  type RevisionChange,
} from '../src/admin/publishing';
import type { Env } from '../src/lib/env';
import { clearEverything } from './reset-db';

/**
 * The part of publishing that is the same for every data (#281): the order of
 * the writes, and what is left behind when one of them fails. Tried here with
 * a target of its own over `footprints_event`, so what is checked is the
 * contract, not あしあと's own JSON.
 */

const NOW = new Date('2026-11-22T00:00:00Z');
const OBJECT_KEY = 'test/published.json';

/** A JSON that says which events it has, and when it was built. */
const TARGET: PublishTarget = {
  entity: 'footprints_event',
  target: 'footprints',
  objectKey: OBJECT_KEY,
  table: 'footprints_event',
  keyColumn: 'event_id',
  buildJson: (_env, now, latest, changes) =>
    JSON.stringify({
      at: now.toISOString(),
      events: liveBodies(latest, changes)
        .map((body) => body.event_id as number)
        .sort((a, b) => a - b),
    }),
};

const R2_DOWN: Env = {
  ...env,
  PUBLIC_DATA: { put: () => Promise.reject(new Error('R2 is down')) } as unknown as R2Bucket,
};

/** `env` with `PUBLIC_DATA`'s methods replaced by `overrides`, the rest left to the real bucket. */
interface BucketOverrides {
  put?: (key: string, value: string, options?: R2PutOptions) => Promise<R2Object>;
  head?: (key: string) => Promise<{ version: string } | null>;
}

function withBucket(overrides: BucketOverrides): Env {
  const bucket = new Proxy(env.PUBLIC_DATA, {
    get(target, property) {
      if (property in overrides) return overrides[property as keyof typeof overrides];

      const value = Reflect.get(target, property) as unknown;

      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });

  return { ...env, PUBLIC_DATA: bucket };
}

/** `env` with `DB.batch` replaced, the rest left to the real database. */
function withBatch(batch: D1Database['batch']): Env {
  const db = new Proxy(env.DB, {
    get(target, property) {
      if (property === 'batch') return batch;

      const value = Reflect.get(target, property) as unknown;

      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });

  return { ...env, DB: db };
}

/** `env` whose `publication` insert waits at `held` before it runs, the rest left to the real database. */
function withHeldPublication(held: ReturnType<typeof stop>): Env {
  const db = new Proxy(env.DB, {
    get(target, property) {
      if (property === 'prepare') {
        return (sql: string) => {
          const statement = target.prepare(sql);

          if (!sql.includes('INSERT INTO publication (')) return statement;

          return {
            bind: (...values: unknown[]) => {
              const bound = statement.bind(...values);

              return {
                run: async () => {
                  held.reach();
                  await held.released;

                  return await bound.run();
                },
              };
            },
          };
        };
      }

      const value = Reflect.get(target, property) as unknown;

      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });

  return { ...env, DB: db };
}

/** A point one request stops at until the test lets it go on. */
function stop() {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));

  return { reach, reached, release, released };
}

beforeEach(async () => {
  await clearEverything();
  await env.PUBLIC_DATA.delete(OBJECT_KEY);
});

async function insertEvent(title: string): Promise<number> {
  const inserted = await env.DB.prepare(
    `INSERT INTO footprints_event (date_precision, start_date, kind, title) VALUES ('day', '2025-01-01', 'other', ?1)`,
  )
    .bind(title)
    .run();

  return inserted.meta.last_row_id;
}

function renameStatement(eventId: number, title: string): D1PreparedStatement {
  return env.DB.prepare('UPDATE footprints_event SET title = ?1 WHERE event_id = ?2').bind(title, eventId);
}

function publishOf(eventId: number): RevisionChange {
  return { key: String(eventId), action: 'publish', body: { event_id: eventId } };
}

async function titleOf(eventId: number): Promise<string | undefined> {
  const row = await env.DB.prepare('SELECT title FROM footprints_event WHERE event_id = ?1')
    .bind(eventId)
    .first<{ title: string }>();

  return row?.title;
}

async function revisions(): Promise<{ revision_id: number; entity_key: string; action: string }[]> {
  const { results } = await env.DB.prepare(
    'SELECT revision_id, entity_key, action FROM revision ORDER BY revision_id',
  ).all<{ revision_id: number; entity_key: string; action: string }>();

  return results;
}

async function publications(): Promise<{ publication_id: number; last_revision_id: number; object_key: string }[]> {
  const { results } = await env.DB.prepare(
    'SELECT publication_id, last_revision_id, object_key FROM publication WHERE object_key = ?1 ORDER BY publication_id',
  )
    .bind(OBJECT_KEY)
    .all<{ publication_id: number; last_revision_id: number; object_key: string }>();

  return results;
}

async function publishedEvents(): Promise<number[]> {
  return (JSON.parse(await (await env.PUBLIC_DATA.get(OBJECT_KEY))!.text()) as { events: number[] }).events;
}

describe('publishChange', () => {
  test('writes the JSON, then records the row, the revision and a publication naming it', async () => {
    const eventId = await insertEvent('前');

    const outcome = await publishChange(env, TARGET, publishOf(eventId), [renameStatement(eventId, '後')], NOW);

    expect(outcome).toMatchObject({ written: true, revisionId: expect.any(Number) });
    expect(JSON.parse(await (await env.PUBLIC_DATA.get(OBJECT_KEY))!.text())).toEqual({
      at: '2026-11-22T00:00:00.000Z',
      events: [eventId],
    });
    expect(await titleOf(eventId)).toEqual('後');

    const [revision] = await revisions();

    expect(revision).toMatchObject({ entity_key: String(eventId), action: 'publish' });
    expect(outcome.written && outcome.revisionId).toEqual(revision!.revision_id);
    expect(await publications()).toEqual([
      {
        publication_id: outcome.written ? outcome.publicationId : -1,
        last_revision_id: revision!.revision_id,
        object_key: OBJECT_KEY,
      },
    ]);
  });

  test('records nothing at all when the JSON cannot be written', async () => {
    const eventId = await insertEvent('前');

    const outcome = await publishChange(
      R2_DOWN,
      TARGET,
      { key: String(eventId), action: 'withdraw', body: null },
      [renameStatement(eventId, '後')],
      NOW,
    );

    expect(outcome).toEqual({ written: false, recorded: false, error: expect.stringContaining('R2 is down') });
    expect(await titleOf(eventId)).toEqual('前');
    expect(await revisions()).toEqual([]);
    expect(await publications()).toEqual([]);
  });

  // A failure to build the JSON is not "could not be written": the caller
  // would otherwise save the fields as if R2 were down.
  test('throws when the JSON cannot be built', async () => {
    const eventId = await insertEvent('前');
    const failing: PublishTarget = {
      ...TARGET,
      buildJson: () => {
        throw new Error('cannot build');
      },
    };

    await expect(
      publishChange(env, failing, { key: String(eventId), action: 'withdraw', body: null }, [], NOW),
    ).rejects.toThrow('cannot build');
    expect(await env.PUBLIC_DATA.get(OBJECT_KEY)).toBeNull();
  });

  // A delete between the caller's read and the batch: no revision is left to
  // keep a row that no longer exists in every later JSON, and the JSON
  // already written with its body is built again without it.
  test('logs no revision for a row that is gone by the time the batch runs, and takes it back out of the JSON', async () => {
    const eventId = await insertEvent('消える');

    await env.DB.prepare('DELETE FROM footprints_event WHERE event_id = ?1').bind(eventId).run();

    const outcome = await publishChange(env, TARGET, publishOf(eventId), [renameStatement(eventId, '後')], NOW);

    // With no revision anywhere, there is none for a publication to name either.
    expect(outcome).toMatchObject({ written: true, revisionId: null, publicationId: null });
    expect(await revisions()).toEqual([]);
    expect(await publications()).toEqual([]);
    expect(await publishedEvents()).toEqual([]);
  });

  // The first request's write lands after the second request finished, built
  // from revisions that did not have the second's yet.
  test('keeps both events when a write built without the other lands last', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const held = stop();
    let puts = 0;
    const holding = withBucket({
      put: async (key: string, value: string, options?: R2PutOptions) => {
        puts += 1;

        if (puts === 1) {
          held.reach();
          await held.released;
        }

        return await env.PUBLIC_DATA.put(key, value, options);
      },
    });

    const firstOutcome = publishChange(holding, TARGET, publishOf(first), [], NOW);

    await held.reached;

    const secondOutcome = await publishChange(env, TARGET, publishOf(second), [], NOW);

    expect(secondOutcome.written).toBe(true);
    expect(await publishedEvents()).toEqual([second]);

    held.release();

    expect((await firstOutcome).written).toBe(true);
    expect(await publishedEvents()).toEqual([first, second]);
    expect((await publications()).at(-1)!.last_revision_id).toEqual(
      Math.max(...(await revisions()).map((r) => r.revision_id)),
    );
  });

  // The first request has written and stops before its batch. The second
  // writes over it, records and checks before the first's revision exists,
  // so only the first's own check can put both back.
  test("keeps both events when another request writes between this one's write and its batch", async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const held = stop();
    const holding = withBatch((async (statements: D1PreparedStatement[]) => {
      held.reach();
      await held.released;

      return await env.DB.batch(statements);
    }) as D1Database['batch']);

    const firstOutcome = publishChange(holding, TARGET, publishOf(first), [], NOW);

    await held.reached;
    expect(await publishedEvents()).toEqual([first]);

    expect((await publishChange(env, TARGET, publishOf(second), [], NOW)).written).toBe(true);
    expect(await publishedEvents()).toEqual([second]);

    held.release();

    expect((await firstOutcome).written).toBe(true);
    expect(await publishedEvents()).toEqual([first, second]);
  });

  // No revision is newer than what the first request built from, so only
  // R2's version of the object shows that its JSON was written over.
  test('builds the JSON again when it was written over with no new revision', async () => {
    const eventId = await insertEvent('一');
    const held = stop();
    const holding = withBatch((async (statements: D1PreparedStatement[]) => {
      held.reach();
      await held.released;

      return await env.DB.batch(statements);
    }) as D1Database['batch']);

    const outcome = publishChange(holding, TARGET, publishOf(eventId), [], NOW);

    await held.reached;
    await env.PUBLIC_DATA.put(OBJECT_KEY, JSON.stringify({ at: 'elsewhere', events: [] }));

    held.release();

    expect((await outcome).written).toBe(true);
    expect(await publishedEvents()).toEqual([eventId]);
  });

  test('says the change was recorded but may not be out when the JSON never settles', async () => {
    const eventId = await insertEvent('前');
    const unsettled = withBucket({ head: () => Promise.resolve({ version: 'someone else' }) });

    const outcome = await publishChange(unsettled, TARGET, publishOf(eventId), [renameStatement(eventId, '後')], NOW);

    expect(outcome).toEqual({
      written: false,
      recorded: true,
      revisionId: expect.any(Number),
      error: `${OBJECT_KEY} was still behind after ${REBUILD_LIMIT} rebuilds`,
    });
    expect(await titleOf(eventId)).toEqual('後');
    expect(await revisions()).toHaveLength(1);
    // Left unclaimed, so the change still counts as waiting.
    expect(await publications()).toEqual([]);
  });

  test('says the change was recorded but may not be out when the JSON cannot be written again', async () => {
    const eventId = await insertEvent('前');
    let puts = 0;
    const failingLater = withBucket({
      head: () => Promise.resolve({ version: 'someone else' }),
      put: async (key: string, value: string, options?: R2PutOptions) => {
        puts += 1;

        if (puts > 1) throw new Error('R2 is down');

        return await env.PUBLIC_DATA.put(key, value, options);
      },
    });

    const outcome = await publishChange(failingLater, TARGET, publishOf(eventId), [], NOW);

    expect(outcome).toEqual({
      written: false,
      recorded: true,
      revisionId: expect.any(Number),
      error: expect.stringContaining('R2 is down'),
    });
    expect(await publications()).toEqual([]);
  });

  // The change is recorded by the time the check reads `revision` again, so a
  // failure there is not one to answer as if nothing had been saved.
  test('says the change was recorded when the revisions cannot be read again after the batch', async () => {
    const eventId = await insertEvent('前');
    let batched = false;
    const failingAfter = new Proxy(env.DB, {
      get(target, property) {
        if (property === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            const results = await target.batch(statements);

            batched = true;

            return results;
          };
        }

        if (property === 'prepare') {
          return (sql: string) => {
            if (batched && sql.includes('FROM revision r')) throw new Error('D1 is down');

            return target.prepare(sql);
          };
        }

        const value = Reflect.get(target, property) as unknown;

        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const outcome = await publishChange({ ...env, DB: failingAfter }, TARGET, publishOf(eventId), [], NOW);

    expect(outcome).toEqual({
      written: false,
      recorded: true,
      revisionId: expect.any(Number),
      error: expect.stringContaining('D1 is down'),
    });
    expect(await revisions()).toHaveLength(1);
  });

  // Both JSONs checked out; the one checked first records last. The newest
  // publication row must still name the newest revision, or a published row
  // would count as waiting.
  test('does not let an older publication land after a newer one', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const held = stop();

    const firstOutcome = publishChange(withHeldPublication(held), TARGET, publishOf(first), [], NOW);

    await held.reached;

    const secondOutcome = await publishChange(env, TARGET, publishOf(second), [], NOW);

    held.release();

    expect(await firstOutcome).toMatchObject({ written: true, publicationId: null });
    expect(secondOutcome).toMatchObject({ written: true, publicationId: expect.any(Number) });
    expect(await publishedEvents()).toEqual([first, second]);
    expect((await publications()).map((p) => p.last_revision_id)).toEqual([
      Math.max(...(await revisions()).map((r) => r.revision_id)),
    ]);
  });
});

describe('publishChange when its batch fails', () => {
  const failingBatch = withBatch((() => Promise.reject(new Error('D1 is down'))) as D1Database['batch']);

  // Written with a change the batch never recorded: withdrawing the only
  // live event would otherwise leave it off the public timeline for good.
  test('builds the JSON again from what was recorded, and still throws', async () => {
    const eventId = await insertEvent('一');

    await publishChange(env, TARGET, publishOf(eventId), [], NOW);

    await expect(
      publishChange(failingBatch, TARGET, { key: String(eventId), action: 'withdraw', body: null }, [], NOW),
    ).rejects.toThrow('D1 is down');
    expect(await publishedEvents()).toEqual([eventId]);
    expect(await isBehind(env, TARGET.target)).toBe(false);
  });

  test('says the JSON may be behind when it cannot be built again either', async () => {
    const eventId = await insertEvent('一');

    await publishChange(env, TARGET, publishOf(eventId), [], NOW);

    let puts = 0;
    const failingLater: Env = {
      ...failingBatch,
      PUBLIC_DATA: withBucket({
        put: async (key: string, value: string, options?: R2PutOptions) => {
          puts += 1;

          if (puts > 1) throw new Error('R2 is down');

          return await env.PUBLIC_DATA.put(key, value, options);
        },
      }).PUBLIC_DATA,
    };

    await expect(
      publishChange(failingLater, TARGET, { key: String(eventId), action: 'withdraw', body: null }, [], NOW),
    ).rejects.toThrow('D1 is down');
    expect(await publishedEvents()).toEqual([]);
    expect(await isBehind(env, TARGET.target)).toBe(true);
  });
});

describe('isBehind when writes land out of order', () => {
  // A 「いま公開する」 starts its write, a withdraw starts, lands, checks and
  // clears its own after it, and only then does the older write land - with
  // the withdrawn event in it - and its own check cannot read `revision`.
  test('stays true for an older write that lands after a newer one was checked', async () => {
    const eventId = await insertEvent('一');

    await publishChange(env, TARGET, publishOf(eventId), [], NOW);

    const held = stop();
    let released = false;
    const late: Env = {
      ...env,
      PUBLIC_DATA: withBucket({
        put: async (key: string, value: string, options?: R2PutOptions) => {
          held.reach();
          await held.released;
          released = true;

          return await env.PUBLIC_DATA.put(key, value, options);
        },
      }).PUBLIC_DATA,
      DB: new Proxy(env.DB, {
        get(target, property) {
          if (property === 'prepare') {
            return (sql: string) => {
              if (released && sql.includes('FROM revision r')) throw new Error('D1 is down');

              return target.prepare(sql);
            };
          }

          const value = Reflect.get(target, property) as unknown;

          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      }),
    };

    const stale = republish(late, TARGET, NOW);

    await held.reached;
    expect(
      (await publishChange(env, TARGET, { key: String(eventId), action: 'withdraw', body: null }, [], NOW)).written,
    ).toBe(true);
    expect(await publishedEvents()).toEqual([]);

    held.release();

    expect((await stale).current).toBe(false);
    expect(await publishedEvents()).toEqual([eventId]);
    expect(await isBehind(env, TARGET.target)).toBe(true);

    // 「いま公開する」 pressed again builds it from `revision`, and clears the
    // older write too: R2 had answered it before this check looked.
    expect((await republish(env, TARGET, NOW)).current).toBe(true);
    expect(await publishedEvents()).toEqual([]);
    expect(await isBehind(env, TARGET.target)).toBe(false);
  });

  // A request that ended without clearing its row - its write long landed or
  // failed - is cleared by the next check that passes.
  test('clears a row left long enough ago by any check that passes', async () => {
    await env.DB.prepare(
      "INSERT INTO publication_write (target, started_at) VALUES ('footprints', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hour'))",
    ).run();

    expect(await isBehind(env, TARGET.target)).toBe(true);

    await publishChange(env, TARGET, publishOf(await insertEvent('一')), [], NOW);

    expect(await isBehind(env, TARGET.target)).toBe(false);
  });
});

describe('isBehind', () => {
  test('is false before anything was written, and after a write checked up to date', async () => {
    expect(await isBehind(env, TARGET.target)).toBe(false);

    await publishChange(env, TARGET, publishOf(await insertEvent('一')), [], NOW);

    expect(await isBehind(env, TARGET.target)).toBe(false);
  });

  test('is true after a write that could not be checked up to date', async () => {
    const unsettled = withBucket({ head: () => Promise.resolve({ version: 'someone else' }) });

    await publishChange(unsettled, TARGET, publishOf(await insertEvent('一')), [], NOW);

    expect(await isBehind(env, TARGET.target)).toBe(true);
  });

  // The first request's own check passes while another's write is still on
  // its way to R2: it may land after that check, so only a later check can
  // clear it.
  test('stays true while another write is still on its way when a check passes', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const held = stop();
    const holding = withBucket({
      put: async (key: string, value: string, options?: R2PutOptions) => {
        held.reach();
        await held.released;

        return await env.PUBLIC_DATA.put(key, value, options);
      },
    });

    const secondOutcome = publishChange(holding, TARGET, publishOf(second), [], NOW);

    await held.reached;
    expect((await publishChange(env, TARGET, publishOf(first), [], NOW)).written).toBe(true);
    expect(await isBehind(env, TARGET.target)).toBe(true);

    held.release();

    expect((await secondOutcome).written).toBe(true);
    expect(await publishedEvents()).toEqual([first, second]);
    expect(await isBehind(env, TARGET.target)).toBe(false);
  });

  // R2 failed to answer it, so it may have been taken - but it is no longer on
  // its way, and a check that looks at R2 after that sees what it left.
  test('is cleared by a later passing check for a write R2 failed to answer', async () => {
    expect(await publishChange(R2_DOWN, TARGET, publishOf(await insertEvent('一')), [], NOW)).toMatchObject({
      written: false,
      recorded: false,
    });
    expect(await isBehind(env, TARGET.target)).toBe(true);

    await publishChange(env, TARGET, publishOf(await insertEvent('二')), [], NOW);

    expect(await isBehind(env, TARGET.target)).toBe(false);
  });
});

describe('republish', () => {
  test('writes the JSON from the recorded revisions and records a publication naming the newest', async () => {
    const eventId = await insertEvent('一');

    await publishChange(env, TARGET, publishOf(eventId), [], NOW);

    const outcome = await republish(env, TARGET, NOW);

    expect(outcome).toMatchObject({ current: true, publicationId: expect.any(Number) });
    expect(await publishedEvents()).toEqual([eventId]);
  });

  // 「いま公開する」 read the revisions before a 「公開」 was recorded, and its
  // write lands after that publish finished.
  test('does not write over a publish that finished while it was building', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');

    await publishChange(env, TARGET, publishOf(first), [], NOW);

    const held = stop();
    let puts = 0;
    const holding = withBucket({
      put: async (key: string, value: string, options?: R2PutOptions) => {
        puts += 1;

        if (puts === 1) {
          held.reach();
          await held.released;
        }

        return await env.PUBLIC_DATA.put(key, value, options);
      },
    });

    const outcome = republish(holding, TARGET, NOW);

    await held.reached;
    expect((await publishChange(env, TARGET, publishOf(second), [], NOW)).written).toBe(true);

    held.release();

    expect((await outcome).current).toBe(true);
    expect(await publishedEvents()).toEqual([first, second]);
  });

  test('throws when the JSON cannot be written, and records nothing', async () => {
    await expect(republish(R2_DOWN, TARGET, NOW)).rejects.toThrow('R2 is down');
    expect(await publications()).toEqual([]);
  });
});

describe('liveBodies', () => {
  const latest: LatestRevisionRow[] = [
    {
      entity: 'footprints_event',
      entity_key: '1',
      revision_id: 1,
      action: 'publish',
      body: JSON.stringify({ id: 1, v: 'old' }),
    },
    { entity: 'footprints_event', entity_key: '2', revision_id: 2, action: 'withdraw', body: null },
    { entity: 'footprints_event', entity_key: '3', revision_id: 3, action: 'publish', body: JSON.stringify({ id: 3 }) },
  ];

  test('puts a publish body in place of what its key had', () => {
    expect(liveBodies(latest, [{ key: '1', action: 'publish', body: { id: 1, v: 'new' } }])).toEqual([
      { id: 3 },
      { id: 1, v: 'new' },
    ]);
  });

  test('leaves a withdrawn key out, and keeps every other live one', () => {
    expect(liveBodies(latest, [{ key: '3', action: 'withdraw', body: null }])).toEqual([{ id: 1, v: 'old' }]);
  });

  test('adds a key that had no revision yet', () => {
    expect(liveBodies(latest, [{ key: '4', action: 'publish', body: { id: 4 } }])).toHaveLength(3);
  });

  test('is every live body as recorded when there is no change', () => {
    expect(liveBodies(latest, [])).toEqual([{ id: 1, v: 'old' }, { id: 3 }]);
  });
});

describe('liveBodiesOf', () => {
  const latest: LatestRevisionRow[] = [
    { entity: 'genet_tune', entity_key: '1', revision_id: 1, action: 'publish', body: JSON.stringify({ tune: 1 }) },
    { entity: 'genet_person', entity_key: '1', revision_id: 2, action: 'publish', body: JSON.stringify({ person: 1 }) },
    { entity: 'genet_tune', entity_key: '2', revision_id: 3, action: 'publish', body: JSON.stringify({ tune: 2 }) },
  ];

  test("reads one entity's rows, though another entity has the same key", () => {
    expect(liveBodiesOf(latest, 'genet_person', [])).toEqual([{ person: 1 }]);
  });

  test('applies the logged revisions of that entity alone', () => {
    const logged: LoggedRevision[] = [
      { entity: 'genet_tune', key: '1', action: 'withdraw', body: null },
      { entity: 'genet_person', key: '1', action: 'publish', body: { person: 1, v: 'new' } },
      { entity: 'genet_tune', key: '3', action: 'publish', body: { tune: 3 } },
    ];

    expect(liveBodiesOf(latest, 'genet_tune', logged)).toEqual([{ tune: 2 }, { tune: 3 }]);
    expect(liveBodiesOf(latest, 'genet_person', logged)).toEqual([{ person: 1, v: 'new' }]);
  });

  test('applies only the last of several logged revisions for one key, as a rebuild would', () => {
    const twice: LoggedRevision[] = [
      { entity: 'genet_tune', key: '3', action: 'publish', body: { tune: 3, v: 'first' } },
      { entity: 'genet_tune', key: '4', action: 'publish', body: { tune: 4 } },
      { entity: 'genet_tune', key: '3', action: 'publish', body: { tune: 3, v: 'last' } },
    ];
    const withdrawnLast: LoggedRevision[] = [
      { entity: 'genet_tune', key: '2', action: 'publish', body: { tune: 2, v: 'new' } },
      { entity: 'genet_tune', key: '2', action: 'withdraw', body: null },
    ];

    expect(liveBodiesOf(latest, 'genet_tune', twice)).toEqual([
      { tune: 1 },
      { tune: 2 },
      { tune: 3, v: 'last' },
      { tune: 4 },
    ]);
    expect(liveBodiesOf(latest, 'genet_tune', withdrawnLast)).toEqual([{ tune: 1 }]);
  });
});

describe('loggedRevisions', () => {
  test("is the row's own revision first, then those alongside", () => {
    const change: RevisionChange = {
      key: '7',
      action: 'publish',
      body: { event_id: 7 },
      alongside: [{ entity: 'subscriber_milestone', key: '7', action: 'withdraw', body: null }],
    };

    expect(loggedRevisions(TARGET, change)).toEqual([
      { entity: 'footprints_event', key: '7', action: 'publish', body: { event_id: 7 } },
      { entity: 'subscriber_milestone', key: '7', action: 'withdraw', body: null },
    ]);
  });
});

/**
 * A JSON built from あしあと's events and, through `alsoBuiltFrom`, from
 * 登録者数の節目's revisions too: what a target reading another entity looks
 * like to publishing.ts.
 */
const MIXED: PublishTarget = {
  ...TARGET,
  alsoBuiltFrom: ['subscriber_milestone'],
  buildJson: (_env, now, latest, changes) => {
    const logged = loggedRevisionsOf(MIXED, changes);
    const ids = (entity: 'footprints_event' | 'subscriber_milestone', key: string) =>
      liveBodiesOf(latest, entity, logged)
        .map((body) => body[key] as number)
        .sort((a, b) => a - b);

    return JSON.stringify({
      at: now.toISOString(),
      events: ids('footprints_event', 'event_id'),
      milestones: ids('subscriber_milestone', 'milestone_id'),
    });
  },
};

async function logMilestoneRevision(milestoneId: number): Promise<number> {
  const inserted = await env.DB.prepare(
    `INSERT INTO revision (entity, entity_key, action, body, created_via)
     VALUES ('subscriber_milestone', ?1, 'publish', ?2, 'admin')`,
  )
    .bind(String(milestoneId), JSON.stringify({ milestone_id: milestoneId }))
    .run();

  return inserted.meta.last_row_id;
}

async function publishedJson(): Promise<{ events: number[]; milestones: number[] }> {
  const parsed = JSON.parse(await (await env.PUBLIC_DATA.get(OBJECT_KEY))!.text()) as {
    events: number[];
    milestones: number[];
  };

  return { events: parsed.events, milestones: parsed.milestones };
}

describe('a target built from other entities too', () => {
  test("hands their latest revisions to buildJson, keyed apart from the target's own", async () => {
    const eventId = await insertEvent('一');

    await logMilestoneRevision(eventId);

    expect((await publishChange(env, MIXED, publishOf(eventId), [], NOW)).written).toBe(true);
    expect(await publishedJson()).toEqual({ events: [eventId], milestones: [eventId] });
  });

  // The other entity's revision is recorded after the JSON was built and
  // before the check: only a check that reads that entity too builds again.
  test('builds the JSON again when one of theirs is recorded meanwhile', async () => {
    const eventId = await insertEvent('一');
    const held = stop();
    const holding = withBatch((async (statements: D1PreparedStatement[]) => {
      held.reach();
      await held.released;

      return await env.DB.batch(statements);
    }) as D1Database['batch']);

    const outcome = publishChange(holding, MIXED, publishOf(eventId), [], NOW);

    await held.reached;
    expect(await publishedJson()).toEqual({ events: [eventId], milestones: [] });

    await logMilestoneRevision(5);

    held.release();

    expect((await outcome).written).toBe(true);
    expect(await publishedJson()).toEqual({ events: [eventId], milestones: [5] });
    expect((await publications()).at(-1)!.last_revision_id).toEqual(
      Math.max(...(await revisions()).map((r) => r.revision_id)),
    );
  });

  test('builds from them on republish as well', async () => {
    await logMilestoneRevision(3);

    expect((await republish(env, MIXED, NOW)).current).toBe(true);
    expect(await publishedJson()).toEqual({ events: [], milestones: [3] });
  });
});

describe('revisions logged alongside', () => {
  test("are recorded in the same batch, and count as the request's own", async () => {
    const eventId = await insertEvent('一');
    let puts = 0;
    const counting = withBucket({
      put: async (key: string, value: string, options?: R2PutOptions) => {
        puts += 1;

        return await env.PUBLIC_DATA.put(key, value, options);
      },
    });

    const outcome = await publishChange(
      counting,
      MIXED,
      {
        ...publishOf(eventId),
        alongside: [{ entity: 'subscriber_milestone', key: '9', action: 'publish', body: { milestone_id: 9 } }],
      },
      [],
      NOW,
    );

    expect(outcome.written).toBe(true);
    // Written once: the check found nothing the JSON lacked.
    expect(puts).toEqual(1);
    expect(await publishedJson()).toEqual({ events: [eventId], milestones: [9] });
    expect((await revisions()).map((r) => r.action)).toEqual(['publish', 'publish']);
  });

  test('are not recorded when the row is gone, and the JSON is built again without either', async () => {
    const outcome = await publishChange(
      env,
      MIXED,
      {
        ...publishOf(404),
        alongside: [{ entity: 'subscriber_milestone', key: '9', action: 'publish', body: { milestone_id: 9 } }],
      },
      [],
      NOW,
    );

    // A change that logs nothing for its row logs nothing alongside it (#302's review).
    expect(outcome).toMatchObject({ written: true, revisionId: null });
    expect(await revisions()).toEqual([]);
    expect(await publishedJson()).toEqual({ events: [], milestones: [] });
  });
});

describe('buildJson', () => {
  test('may read D1 and answer a promise', async () => {
    const eventId = await insertEvent('読む');
    const reading: PublishTarget = {
      ...TARGET,
      buildJson: async (db, now) => {
        const row = await db.DB.prepare('SELECT title FROM footprints_event WHERE event_id = ?1')
          .bind(eventId)
          .first<{ title: string }>();

        return JSON.stringify({ at: now.toISOString(), events: [], title: row!.title });
      },
    };

    expect((await publishChange(env, reading, publishOf(eventId), [], NOW)).written).toBe(true);
    expect(JSON.parse(await (await env.PUBLIC_DATA.get(OBJECT_KEY))!.text())).toMatchObject({ title: '読む' });
  });

  test('failing after the change was recorded, says the change may not be out', async () => {
    const eventId = await insertEvent('一');
    let builds = 0;
    const failingLater: PublishTarget = {
      ...TARGET,
      buildJson: (...args) => {
        builds += 1;

        if (builds > 1) throw new Error('cannot build again');

        return TARGET.buildJson(...args);
      },
    };
    // Looks written over, so the check builds again.
    const overwritten = withBucket({ head: () => Promise.resolve({ version: 'someone else' }) });

    const outcome = await publishChange(overwritten, failingLater, publishOf(eventId), [], NOW);

    expect(outcome).toEqual({
      written: false,
      recorded: true,
      revisionId: expect.any(Number),
      error: expect.stringContaining('cannot build again'),
    });
  });
});

describe('publishChanges (#321)', () => {
  /** `env` whose R2 counts the writes to the public JSON. */
  function countingPuts(): { env: Env; puts: () => number } {
    let puts = 0;

    return {
      env: withBucket({
        put: (key, value, options) => {
          puts += 1;

          return env.PUBLIC_DATA.put(key, value, options);
        },
      }),
      puts: () => puts,
    };
  }

  test('writes the JSON once for every change, and logs a revision and one publication for them all', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const counting = countingPuts();

    const outcome = await publishChanges(
      counting.env,
      TARGET,
      [
        { change: publishOf(first), rowStatements: [renameStatement(first, '一の後')] },
        { change: publishOf(second), rowStatements: [renameStatement(second, '二の後')] },
      ],
      NOW,
    );

    expect(outcome.written).toBe(true);
    expect(counting.puts()).toEqual(1);
    expect(await publishedEvents()).toEqual([first, second]);
    expect((await revisions()).map((r) => Number(r.entity_key))).toEqual([first, second]);
    expect(await publications()).toHaveLength(1);
    expect([await titleOf(first), await titleOf(second)]).toEqual(['一の後', '二の後']);
    expect(await isBehind(env, 'footprints')).toBe(false);
  });

  // Each change is held to its own condition: one that no longer meets it
  // is left out, and the JSON written with it is built again without it.
  test('logs nothing for a change whose row no longer meets its condition, and builds the JSON again without it', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');

    const outcome = await publishChanges(
      env,
      TARGET,
      [
        { change: { ...publishOf(first), whileRow: "title = 'ちがう'" }, rowStatements: [] },
        { change: publishOf(second), rowStatements: [] },
      ],
      NOW,
    );

    expect(outcome).toMatchObject({
      written: true,
      logged: [{ revisionId: null }, { revisionId: expect.any(Number) }],
    });
    expect(await publishedEvents()).toEqual([second]);
    expect((await revisions()).map((r) => Number(r.entity_key))).toEqual([second]);
    expect(await isBehind(env, 'footprints')).toBe(false);
  });

  // Two streams performing one tune: both bring its revision, with the same
  // body. The first takes `whileLatest` on, so the second is not logged, and
  // the JSON is trusted all the same.
  test('logs a revision two changes bring along once, and trusts the JSON with it', async () => {
    const first = await insertEvent('一');
    const second = await insertEvent('二');
    const shared = {
      entity: 'subscriber_milestone' as const,
      key: '9',
      action: 'publish' as const,
      body: { milestone_id: 9 },
      whileLatest: 0,
    };
    const counting = countingPuts();

    const outcome = await publishChanges(
      { ...counting.env },
      MIXED,
      [
        { change: { ...publishOf(first), alongside: [shared] }, rowStatements: [] },
        { change: { ...publishOf(second), alongside: [shared] }, rowStatements: [] },
      ],
      NOW,
    );

    expect(outcome).toMatchObject({ written: true, logged: [{ loggedAlongside: [shared] }, { loggedAlongside: [] }] });
    expect((await revisions()).filter((r) => r.entity_key === '9')).toHaveLength(1);
    expect(counting.puts()).toEqual(1);
    expect(await publishedJson()).toEqual({ events: [first, second], milestones: [9] });
  });

  // The JSON was written with every change before the batch failed: it is
  // built again from what was recorded, so no change of the batch stays in it.
  test('builds the JSON again without any of the changes when the batch fails, and still throws', async () => {
    const live = await insertEvent('一');
    const first = await insertEvent('二');
    const second = await insertEvent('三');
    const failingBatch = withBatch((() => Promise.reject(new Error('D1 is down'))) as D1Database['batch']);

    await publishChange(env, TARGET, publishOf(live), [], NOW);

    await expect(
      publishChanges(
        failingBatch,
        TARGET,
        [
          { change: publishOf(first), rowStatements: [renameStatement(first, '後')] },
          { change: publishOf(second), rowStatements: [] },
        ],
        NOW,
      ),
    ).rejects.toThrow('D1 is down');
    expect(await publishedEvents()).toEqual([live]);
    expect((await revisions()).map((r) => Number(r.entity_key))).toEqual([live]);
    expect(await titleOf(first)).toEqual('二');
    expect(await isBehind(env, TARGET.target)).toBe(false);
  });

  test('records nothing when the JSON cannot be written', async () => {
    const first = await insertEvent('一');

    expect(
      await publishChanges(
        R2_DOWN,
        TARGET,
        [{ change: publishOf(first), rowStatements: [renameStatement(first, '後')] }],
        NOW,
      ),
    ).toMatchObject({ written: false, recorded: false });
    expect(await revisions()).toEqual([]);
    expect(await titleOf(first)).toEqual('一');
  });
});

describe('liveBodies with several changes', () => {
  test('applies the last change of a key', () => {
    const latest: LatestRevisionRow[] = [
      { entity: 'footprints_event', entity_key: '1', revision_id: 1, action: 'publish', body: '{"id":1,"v":"old"}' },
    ];

    expect(
      liveBodies(latest, [
        { key: '1', action: 'publish', body: { id: 1, v: 'first' } },
        { key: '1', action: 'publish', body: { id: 1, v: 'last' } },
        { key: '2', action: 'publish', body: { id: 2 } },
      ]),
    ).toEqual([{ id: 1, v: 'last' }, { id: 2 }]);
  });
});
