# 予定ダッシュボード

今日の予定と天気、今週・今月の予定、週間天気、選んだイベントまでのカウントダウンを確認する個人用ダッシュボード。
フレームワーク・ビルド工程なしの素の HTML / CSS / JavaScript で、GitHub Pages にそのまま置ける静的ページです。

- 公開想定: https://moon-mist011.github.io/schedule-dashboard/
- 天気: 気象庁の発表予報（地域時系列予報＋府県天気予報・週間予報）を直接取得
- 予定: Google カレンダーに接続して予定の表示と追加（Google Identity Services のトークン方式）

## 構成

| ファイル | 役割 |
| --- | --- |
| `index.html` | 画面の骨組み |
| `styles.css` | 見た目（配色は CSS 変数に集約） |
| `config.js` | バージョン、既定の Google クライアント ID |
| `js/app.js` | 画面表示と状態管理 |
| `js/time.js` | 日付・時刻計算、カウントダウン整形（純粋関数） |
| `js/weather.js` | 気象庁JSONの取得と整形、地域候補 |
| `js/events.js` | 予定の正規化、バー配置、段分け（純粋関数） |
| `js/google-calendar.js` | Google カレンダー取得（認証＋REST API） |
| `js/settings.js` | 設定の localStorage 保存 |
| `js/demo.js` | `?demo=1` のときだけ使うサンプル予定 |
| `js/icons.js` | 天気アイコン（線画SVG、雨は傘） |
| `sw.js` / `manifest.webmanifest` / `icon.svg` | PWA（ホーム画面追加、オフライン時のキャッシュ） |
| `tests/` | Node 標準テスト（`npm test`） |

データ取得と画面表示を分けているので、後から裏側（Cloudflare Workers 等）を足すときは
`js/weather.js` の `fetchWeather` と、`js/google-calendar.js` と同じ形
（`listCalendars()` / `listEvents(calendars, 開始ms, 終了ms)`）を持つ実装に差し替えるだけで済みます。
画面側（`js/app.js`）と計算（`js/time.js` / `js/events.js`）はそのまま使えます。

## ローカル確認

```sh
cd schedule-dashboard-site
python3 -m http.server 8000
# ブラウザで http://localhost:8000/ を開く
# サンプル予定で画面だけ確認したいときは http://localhost:8000/?demo=1
```

テスト:

```sh
npm test
```

## GitHub Pages 公開

1. このフォルダの中身をリポジトリのルートに置いて push する
2. リポジトリの Settings → Pages → Source を「Deploy from a branch」、ブランチ `main` / フォルダ `/ (root)` にする
3. 数分後 `https://moon-mist011.github.io/schedule-dashboard/` で開ける

更新時は `config.js` の `APP_VERSION` と `sw.js` の `VERSION` を同じ値に上げてください
（Service Worker のキャッシュ名が変わり、古い画面が残りにくくなります。一致はテストで確認しています）。

## Google カレンダー接続の初期設定（1回だけ）

静的ページから自分のカレンダーを読むために、Google Cloud 側で OAuth クライアントを作ります。
自分だけが使う個人利用なので、Google の審査は不要です（未確認アプリの警告画面を通って使います）。

1. [Google Cloud Console](https://console.cloud.google.com/) で新しいプロジェクトを作成する（名前は任意。例: `schedule-dashboard`）
2. 「API とサービス」→「ライブラリ」で **Google Calendar API** を有効化する
3. 「API とサービス」→「OAuth 同意画面」で、User Type を「外部」にしてアプリ名と自分のメールアドレスを入力する
   - スコープは追加しなくてよい（サイト側が予定の表示・追加用スコープを要求します）
   - 「テストユーザー」に自分の Google アカウントを追加する
4. 「API とサービス」→「認証情報」→「認証情報を作成」→「OAuth クライアント ID」で、種類を「ウェブ アプリケーション」にする
   - **承認済みの JavaScript 生成元**に次を追加する
     - `https://moon-mist011.github.io`
     - `http://localhost:8000`（ローカル確認用。ポートを変えたらその分も追加）
   - リダイレクト URI は不要
5. 発行された **クライアント ID**（`xxxx.apps.googleusercontent.com`）を、サイトの設定画面「Googleカレンダー」欄に入力して「IDを保存」→「接続」を押す
   - 代わりに `config.js` の `DEFAULT_GOOGLE_CLIENT_ID` に書いてもよい（設定画面の入力が優先されます）
   - クライアント ID は秘密情報ではありません。ただし**クライアント シークレットは絶対に書かない**でください

接続できると、初期表示はメインのカレンダー＋日本の祝日だけになります。
接続中は5分ごとに予定を静かに読み直し、画面に戻ってきたときにも更新します。
表示するカレンダーは設定画面で検索・選択でき、選択はブラウザに保存されます。

### 認証の切れ方について

静的版はアクセストークン方式のため、トークンの有効期限（約1時間）が切れたり、
ページを開き直したりすると、再び「Googleカレンダーに接続」を押す必要があります。
アクセストークンはメモリにだけ保持し、localStorage には保存しません。

「開いたらすぐ予定が出る」形にしたくなったら、Cloudflare Workers 等の小さな裏側で
更新トークンを保持する方式に移行できます。その場合の差し替えポイントは
`js/google-calendar.js`（同じ形の実装に置き換える）と、天気取得を裏側経由にするなら
`js/weather.js` の `fetchWeather` です。画面と計算のコードは変更不要です。

なお、OAuth 同意画面が「テスト」状態のままだと、テストユーザー以外は使えません（自分専用なら問題ありません）。

## 天気データについて

- 気象庁ホームページが読み込んでいる JSON（地域時系列予報 VPFD と府県天気予報）を直接取得しています。
  公式に仕様が公開された API ではないため、URL や構造が予告なく変わる可能性があります。
  取得に失敗したときは古い数字を出さず、エラーと再試行ボタンを表示します。
- 地域は市町村単位ではなく予報区域単位です（例: 横浜市は神奈川県東部、気温の代表地点は横浜）。
  画面に予報区域名と気温地点名を表示しています。
- 降水確率は気象庁の発表どおり6時間区間で表示します。3時間ごとの天気とは区切りが違うため、
  降水確率の行では6時間区間の両端の縦棒を延長して、その間に確率を書いています。
- 出典: 気象庁ホームページ（https://www.jma.go.jp/）。画面にも出典と「加工して表示」を明記しています。
  気象庁ホームページのコンテンツは、権利表記がない限り公共データ利用規約（第1.0版）に準拠して利用できます。

## 設定の保存場所

天気地域、表示カレンダー、カウントダウン対象・表示単位、クライアント ID は
ブラウザの localStorage に保存されます。端末やブラウザが変わると設定は引き継がれません。
