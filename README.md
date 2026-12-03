# multi-viewport

[日本語](#日本語) | [English](#english)

## 日本語

スマホ・タブレットの複数サイズで同じ画面を一度に確認するための Claude Code スキルです。

### できること

- **グリッド表示**: 選んだサイズ（既定 5 つ、最大 12 機種）を 1 タブに並べて表示します。各フレームは API の応答を共有するため、同じ呼び出しはサーバーに 1 回しか届きません。
- **同期**: 1 つのフレームでのスクロール・画面遷移・クリック・入力を、他のフレームに再現します。カルーセルや表などの内側のスクロール領域も、先頭の項目がそろう位置まで追従します。
- **ブラウザバー表示（bars）**: アドレスバーとツールバーが出ている状態の高さでフレームを作ります。`vh` で高さを決めた要素が実機ではみ出す量は `vhRisk()` で測れます。
- **書き込みブロック**: 各フレームに書き込み系 API を止めるフックを入れるため、共有環境でも安全に確認できます。
- **ヘッドレス実行**: 全サイズを並列で実行して、エラー・ダイアログ未表示・横スクロール・`vh` はみ出しを測り、ケースごとに OK / NG ラベル付きのコンタクトシートを出力します。PR にそのまま貼れます。ボタン切れなどプロジェクト固有の判定は、設定ファイルの `measure` / `problems` に書きます。

### インストール

```bash
git clone <this repo> ~/.claude/skills/multi-viewport
```

Claude Code に「この画面を複数サイズで見せて」のように頼むと、スキルが使われます。使い方の詳細は [SKILL.md](SKILL.md)、プロジェクト設定の書き方は [references/projects/example.md](references/projects/example.md) を参照してください。

### 必要なもの

- Vite の開発サーバー（ビューアーのホストページを `node_modules/vp-viewer/` から配信するため）
- Claude Code のブラウザペイン（ビューアー）
- Node.js 18 以上と Playwright（ヘッドレス実行・セルフテスト）

### 制限

- Vite 開発サーバーのみ対応します。Vue CLI / webpack の開発サーバーや本番ビルドでは、ビューアーは使えません。
- iframe は同一オリジンのみです。
- ブラウザバーの高さは推定値です。実機の値に合わせる手順は SKILL.md にあります。
- 本物の新規タブやパスワードマネージャーは再現できません。実機で確認してください。

### 設定ファイルの例

[examples/demo-shop](examples/demo-shop) は、ヘッドレス実行の設定ファイル（`demo-shop.config.cjs`）と小さなデモアプリです。`measure` で購入ボタンの下端が画面からはみ出す量を測り、`problems` でそれを NG の理由にします。

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node scripts/viewport-run.cjs examples/demo-shop/demo-shop.config.cjs
```

結果は `examples/demo-shop/out/contact.png` に出力され、375×548（iPhone SE）だけが「購入ボタンが 84px 切れる」で NG になります。

### セルフテスト

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright bash scripts/selftest/run.sh
```

`127.0.0.1` 上の偽 API に対して 11 のシナリオを実行します（約 2 分）。

## English

A Claude Code skill that shows one web screen at many phone and tablet sizes at the same time.

### Features

- **Grid view**: the chosen sizes (5 by default, up to 12 devices) side by side in one tab. The frames share API answers, so each call reaches the server once.
- **Sync**: scrolling, navigation, clicks and typing in one frame are replayed in the others. Inner scroll areas such as carousels and tables follow so the same item sits at their leading edge.
- **Browser-bar frames (`bars`)**: each frame has the height a phone shows while its address bar and toolbar are visible. `vhRisk()` reports elements sized in `vh` that overflow on a real phone.
- **Write block**: every frame gets a hook that stubs write API calls, so a shared environment stays untouched.
- **Headless run**: every size runs in parallel, checks errors, dialogs that did not open, horizontal scroll and `vh` overflow, and writes one contact sheet per case with OK / NG labels, ready for a pull request. Project-specific checks such as cut-off buttons go into the config's `measure` / `problems`.

### Install

```bash
git clone <this repo> ~/.claude/skills/multi-viewport
```

Ask Claude Code something like "show this screen at several phone sizes" and the skill is used. See [SKILL.md](SKILL.md) for details and [references/projects/example.md](references/projects/example.md) for a project file.

### Requirements

- A Vite dev server (the viewer host page is served from `node_modules/vp-viewer/`)
- The Claude Code browser pane (viewer)
- Node.js 18+ and Playwright (headless run and self-test)

### Limits

- Vite dev servers only. Vue CLI / webpack dev servers and production builds cannot host the viewer.
- Same-origin iframes only.
- Browser-bar heights are estimates; SKILL.md explains how to calibrate them on a real device.
- A real new tab or a password manager cannot be shown; check those on a device.

### Example config

[examples/demo-shop](examples/demo-shop) holds a headless-run config (`demo-shop.config.cjs`) and a tiny demo app. `measure` reads how far the buy button's bottom edge passes the screen, and `problems` turns that into an NG reason.

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node scripts/viewport-run.cjs examples/demo-shop/demo-shop.config.cjs
```

The sheet lands in `examples/demo-shop/out/contact.png`; only 375×548 (iPhone SE) is NG, with "購入ボタンが 84px 切れる".

### Self-test

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright bash scripts/selftest/run.sh
```

Runs 11 scenarios against a fake API on `127.0.0.1` (about 2 minutes).
