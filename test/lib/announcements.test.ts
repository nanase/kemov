import dayjs from '@nanase/alnilam/dayjs';

import { announcementsOf } from '@/lib/announcements';
import type { LiveStream } from '@/type/api';

describe('announcementsOf', () => {
  const now = Date.parse('2026-09-18T03:00:00Z'); // 12:00 JST
  const stream = (over: Partial<LiveStream>): LiveStream => ({
    videoId: 'v1',
    channelId: 'UCa',
    title: '配信',
    state: 'upcoming',
    scheduledStartTime: dayjs('2026-09-18T10:00:00Z'),
    actualStartTime: null,
    fetchedAt: dayjs('2026-09-18T03:00:00Z'),
    ...over,
  });

  test('puts what is on air first', () => {
    const rows = announcementsOf(
      [
        stream({ videoId: 'soon', scheduledStartTime: dayjs('2026-09-18T03:30:00Z') }),
        stream({ videoId: 'live', state: 'live' }),
      ],
      now,
    );

    expect(rows.map((r) => r.videoId)).toEqual(['live', 'soon']);
  });

  test('calls the next hour soon and the rest of today today', () => {
    const rows = announcementsOf(
      [
        stream({ videoId: 'in59', scheduledStartTime: dayjs('2026-09-18T03:59:00Z') }),
        stream({ videoId: 'in61', scheduledStartTime: dayjs('2026-09-18T04:01:00Z') }),
      ],
      now,
    );

    expect(rows.map((r) => [r.videoId, r.kind])).toEqual([
      ['in59', 'soon'],
      ['in61', 'today'],
    ]);
  });

  test('writes the start in Japan time', () => {
    const rows = announcementsOf([stream({ scheduledStartTime: dayjs('2026-09-18T10:00:00Z') })], now);

    expect(rows[0]!.time).toEqual('19:00');
  });

  // The day is the Japanese one, so 21:00 JST is today even though it is
  // 12:00 UTC and tomorrow is already 00:30 JST.
  test('goes by the Japanese day', () => {
    const late = announcementsOf([stream({ scheduledStartTime: dayjs('2026-09-18T12:00:00Z') })], now);
    const tomorrow = announcementsOf([stream({ scheduledStartTime: dayjs('2026-09-18T15:30:00Z') })], now);

    expect(late).toHaveLength(1);
    expect(tomorrow).toHaveLength(0);
  });

  test('leaves out an upcoming stream with no time on it', () => {
    expect(announcementsOf([stream({ scheduledStartTime: null })], now)).toHaveLength(0);
  });
});
