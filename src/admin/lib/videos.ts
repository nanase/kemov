/**
 * Pure logic for the 配信・動画 screen (#144's data screens task) - the
 * labels the mock gives `type`/`availability`, which field a failed save is
 * about, and whether a set of override fields amounts to "no override at
 * all" (worker/src/admin/video-overrides.ts's own rule: an override with
 * every column null is refused with 400, so saving one this screen has
 * cleared to nothing must delete it instead of sending that PUT).
 */

import type { SortState } from './table-sort';

/** `present()`'s own shape in `worker/src/admin/videos.ts`. */
export interface CollectedVideo {
  videoId: string;
  channelId: string;
  title: string;
  publishedAt: string;
  type: string | null;
  availability: string;
  hasOverride: boolean;
}

/** `present()`'s own shape in `worker/src/admin/video-overrides.ts`. */
export interface VideoOverride {
  videoId: string;
  title: string | null;
  type: string | null;
  availability: string | null;
  memo: string | null;
  updatedAt: string;
  videoTitle?: string;
}

export interface OverrideFormFields {
  title: string | null;
  type: string | null;
  availability: string | null;
  memo: string | null;
}

export function emptyOverrideFields(): OverrideFormFields {
  return { title: null, type: null, availability: null, memo: null };
}

export function toOverrideFormFields(override: VideoOverride): OverrideFormFields {
  return { title: override.title, type: override.type, availability: override.availability, memo: override.memo };
}

/** Whether `fields` overrides nothing - `title`/`type`/`availability` are all null, the same condition `saveVideoOverride` refuses with 400. `memo` alone does not count: the row it would leave behind has nothing left to say about the video. */
export function overridesNothing(fields: OverrideFormFields): boolean {
  return fields.title === null && fields.type === null && fields.availability === null;
}

/** The fields `override` gives the panel: empty for a video with no override. */
export function savedOverrideFields(override: VideoOverride | null): OverrideFormFields {
  return override === null ? emptyOverrideFields() : toOverrideFormFields(override);
}

/** A field of the panel. */
export type OverrideFormKey = keyof OverrideFormFields;

const FORM_KEYS: readonly OverrideFormKey[] = ['title', 'type', 'availability', 'memo'];

/**
 * The panel's fields after the open video is read again (#322): a sort, a
 * search, a reload or a write. Each field `typed` holds - typed into, toggled
 * or chosen by a person since it was last saved - stays as it is; every other
 * field takes what was read, so a change another screen saved shows. Nothing
 * here compares values, so the order a read and a write come back in does not
 * matter.
 */
export function fieldsOnReadAgain(
  fields: OverrideFormFields,
  typed: ReadonlySet<OverrideFormKey>,
  saved: OverrideFormFields,
): OverrideFormFields {
  const pick = (key: OverrideFormKey): string | null => (typed.has(key) ? fields[key] : saved[key]);

  return { title: pick('title'), type: pick('type'), availability: pick('availability'), memo: pick('memo') };
}

/**
 * The fields still typed into once a write went through: those whose value
 * differs from what was sent, typed into after it was sent. The rest were
 * stored, and take what is read next.
 */
export function typedAfterWrite(
  typed: ReadonlySet<OverrideFormKey>,
  fields: OverrideFormFields,
  sent: OverrideFormFields,
): Set<OverrideFormKey> {
  return new Set(FORM_KEYS.filter((key) => typed.has(key) && fields[key] !== sent[key]));
}

export const TYPE_LABEL: Readonly<Record<string, string>> = { video: '動画', streaming: '配信', shorts: 'ショート' };
export const AVAILABILITY_LABEL: Readonly<Record<string, string>> = {
  public: '公開',
  membership: 'メンバー限定',
  private: '非公開',
  unavailable: '削除・不明',
};

export const TYPES = ['video', 'streaming', 'shorts'] as const;
export const AVAILABILITIES = ['public', 'membership', 'private', 'unavailable'] as const;

export type OverrideFieldKey = 'title' | 'type' | 'availability';

const FIELD_MARKERS: readonly [RegExp, OverrideFieldKey][] = [
  [/^title\b/, 'title'],
  [/^type\b/, 'type'],
  [/^availability\b/, 'availability'],
];

export function fieldForSaveError(detail: string): OverrideFieldKey | null {
  for (const [pattern, field] of FIELD_MARKERS) {
    if (pattern.test(detail)) return field;
  }

  return null;
}

export type VideoSortKey = 'title' | 'publishedAt' | 'type' | 'availability' | 'override';

/**
 * The list is sorted by the worker (#322): it answers only the first page of
 * the order asked for, and sorting that page on the screen would not reach
 * the rest. Newest first is the worker's own default.
 */
export const VIDEO_SORT: SortState<VideoSortKey> = { key: 'publishedAt', dir: 'desc' };

/** `GET /admin/api/videos`'s query string for a title substring and a sort - '' when neither changes anything. */
export function videosQuery(q: string, sort: SortState<VideoSortKey> = VIDEO_SORT): string {
  const params = new URLSearchParams();

  if (q.trim() !== '') params.set('q', q.trim());
  if (sort.key !== VIDEO_SORT.key || sort.dir !== VIDEO_SORT.dir) {
    params.set('sort', sort.key);
    params.set('dir', sort.dir);
  }

  const qs = params.toString();

  return qs === '' ? '' : `?${qs}`;
}
