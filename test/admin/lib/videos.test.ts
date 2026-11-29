import {
  AVAILABILITY_LABEL,
  emptyOverrideFields,
  fieldForSaveError,
  overridesNothing,
  toOverrideFormFields,
  fieldsAfterReload,
  savedOverrideFields,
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

describe('savedOverrideFields and fieldsAfterReload', () => {
  const override: VideoOverride = {
    videoId: 'vid1',
    title: '上書き後の題',
    type: null,
    availability: null,
    memo: null,
    updatedAt: '2026-09-01T00:00:00Z',
  };
  const saved = savedOverrideFields(override);

  test('gives empty fields for a video with no override', () => {
    expect(savedOverrideFields(null)).toEqual(emptyOverrideFields());
    expect(saved).toEqual(toOverrideFormFields(override));
  });

  test('takes what was read while the fields are still as they were set', () => {
    const read = { ...saved, title: '別の画面で保存した題' };

    expect(fieldsAfterReload(saved, saved, read)).toEqual(read);
  });

  test('keeps a field typed into since it was set, and takes what was read for the rest', () => {
    const typed = { ...saved, memo: 'メモ' };
    const read = { ...saved, title: '別の画面で保存した題', availability: 'private' };

    expect(fieldsAfterReload(typed, saved, read)).toEqual({ ...read, memo: 'メモ' });
    expect(fieldsAfterReload(typed, saved, savedOverrideFields(null))).toEqual({
      ...emptyOverrideFields(),
      memo: 'メモ',
    });
  });

  test('takes what a save stored when nothing was typed after it was sent', () => {
    const sent = { ...saved, title: '送った題' };

    expect(fieldsAfterReload(sent, sent, { ...sent, title: '送った題（整えた後）' })).toEqual({
      ...sent,
      title: '送った題（整えた後）',
    });
  });
});
