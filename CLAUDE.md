# CLAUDE.md

このファイルは、この TwitCasting 拡張機能プロジェクト全体のガイドです。

## 読み込み場所

- プロジェクト全体: `./CLAUDE.md`
- Codex 用入口: `./AGENTS.md`
- ルール詳細: `./.claude/rules/*.md`
- 個人設定: `./CLAUDE.local.md`（gitignore 推奨）

## 共通ルール

- 日本語で回答する
- 思考過程・内部推論・検討ログは出力しない
- 出力は必要最小限にする
- 指示されていない改善・リファクタを混在させない
- 情報不足時の質問は 1 つだけにする

## Agent Assets

- repo 内の agent 設定は `./.claude` に一元化する。複製や同期用の別ディレクトリは作らない(Codex は `./AGENTS.md` からここを参照する)
- skills は、この repo だけで使うものを置く。全プロジェクト共通の skill は複製しない

## プロジェクト方針

- このリポジトリは TwitCasting 向け Manifest V3 Chrome 拡張機能
- popup UI は React + Vite で実装する
- content script は機能別ルーターとして扱い、機能追加時は message type を明確に分ける
- 設定は `chrome.storage.sync` に保存する
- TwitCasting 外への host permission 追加は禁止。必要な場合は理由を README と security rule に残す
- アイテム送信は回数上限とクリック間隔を守り、実行ボタンに回数と算出できる場合の合計ポイントを表示する。確認画面は追加しない

## コマンド

- `npm run dev` - Vite 開発サーバー
- `npm test` - Vitest 単体テスト
- `npm run typecheck` - TypeScript 型検査
- `npm run build` - 拡張機能を `dist/` にビルド

## 参照ルール

1. `.claude/rules/00-general.md`
2. `.claude/rules/01-testing.md`
3. `.claude/rules/02-security.md`
4. `.claude/rules/03-git.md`

## 参照 skills

- `.claude/skills/frontend-build-test/SKILL.md`
