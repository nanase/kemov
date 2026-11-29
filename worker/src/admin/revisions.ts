import type { Env } from '../lib/env';
import { jsonResponse } from '../lib/json';
import { rankSql, readListSort, type ListDir } from '../lib/list-sort';
import { DATE_SHAPE_TEXT, LOAD_FAILED, refusal, refuse } from '../lib/refusal';
import { REVISION_ACTIONS, REVISION_ENTITIES } from '../lib/revision';
import { isSchemaDate, japanDateEndUtc, japanDateStartUtc } from '../lib/time';

/**
 * Reading `revision` (#141's "版の履歴", #144's task 13). Read-only: the table
 * is append-only by its own triggers (migrations/0005), and nothing here ever
 * writes to it - every `revision` row this project makes is logged where the
 * entity itself is saved (see ../lib/revision.ts).
 */

// A history a person browses, not a table `IN (...)` joins against, so the
// cap is about a readable page rather than a D1 bind limit: 50 matches the
// other list screens' own default, and 200 is enough to skim a busy day
// without loading the whole table.
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

// The columns the history sorts by (#322). entity and action sort by the order
// ../lib/revision.ts defines them in; equal values keep the history's own
// order, newest first.
const REVISION_SORTS = ['createdAt', 'entity', 'entityKey', 'action', 'createdVia'] as const;

type RevisionSort = (typeof REVISION_SORTS)[number];

const REVISION_ORDER: Record<RevisionSort, (dir: ListDir) => string> = {
  createdAt: (dir) => `created_at ${dir}`,
  entity: (dir) => `${rankSql('entity', REVISION_ENTITIES)} ${dir}`,
  entityKey: (dir) => `entity_key ${dir}`,
  action: (dir) => `${rankSql('action', REVISION_ACTIONS)} ${dir}`,
  createdVia: (dir) => `created_via ${dir}`,
};

interface RevisionListRow {
  revision_id: number;
  entity: string;
  entity_key: string;
  action: string;
  created_via: string;
  created_at: string;
}

function presentListed(row: RevisionListRow) {
  return {
    revisionId: row.revision_id,
    entity: row.entity,
    entityKey: row.entity_key,
    action: row.action,
    createdVia: row.created_via,
    createdAt: row.created_at,
  };
}

/**
 * GET /admin/api/revisions - `entity`, `action`, `from`/`to` (Japan-time
 * dates, both inclusive), `limit` (default 50, refused above 200) and
 * `sort`/`dir` (default newest first), all optional. The whole history is
 * sorted before the page is taken. Never returns `body` - GET /admin/api/revisions/:id is the one
 * place that reads a single revision's contents.
 */
export async function listRevisions(
  env: Env,
  entity: string | null,
  action: string | null,
  fromParam: string | null,
  toParam: string | null,
  limitParam: string | null,
  sortParam: string | null,
  dirParam: string | null,
): Promise<Response> {
  if (entity !== null && !(REVISION_ENTITIES as readonly string[]).includes(entity)) {
    return refuse(400, refusal(LOAD_FAILED, `entity must be one of ${REVISION_ENTITIES.join(', ')}`));
  }

  if (action !== null && !(REVISION_ACTIONS as readonly string[]).includes(action)) {
    return refuse(400, refusal(LOAD_FAILED, `action must be one of ${REVISION_ACTIONS.join(', ')}`));
  }

  const sort = readListSort(sortParam, dirParam, REVISION_SORTS, { key: 'createdAt', dir: 'desc' });

  if ('error' in sort) return sort.error;

  // With neither, the history keeps the order it is logged in, newest first:
  // a revision imported later can carry an earlier created_at.
  const order =
    sortParam === null && dirParam === null
      ? 'revision_id DESC'
      : `${REVISION_ORDER[sort.key](sort.dir)}, revision_id DESC`;

  let limit = DEFAULT_LIMIT;

  if (limitParam !== null) {
    const parsed = Number(limitParam);

    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
      return refuse(400, refusal(LOAD_FAILED, `limit must be an integer from 1 to ${MAX_LIMIT}`));
    }

    limit = parsed;
  }

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (entity !== null) {
    params.push(entity);
    conditions.push(`entity = ?${params.length}`);
  }

  if (action !== null) {
    params.push(action);
    conditions.push(`action = ?${params.length}`);
  }

  if (fromParam !== null) {
    if (!isSchemaDate(fromParam)) return refuse(400, refusal(DATE_SHAPE_TEXT, 'from must be YYYY-MM-DD'));

    params.push(japanDateStartUtc(fromParam));
    conditions.push(`created_at >= ?${params.length}`);
  }

  if (toParam !== null) {
    if (!isSchemaDate(toParam)) return refuse(400, refusal(DATE_SHAPE_TEXT, 'to must be YYYY-MM-DD'));

    params.push(japanDateEndUtc(toParam));
    conditions.push(`created_at < ?${params.length}`);
  }

  const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;

  params.push(limit);

  const { results } = await env.DB.prepare(
    `SELECT revision_id, entity, entity_key, action, created_via, created_at
       FROM revision ${where}
      ORDER BY ${order}
      LIMIT ?${params.length}`,
  )
    .bind(...params)
    .all<RevisionListRow>();

  return jsonResponse({ revisions: results.map(presentListed) });
}

interface RevisionRow extends RevisionListRow {
  body: string | null;
}

/**
 * A path segment as a `revision_id`, or null when it is not a plain positive
 * integer. The same shape as index.ts's own `readPositiveInt`, duplicated
 * rather than shared: index.ts is the router that imports every handler
 * module, so a handler importing back from it would run the dependency the
 * other way (see the comment on D1_LIKE_PATTERN_BYTE_LIMIT in videos.ts for
 * the same call on a smaller duplication).
 */
export function readRevisionId(segment: string): number | null {
  if (!/^[1-9]\d*$/.test(segment)) return null;

  const value = Number(segment);

  return Number.isSafeInteger(value) ? value : null;
}

/** GET /admin/api/revisions/:id - one revision's full row, `body` parsed rather than left as a JSON string. 404 when there is none. */
export async function getRevision(env: Env, revisionId: number): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT revision_id, entity, entity_key, action, body, created_via, created_at
       FROM revision
      WHERE revision_id = ?1`,
  )
    .bind(revisionId)
    .first<RevisionRow>();

  if (row === null) return noRevisionResponse(revisionId);

  return jsonResponse({
    revision: {
      ...presentListed(row),
      body: row.body === null ? null : (JSON.parse(row.body) as Record<string, unknown>),
    },
  });
}

/** The 404 for a revision that is not there. */
export function noRevisionResponse(revisionId: number | string): Response {
  return refuse(404, refusal('この版が見つかりません', `no revision ${revisionId}`));
}
