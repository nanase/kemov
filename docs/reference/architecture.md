# 全体の構成

収集・API・管理サイト・公開サイトの配信は、1 つの Cloudflare Worker が受け持ちます。コードは `worker/` にあり、`src/` のフロントエンドとは分かれています。設定はリポジトリのルートの `wrangler.toml` にあります。

この文書は、要求の受け分け、収集、デプロイの仕組みと、そうした理由を扱います。ページごとの仕様は issue にあり、[仕様の索引](#仕様の索引) から辿れます。

## ディレクトリ

```text
worker/src/collector/   定期的に動く収集のジョブ
worker/src/api/         公開の HTTP API（/api）
worker/src/admin/       管理サイトの API（/admin/api）
worker/src/pages/       /members/<id> と /videos/<id>
worker/src/lib/         共有のコード
worker/test/            テスト
```

## 要求の受け分け

`wrangler.toml` は `dist/` を worker の静的アセットとして宣言しています。`bun wrangler deploy` は、ビルドしたサイトを `/api` に答えるコードと一緒にアップロードします。別のプロジェクトも GitHub Pages もありません。

Cloudflare は、ビルドしたファイルに一致する要求をそのまま返し、worker を起こしません。worker の `fetch` に届くのは、ファイルの無いパスと、`run_worker_first` に載せたパスだけです。サイトと API の境目は、ダッシュボードのルート設定ではなく、コードの分岐で決まります。

```mermaid
flowchart TD
  req["要求"] --> first{"run_worker_first に<br/>載ったパスか"}
  first -- いいえ --> file{"dist/ のファイルに<br/>一致するか"}
  file -- はい --> asset["Cloudflare が<br/>ファイルを返す"]
  file -- いいえ --> redirect
  first -- はい --> redirect
  subgraph W["worker の fetch（上から順に試す）"]
    direction TB
    redirect["転送するパス<br/>worker/src/lib/site.ts"] --> themed["配色を書き込むページ<br/>worker/src/lib/theme.ts"]
    themed --> dynamic["/members/&lt;id&gt; と /videos/&lt;id&gt;<br/>worker/src/pages/"]
    dynamic --> admin["/admin 以下<br/>worker/src/admin/"]
    admin --> api["それ以外<br/>worker/src/api/"]
  end
  classDef edge fill:#f6efe0,stroke:#c9ad6e,color:#2b2413
  classDef step fill:#e3f1ed,stroke:#7fb5aa,color:#12302a
  class req,first,file,asset edge
  class redirect,themed,dynamic,admin,api step
  style W fill:#f3f9f7,stroke:#b5d3cc,color:#12302a
```

各段は、自分の受け持つパスでなければ次の段へ渡します。最後の `worker/src/api/` は、`/api` の下に無いパスにも 404 の JSON を返します。

`/admin` を `/api` より先に分けるのは、#141 で読みと書きの経路を分けたためです。`/api` は公開で、キャッシュされ、読むだけです。`/admin/api` は Cloudflare Access の後ろにあり、書き込みを受けます。`/api` の処理は読み以外のメソッドをすべて拒むので、`/admin` のパスが届いてはなりません。管理サイトの仕組みは [管理サイト](admin.md) に、2 つの API のエンドポイントは [公開の API](api/public.md) と [管理サイトの API](api/admin.md) にあります。

## 公開ページ

公開ページは、Vite が `src/` の下の `index.html` ごとにビルドします。どのページをビルドするかは `vite.config.ts` の `build.rollupOptions.input` が決めます。

| ページ             | URL             | ソース             |
| ------------------ | --------------- | ------------------ |
| けもV あしあと     | `/`             | `src/`             |
| 統計               | `/stats/`       | `src/stats/`       |
| メンバー           | `/members/`     | `src/members/`     |
| 配信・動画         | `/videos/`      | `src/videos/`      |
| ジェネット楽曲一覧 | `/genet/music/` | `src/genet/music/` |

URL とページ同士の遷移は、#137 の [確定した内容](https://github.com/nanase/kemov/issues/137#issuecomment-5704568645) が決めています。

### `/members/<id>` と `/videos/<id>`

`/members/<チャンネル ID>` と `/videos/<動画 ID>` は、メンバー 1 人、配信・動画 1 本を指す固定リンクです（#137）。共有したときに、サイトの題ではなくその名前が出るようにするためにあります。

ビルドしたページは `dist/members/index.html` と `dist/videos/index.html` の 1 つずつで、`vite.config.ts` が `src/members/` と `src/videos/` から作ります。`worker/src/pages/index.ts` は、`ASSETS` が `/members/` や `/videos/` で返すページを、要求された ID に合わせて書き換えます。`/members/<id>` にちょうど一致するファイルは無いので、Cloudflare は `/api/*` と同じように worker を起こします。

`wrangler.toml` の `[assets]` に `binding = "ASSETS"` があるのはこのためです。`directory` だけでは、Cloudflare が一致したファイルを返せるだけで、worker からファイルを取る手段がありません。`env.ASSETS.fetch()` は、Cloudflare が返すのと同じビルド済みのファイルを読みます。

ID は、D1 に問い合わせる前に YouTube の ID の形と照らします。チャンネルは `UC` に 22 文字が続く形、動画は 11 文字です。形が合わなければ、問い合わせずに 404 を返します。形が合っていても、D1 に行が無ければ 404 を返します。

行が見つかれば、ページの `<title>`・`og:title`・`og:url` を `HTMLRewriter` で書き換え、`ETag` を外します。`ETag` は書き換える前の本文を指しているので、残すと条件付きの要求に、違う題の本文で `304` を返すおそれがあります。

## 配色と cookie

閲覧者が選んだ `light` か `dark`（`ThemeToggle`）は、2 か所に残ります。1 つはページのスクリプトが読む `localStorage` で、もう 1 つは worker が読む同じ名前の cookie `kemov-theme` です（#182）。

cookie があるのは、ブラウザがページを読み解く前に、`color-scheme` の meta からキャンバスを塗るためです。その meta は `light dark` なので、OS がダークのままライトを選んだ閲覧者には、ページを移るたびに暗い画面が 1 コマ見えていました。ページの中のスクリプトでは、どれだけ早く動かしても防げません。

`worker/src/lib/theme.ts` は、ビルドした HTML のページを `HTMLRewriter` で返します。cookie が `light` か `dark` なら、`<html>` に `data-theme` を付け、`color-scheme` の meta をその値に絞ります。cookie が無いとき、`system` のとき、`light` でも `dark` でもないときは、手を加えずに返します。この判定は `src/shell/theme.ts` の `themeFromCookieHeader` だけが行い、フロントエンドと worker の両方がそれを呼びます。

- cookie は `light` か `dark` しか持たず、誰かを特定しない
  - 属性は `Path=/; SameSite=Lax; Secure` で、`Max-Age` は 1 年
  - スクリプトが書くので `HttpOnly` ではない
  - `system` は cookie が無い状態で表す
  - どこにも記録しない
- `head.html` のインラインのスクリプトは、cookie が無いか、保存した設定と食い違うときに、保存した設定を cookie へ写す
  - これが無いと、cookie ができる前に選んだ閲覧者は cookie を持てず、cookie の期限が切れた閲覧者はトグルを押し直すまでちらつく
  - そうした閲覧者は、デプロイ後の最初の訪問でだけ暗い画面を 1 コマ見る。2 回目からは正しく出る
- `wrangler.toml` の `run_worker_first` と `worker/src/lib/themed-pages.ts` は、同じ HTML のパスを並べる
  - `test/worker-config.test.ts` が、2 つが互いに一致し、`vite.config.ts` がビルドするページとも一致することを確かめる
  - ここに載せたパスは、ページを 1 回見るたびに worker を 1 回起こす
  - ハッシュ付きのスクリプト・スタイルシート・フォント・画像は載せず、worker を起こさずに返す
  - `/admin/` は載せない。ライトしか無いため
  - `color-scheme` の meta を持つページを足すときは、両方の一覧に足す
- 応答は `Cache-Control: private, no-cache` と `Vary: Cookie` を付け、`ETag` を付けない
  - 本文が cookie で変わるので、共有のキャッシュに置いてはならない
  - ファイルの `ETag` で `304` を返すと、別の設定向けに書いたページが残る
  - `no-store` にしないのは、ブラウザによっては戻る・進むでページを復元しなくなるため

## セキュリティヘッダー

公開サイトと管理サイトのすべての HTML 応答に、フレームへの埋め込みの禁止（`X-Frame-Options: DENY` と CSP の `frame-ancestors 'none'`）と、CSP を付けます。値は `public/_headers` の 1 か所に書きます。

- `public/_headers` は、ビルドで `dist/` に写され、Workers Static Assets が読む
  - worker を起こさずに返すファイルにも、worker が `ASSETS` から取って返すページ（配色を書き込むページ、`/members/<id>`、`/videos/<id>`、`/admin/*`）にも効く
  - worker は何も足さない。`ASSETS` の応答のヘッダーをそのまま引き継ぐ
  - `wrangler dev` で、この 3 通りのどれにも付くことを確かめた
- 規則は `/*` の 1 つだけにする
  - Cloudflare は、パスに合う規則のヘッダーをすべて足し合わせる。`/admin/*` に別の規則を足すと、応答に CSP が 2 つ付いて両方に従うことになる
  - 公開ページと管理画面が読むものは同じなので、方針も同じにしている

CSP は、ビルド結果と各ページが実際に読むものを数えて決めました。

| ディレクティブ                          | 値                                                                | 理由                                                                                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `default-src`                           | `'self'`                                                          | 書いていない種類は自分のオリジンだけ                                                                                                                               |
| `script-src`                            | `'self'`、`https://static.cloudflareinsights.com`、1 つのハッシュ | アクセス計測（Cloudflare Web Analytics）のスクリプトと、`head.html` のインラインのスクリプトを許す。インラインは本文の sha256 で許し、`'unsafe-inline'` は使わない |
| `style-src`                             | `'self' 'unsafe-inline'`                                          | `head.html` とビルドした HTML にインラインの `<style>` があり、画面の部品が `style` 属性を使う                                                                     |
| `img-src`                               | `'self' data:`                                                    | サムネイルとアイコンは `/api/image` の中継から読む。CSS が `data:` の SVG を背景に使う                                                                             |
| `font-src`                              | `'self'`                                                          | `vite-plugin-webfont-dl` がビルド時にフォントを `dist/assets/` へ取り込むので、Google は要らない                                                                   |
| `connect-src`                           | `'self'`                                                          | `fetch` の先は `/api` と `/admin/api`、アクセス計測の送信先は `/cdn-cgi/rum` で、どれも自分のオリジン                                                              |
| `frame-src`                             | `https://www.youtube-nocookie.com`                                | 曲の詳細の埋め込みプレーヤー（`getEmbedURL`）。フレームはこれだけ                                                                                                  |
| `object-src`、`base-uri`、`form-action` | `'none'`、`'self'`、`'self'`                                      | `default-src` に引き継がれない指定                                                                                                                                 |
| `frame-ancestors`                       | `'none'`                                                          | 他のページへの埋め込みを禁じる。これも `default-src` に引き継がれない                                                                                              |

- ハッシュは、`src/shell/head.html` のインラインのスクリプトの本文から計算した値
  - スクリプトを書き換えたら、ハッシュも書き換える。`test/security-headers.test.ts` が、ページが持つインラインのスクリプトのハッシュと `public/_headers` のハッシュが過不足なく一致することを確かめる
  - モジュールのスクリプトは、vite が `dist/assets/` のファイルに出すので `'self'` で足りる
- アクセス計測のスクリプトのタグは、このリポジトリには無い。Cloudflare がゾーンの設定に従って HTML に挿入する（#345）
  - パスには版の文字列が付き、更新で変わるので、ホストだけを許す
  - 中身は、Cloudflare がタグに付ける `integrity` で確かめられる
  - 計測をやめるときは、Cloudflare の設定で挿入を止め、`script-src` からもホストを外す
- 外部の画像やスクリプトを足すときは、まず `/api/image` のような自前の経路で済むかを考える。足すなら、その origin を該当するディレクティブへ足し、上の表も直す
- `vite` の開発サーバーは `_headers` を読まないので、ヘッダーは付かない。`wrangler dev` で確かめる
  - `wrangler dev` は `http://localhost` なので、`https:` だけを許す `frame-src` が曲の詳細の埋め込みを塞ぐ。本番は https なので影響しない

## 収集

収集のジョブは、`wrangler.toml` の `[triggers]` の cron で動きます。どの cron がどのジョブを動かすかは `worker/src/collector/index.ts` の `jobsByCron` が決めます。1 つのジョブが失敗しても、同じ回の他のジョブは止まりません。

| ジョブ         | 周期                            | 読むもの                                                     |
| -------------- | ------------------------------- | ------------------------------------------------------------ |
| channel-stats  | 10 分ごと                       | YouTube Data API の `Channels.list`                          |
| video-discover | 10 分ごと                       | `PlaylistItems.list`、新しい動画があれば `Videos.list`       |
| video-update   | 10 分ごと                       | `Videos.list`                                                |
| chat-replay    | 1 分ごと                        | YouTube の画面が使う、チャットのリプレイの内部エンドポイント |
| backup         | 毎日 00:20 UTC（日本時間 9:20） | D1                                                           |
| retention      | 毎時 0 分                       | D1                                                           |

retention は 30 日を過ぎたデータを消します（[データ](data.md#30-日を過ぎたデータの削除)）。cron を足さず、10 分ごとの回のうち毎時 0 分の回で動きます。

channel-stats と video-discover は、回のたびに `channel` の全行を読み直します。`channel` に行が増えれば、次の回からそのチャンネルも読みます。

### チャットのリプレイを待つ仕組み

YouTube は、配信が終わってしばらくしてからチャットのリプレイを作ります。それまでの応答は、リプレイが無い配信と見分けがつきません。そのため、chat-replay はリプレイが無い応答をすぐには信じません（#343）。

- 終了から 48 時間以内なら、30 分後に読み直す
- 48 時間を過ぎても無ければ、「リプレイが無い」と確定し、以後は読まない

`/api/health` は、読み直しを待っている配信を `waiting` に数えます。`recentlyWithoutReplay` は、直近 7 日に「リプレイが無い」と確定した配信の本数です。削除や非公開で見られなくなった動画は数えません。5 本以上あると、chat-replay の `stale` が `true` になり、503 を返します。リプレイの無い配信は珍しいので、急に増えたときは読み方の誤りを疑います。

### YouTube Data API のクォータ

YouTube Data API の 1 日の上限は 10,000 units です（#58）。`Channels.list`・`PlaylistItems.list`・`Videos.list` は、どれも 1 回 1 unit を使います（根拠: YouTube Data API のドキュメント）。10 分ごとの回は、1 日に 144 回あります。チャンネル数を N とすると、1 日の消費は次のとおりです。

| ジョブ         | 1 回あたりの呼び出し                           | 1 日の units           |
| -------------- | ---------------------------------------------- | ---------------------- |
| channel-stats  | `Channels.list` を 1 回（50 チャンネルまで）   | 144                    |
| video-discover | `PlaylistItems.list` をチャンネルごとに 1 回   | 144 × N                |
| video-discover | 新しい動画があった回だけ `Videos.list` を 1 回 | 新しい動画がある回の数 |
| video-update   | `Videos.list` を 1 回（50 本まで）             | 144                    |

合計はおよそ 144 × (N + 2) units です。メンバーが 1 人増えると、1 日 144 units 増えます。チャットのリプレイは Data API を使わないので、クォータを消費しません。

## デプロイ

`Deploy` ワークフローが、worker とサイトをまとめてデプロイします。`main` への push のたびに動き、Actions のタブから手で動かすこともできます。

#70 まではワークフローが 2 つありました。2 つあると、片方だけが成功することがあります。実際に、worker がシークレットを 1 つも登録しないままデプロイに成功し、2 時間半のあいだ何も収集されませんでした。

ビルドの出力はコミットしません。`bun run build` は `dist/` に書き、`dist/` は git が無視します。

```mermaid
flowchart LR
  check["check<br/>型検査とテスト"] --> build["サイトをビルド"]
  subgraph D["deploy"]
    direction LR
    build --> migrate["マイグレーションを適用"]
    migrate --> deploy["bun wrangler deploy"]
    deploy --> secrets["シークレットの登録を確かめる"]
  end
  classDef nocred fill:#eceef7,stroke:#9aa3c8,color:#1d2240
  classDef cred fill:#e3f1ed,stroke:#7fb5aa,color:#12302a
  class check nocred
  class build,migrate,deploy,secrets cred
  style D fill:#f3f9f7,stroke:#b5d3cc,color:#12302a
```

`check` のジョブは資格情報を持ちません。型検査とテストは、フロントエンドと worker の両方をここで行います。`deploy` のジョブだけが Cloudflare の資格情報を持ちます。

順序には次の理由があります。

- ビルドを最初に置く
  - 資格情報が無くても動き、ここで失敗したときに、デプロイされなかったコードのためのマイグレーションを残さないため
- マイグレーションをデプロイより前に置く
  - コードが自分より古いスキーマに出会わないため
  - `d1_migrations` の表があるので、マイグレーションを足さない push ではこの工程は何もしない
- シークレットの確認をデプロイの後に置く
  - シークレットは既にある worker に属するため
  - 手順は [設定とデプロイ](../guides/deployment.md#worker-のシークレット) にある

パスによる絞り込みはありません。Cloudflare で動くのは、常に `main` にあるものです。ワークフローが使う wrangler はロックファイルから入るので、リポジトリで検査した版でデプロイします。

## 決定の記録

#58 で、旧システムからの移行の骨格を決めました。

| 項目           | 決定                     | 理由                                                                                        |
| -------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| データの届け方 | HTTP API                 | 静的な JSON では、履歴・チャンネルをまたぐ集計・ページングができない                        |
| 実行基盤       | Cloudflare Workers と D1 | 収集・API・データベース・フロントエンドが 1 つの設定に収まり、追加の費用なしで SQL を使える |
| URL            | `kemov.nanase.cc`        | API とフロントエンドを同じオリジンに置ける                                                  |
| チャット数     | 自前で数える             | 止まった第三者の API に頼らないため                                                         |
| プラン         | Workers Paid             | 無料枠の CPU の上限では、チャットの巡回が収まらない                                         |

#58 は、`channel` の正データを「リポジトリの YAML」としていました。この決定は #141 で変わり、いまの正データは D1 にあります（[データ](data.md#列の書き手)）。

## 仕様の索引

ページごとの仕様は issue にあります。確定した内容が本文に無く、コメントにあるものは、コメントへ直接リンクします。

| issue | 対象               | 確定した内容の場所                                                             |
| ----- | ------------------ | ------------------------------------------------------------------------------ |
| #134  | 統計               | 本文                                                                           |
| #135  | 配信・動画         | 本文                                                                           |
| #136  | メンバー           | 本文とコメント                                                                 |
| #137  | 遷移と動的ルート   | [コメント](https://github.com/nanase/kemov/issues/137#issuecomment-5704568645) |
| #139  | ジェネット楽曲一覧 | 本文とコメント                                                                 |
| #140  | あしあと           | 本文とコメント                                                                 |
| #141  | 管理サイト         | コメント（次を参照）                                                           |

#141 は、確定した内容が複数のコメントに分かれています。主なものは次のとおりです。

- [書き込みの入口が 2 つになる](https://github.com/nanase/kemov/issues/141#issuecomment-5694552972)
- [書き込みの検証とメンバーの正データ](https://github.com/nanase/kemov/issues/141#issuecomment-5694682630)
- [画面の文言の決まり](https://github.com/nanase/kemov/issues/141#issuecomment-5694047145)
- [デザイン](https://github.com/nanase/kemov/issues/141#issuecomment-5695260204)
- [データ構造](https://github.com/nanase/kemov/issues/141#issuecomment-5704563615) と [その追加](https://github.com/nanase/kemov/issues/141#issuecomment-5708218825)
