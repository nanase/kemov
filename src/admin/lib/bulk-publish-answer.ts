/**
 * What a まとめて公開 request answers (#321), shared by the worker that
 * writes it and the screen that reads it. One request publishes every row
 * it is sent, so that the public JSON is written once for all of them.
 */

/** The most rows one request takes. The screen sends more as several requests. */
export const BULK_PUBLISH_LIMIT = 100;

/**
 * What became of one row:
 *
 * - `published`: this request published it
 * - `already_published`: published by the time the request read it, and
 *   nothing was sent for it
 * - `refused`: publishing's own check refused it, and nothing was written
 * - `failed`: it was let through, but something after that failed - another
 *   screen saved or deleted it between the read and the write, or the public
 *   JSON could not be brought up to date with it
 * - `stopped`: it could not be gone on from - not there when the request
 *   read it, or not what a save accepts any more, or the public JSON could
 *   not be written at all. The rows after it are not in the answer, and were
 *   not tried
 */
export type BulkRowResult = 'published' | 'already_published' | 'refused' | 'failed' | 'stopped';

export interface BulkRowAnswer<K> {
  key: K;
  result: BulkRowResult;
  /** The sentence for the screen, for every result but `published` and `already_published`. */
  error?: string;
}

/** The answer: the rows the request got to, in the order they were sent. */
export interface BulkPublishAnswer<K> {
  rows: BulkRowAnswer<K>[];
  /**
   * The public JSON could not be brought up to date with what was recorded
   * after the batch - whether or not any row of it was. The screen sends no
   * more rows after it.
   */
  behind: boolean;
}
