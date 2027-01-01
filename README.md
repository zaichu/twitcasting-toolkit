# TwitCasting Toolkit

TwitCasting の操作を補助するための Chrome 拡張機能です。単一機能の拡張ではなく、TwitCasting 向けの小さな便利ツールを追加していく前提のプロジェクトです。

## 現在のツール

- チェックボックス操作
  - 現在ページのチェックボックス数、選択中、無効状態を表示
  - 全選択、全解除、反転
  - ホスト別に読み込み時の自動選択/解除を保存
- アイテム送信補助
  - TwitCasting のアイテム一覧から送信候補を取得
  - popup のアイコン付きリストから対象を選ぶ
  - 送信ボタンを押す直前に配信者・送信先・アイテムを照合し、指定回数まで送信を試行（最大 20 回）
  - 次の送信は前回の応答を待ち、クリック間隔は最短 300 ミリ秒。中止、通信失敗、ポイント不足、配信終了、結果不明などで停止
- 無料コイン回復通知
  - ブラウザ起動時、拡張機能のインストール・更新時と 30 分ごとにポイントページを確認
  - 回復までの残り時間が分かれば、定期確認に加えて回復予定の 1 分後にも再確認を予約
  - 回復待ちの表示が消えて現在の残高が読めたら通知。前後の残高を比較できる場合は、増えたときだけ通知（利用可能ポイントを優先し、比較できなければ所有ポイントを使用）
  - 起動・インストール・更新時は、前回の回復待ちの記録がなくても、回復待ちの表示がなく残高が読めれば通知
  - 通知が有効な場合はデスクトップ通知とアイコンのバッジでお知らせ。popup を開くとバッジを消去

## 方針

- 対象サイトは TwitCasting のみに限定する
- popup からの明示操作のほか、自動で行うのはページ読み込み時のチェックボックス自動適用とログイン中ユーザー ID の保存、バックグラウンドの無料コイン回復確認だけに限定する
- アイテム送信のような取り消しにくい操作には、回数上限と状態検出を入れる
- TwitCasting の制限回避、課金回避、認可回避を目的にした機能は扱わない

## 権限

- `scripting`: アイテム送信をページの MAIN world で実行する注入と、content script がまだ入っていない既存タブへの復旧注入のため
- `storage`: ホスト別の設定、ログイン中ユーザー ID、直近のポイント状態を保存するため
- `alarms`: 無料コイン回復確認をバックグラウンドで定期実行するため
- `notifications`: 無料コインの回復完了をデスクトップ通知するため
- `https://twitcasting.tv/*`, `https://*.twitcasting.tv/*`: popup で現在のタブが TwitCasting かを判定し、対象ページで状態の取得や操作を行うため。バックグラウンドでのポイントページの取得にも使用

## 開発

```bash
npm install
npm test
npm run build
```

ビルド後、Chrome の `chrome://extensions` でデベロッパーモードを有効にし、`dist/` を「パッケージ化されていない拡張機能」として読み込んでください。

### WSL 環境での注意

WSL 上でビルドし、Windows 側の Chrome/Vivaldi へ `\\wsl.localhost\...` の UNC パスをそのまま指定して読み込むと、
`manifest.json` の `host_permissions` が正しく認識されず、TwitCasting ページへの content script 注入が行われない
(サイトへのアクセス権が「ありません」と表示される)ことを確認している。WSL 環境で動作確認する場合は、
`dist/` を Windows 側のローカルドライブ(例: `C:\temp\...`)へコピーしてから読み込むこと。

## Git hooks

`npm install` を実行すると `prepare` スクリプトが `core.hooksPath` を `.githooks` に設定し、以下が自動実行されます。

- `pre-commit`: `npm run typecheck` / `npm test`
- `pre-push`: `npm run build` と、content script バンドルに ESM `import`/`export` 構文が混入していないかの検証(`scripts/checkContentScriptBundle.mjs`)

content script は classic script として読み込まれるため、popup や background と共有するモジュールを増やすと Rollup のコード分割で `import` 文が紛れ込み、ビルドは成功してもブラウザ上で読み込みエラーになることがあります。`pre-push` の検証はこれを push 前に検出します。

## コマンド

- `npm run dev` - popup UI の開発サーバー
- `npm test` - Vitest による単体テスト
- `npm run typecheck` - TypeScript 型検査
- `npm run build` - Chrome 拡張を `dist/` に出力

## 公開パッケージ

ZIP の作成と提出は [Chrome Web Store の公開手順](docs/chrome-web-store-listing.md#release-checklist)を参照してください。

## Agent ルール

- agent 設定は `.claude/` に一元化(Codex は `AGENTS.md` から参照)
- ブランチ運用は `.claude/rules/03-git.md` を参照
- skills は、この repo だけで使うもの(ビルドと検証の手順)を同梱

## ライセンス

MIT License
