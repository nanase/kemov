import type { LiveStream } from '@/type/api';

/** What is on air now, what starts within the hour, and what starts later today. */
export type AnnouncementKind = 'live' | 'soon' | 'today';

export interface Announcement {
  kind: AnnouncementKind;
  channelId: string;
  videoId: string;
  title: string;
  /** `HH:MM` in JST for the two that have not started; empty while on air. */
  time: string;
}

const HOUR_MS = 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * HOUR_MS;

function jstDay(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

function jstClock(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(11, 16);
}

/**
 * The announcements, in the order they are shown: on air, then within the
 * hour, then the rest of today.
 *
 * A stream scheduled for tomorrow or later is left out. The row is the top of
 * a page about what has happened, and a date two days out reads as something
 * to do rather than something to watch (2026-09-18).
 */
export function announcementsOf(streams: readonly LiveStream[], now: number): Announcement[] {
  const order: Record<AnnouncementKind, number> = { live: 0, soon: 1, today: 2 };

  const rows = streams.flatMap<Announcement>((stream) => {
    const common = { channelId: stream.channelId, videoId: stream.videoId, title: stream.title };

    if (stream.state === 'live') return [{ ...common, kind: 'live', time: '' }];

    const scheduled = stream.scheduledStartTime?.valueOf();

    if (scheduled === undefined) return [];
    if (jstDay(scheduled) !== jstDay(now)) return [];

    return [{ ...common, kind: scheduled - now <= HOUR_MS ? 'soon' : 'today', time: jstClock(scheduled) }];
  });

  return rows.sort((a, b) => order[a.kind] - order[b.kind]);
}
