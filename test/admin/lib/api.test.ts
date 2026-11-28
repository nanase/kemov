import { AdminApiError, errorDetail, getJson, postJson, putJson, writesSettled } from '@/admin/lib/api';

describe('AdminApiError', () => {
  // #291: `call` passes its own English description when fetch itself fails.
  test('says the server could not be reached, and keeps the description as the detail', () => {
    const error = new AdminApiError(0, '/genet/streams could not be reached: TypeError: Failed to fetch');

    expect(error.message).toEqual('サーバーに接続できませんでした');
    expect(error.detail).toEqual('/genet/streams could not be reached: TypeError: Failed to fetch');
  });

  test('reads a single error field', () => {
    const error = new AdminApiError(400, { error: '動画 ID を書いてください' });

    expect(error.message).toEqual('動画 ID を書いてください');
  });

  test('joins multiple errors', () => {
    const error = new AdminApiError(400, {
      errors: ['title must not be empty', 'publishedAt must be YYYY-MM-DDTHH:MM:SSZ'],
    });

    expect(error.message).toEqual('title must not be empty / publishedAt must be YYYY-MM-DDTHH:MM:SSZ');
  });

  test('does not take an answer whose body is a string for a failed connection', () => {
    const error = new AdminApiError(502, 'Bad Gateway');

    expect(error.message).toEqual('処理に失敗しました');
    expect(error.detail).toEqual('Bad Gateway');
  });

  test('says the request failed when the body names nothing', () => {
    const error = new AdminApiError(500, null);

    expect(error.message).toEqual('処理に失敗しました');
    expect(error.status).toEqual(500);
  });
});

// #299: the worker's message for a row another screen changed is for logs.
describe('AdminApiError for a 409 the worker marks changedElsewhere', () => {
  const error = new AdminApiError(409, { error: 'footprints event 2 is no longer a draft', changedElsewhere: true });

  test('says it in Japanese, not in the worker message', () => {
    expect(error.message).toEqual('別の画面で変更されたため保存できませんでした');
    expect(error.changedElsewhere).toBe(true);
  });

  test('keeps the worker message for any other 409', () => {
    const other = new AdminApiError(409, { error: 'この動画 ID の配信は既に存在します' });

    expect(other.message).toEqual('この動画 ID の配信は既に存在します');
    expect(other.changedElsewhere).toBe(false);
  });
});

// #291: the worker's `error` is in Japanese for the screen; `detail` keeps the
// English that says which value was refused.
describe('AdminApiError detail', () => {
  test('reads the detail beside the error', () => {
    const error = new AdminApiError(400, { error: '色の形式が正しくありません', detail: 'colorBack must be #RRGGBB' });

    expect([error.message, error.detail]).toEqual(['色の形式が正しくありません', 'colorBack must be #RRGGBB']);
  });

  test('answers null when the body has none', () => {
    expect(new AdminApiError(404, { error: 'nope' }).detail).toBeNull();
    expect(new AdminApiError(400, { error: 'nope', detail: 3 }).detail).toBeNull();
  });
});

describe('errorDetail', () => {
  test('is the detail when the worker gave one', () => {
    expect(
      errorDetail(new AdminApiError(400, { error: '日付の形式が正しくありません', detail: 'from must be YYYY-MM-DD' })),
    ).toEqual('from must be YYYY-MM-DD');
  });

  test('is the message otherwise', () => {
    expect(errorDetail(new AdminApiError(400, { error: 'name must be a non-empty string' }))).toEqual(
      'name must be a non-empty string',
    );
    expect(errorDetail(new Error('boom'))).toEqual('boom');
    expect(errorDetail('plain')).toEqual('plain');
  });
});

describe('writesSettled', () => {
  /** Each request the server holds, answered when its `answer` is called. */
  let answers: Map<string, (response: Response) => void>;

  beforeEach(() => {
    answers = new Map();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        (input, init) => new Promise((resolve) => answers.set(`${init?.method ?? 'GET'} ${String(input)}`, resolve)),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function answer(request: string, status = 200): void {
    answers.get(request)!(new Response('{}', { status }));
  }

  /** Whether `promise` has settled, after the requests' own answers have been read. */
  async function settled(promise: Promise<unknown>): Promise<boolean> {
    let done = false;

    void promise.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve));

    return done;
  }

  test('resolves at once with no write on its way, a read included', async () => {
    void getJson('/members');

    expect(await settled(writesSettled())).toBe(true);
  });

  test('waits for every write on its way, refused or not', async () => {
    void postJson('/a', {}).catch(() => {});
    void putJson('/b', {});

    const waiting = writesSettled();

    answer('POST /admin/api/a', 409);
    expect(await settled(waiting)).toBe(false);

    answer('PUT /admin/api/b');
    expect(await settled(waiting)).toBe(true);
  });
});
