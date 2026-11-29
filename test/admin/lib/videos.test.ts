import {
  AVAILABILITY_LABEL,
  emptyOverrideFields,
  fieldForSaveError,
  overridesNothing,
  toOverrideFormFields,
  fieldsOnReadAgain,
  savedOverrideFields,
  typedAfterWrite,
  TYPE_LABEL,
  videosQuery,
  type VideoOverride,
} from '@/admin/lib/videos';

describe('TYPE_LABEL and AVAILABILITY_LABEL', () => {
  test('cover every value the schema allows', () => {
    expect(TYPE_LABEL).toEqual({ video: '動画', streaming: '配信', shorts: 'ショート' });
    expect(AVAILABILITY_LABEL).toEqual({
      public: '公開',
      membership: 'メンバー限定',
      private: '非公開',
      unavailable: '削除・不明',
    });
  });
});

describe('toOverrideFormFields', () => {
  test('carries over title/type/availability/memo, leaving out videoId/updatedAt/videoTitle', () => {
    const override: VideoOverride = {
      videoId: 'vid1',
      title: '上書き後の題',
      type: 'streaming',
      availability: null,
      memo: 'メモ',
      updatedAt: '2026-09-01T00:00:00Z',
      videoTitle: '収集した題',
    };

    expect(toOverrideFormFields(override)).toEqual({
      title: '上書き後の題',
      type: 'streaming',
      availability: null,
      memo: 'メモ',
    });
  });
});

describe('emptyOverrideFields', () => {
  test('starts with every field null', () => {
    expect(emptyOverrideFields()).toEqual({ title: null, type: null, availability: null, memo: null });
  });
});

describe('overridesNothing', () => {
  test('is true when title/type/availability are all null, even with a memo', () => {
    expect(overridesNothing({ title: null, type: null, availability: null, memo: null })).toEqual(true);
    expect(overridesNothing({ title: null, type: null, availability: null, memo: 'x' })).toEqual(true);
  });

  test('is false once any of title/type/availability is set', () => {
    expect(overridesNothing({ title: 'x', type: null, availability: null, memo: null })).toEqual(false);
    expect(overridesNothing({ title: null, type: 'streaming', availability: null, memo: null })).toEqual(false);
    expect(overridesNothing({ title: null, type: null, availability: 'public', memo: null })).toEqual(false);
  });
});

describe('fieldForSaveError', () => {
  test.each([
    ['title must be a non-empty string or null', 'title'],
    ['type must be one of video, streaming, shorts, or null', 'type'],
    ['availability must be one of public, membership, private, unavailable, or null', 'availability'],
  ])('maps %s to %s', (message, field) => {
    expect(fieldForSaveError(message)).toEqual(field);
  });

  test('answers null for a message naming no field this screen tracks', () => {
    expect(fieldForSaveError('at least one of title, type and availability must not be null')).toBeNull();
  });
});

describe('videosQuery', () => {
  test("is empty for no title and the worker's own sort, newest first", () => {
    expect(videosQuery('  ')).toEqual('');
    expect(videosQuery('', { key: 'publishedAt', dir: 'desc' })).toEqual('');
  });

  test('names the trimmed title and a sort other than the default', () => {
    expect(videosQuery(' 歌枠 ')).toEqual(`?q=${encodeURIComponent('歌枠')}`);
    expect(videosQuery('', { key: 'publishedAt', dir: 'asc' })).toEqual('?sort=publishedAt&dir=asc');
    expect(videosQuery('a', { key: 'title', dir: 'desc' })).toEqual('?q=a&sort=title&dir=desc');
  });
});

describe('savedOverrideFields', () => {
  test('gives empty fields for a video with no override, and the override otherwise', () => {
    const override: VideoOverride = {
      videoId: 'vid1',
      title: '上書き後の題',
      type: null,
      availability: null,
      memo: null,
      updatedAt: '2026-09-01T00:00:00Z',
    };

    expect(savedOverrideFields(null)).toEqual(emptyOverrideFields());
    expect(savedOverrideFields(override)).toEqual(toOverrideFormFields(override));
  });
});

describe('fieldsOnReadAgain', () => {
  const fields = { ...emptyOverrideFields(), title: '打った題', memo: '前のメモ' };
  const read = { ...emptyOverrideFields(), title: '別の画面の題', memo: '別の画面のメモ' };

  test('keeps the fields typed into, and takes what was read for the rest', () => {
    expect(fieldsOnReadAgain(fields, new Set(['title']), read)).toEqual({ ...read, title: '打った題' });
  });

  test('takes what was read for every field when none was typed into', () => {
    expect(fieldsOnReadAgain(fields, new Set(), read)).toEqual(read);
  });

  test('keeps a field typed into even when it happens to equal what was read before', () => {
    expect(fieldsOnReadAgain({ ...read, title: 'T0' }, new Set(['title']), read).title).toBe('T0');
  });
});

describe('typedAfterWrite', () => {
  const sent = { ...emptyOverrideFields(), title: '送った題', memo: 'メモ' };

  test('lets go of the fields stored as they are', () => {
    expect(typedAfterWrite(new Set(['title', 'memo']), sent, sent)).toEqual(new Set());
  });

  test('keeps a field typed into after the write was sent', () => {
    expect(typedAfterWrite(new Set(['title', 'memo']), { ...sent, memo: '後で打ったメモ' }, sent)).toEqual(
      new Set(['memo']),
    );
  });

  test('never marks a field that was not typed into', () => {
    expect(typedAfterWrite(new Set(), { ...sent, title: '読み直しで入った題' }, sent)).toEqual(new Set());
  });
});
