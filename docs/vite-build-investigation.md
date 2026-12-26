# Vite build の entry 分離調査 (Issue #49)

## 背景

Chrome 拡張の content script (`dist/assets/content.js`) は **classic script** として読み込まれるため、ESM の `import` 文を含むと動作しない。

一方 Vite(Rollup)は、複数の entry(popup / content / background)が同じモジュールを import している場合に共有 chunk を切り出す。結果として `content.js` の先頭に `import ... from "./xxx.js"` が出力され、content script が壊れる。これは PR #43 で実際に発生し、`scripts/checkContentScriptBundle.mjs` が検出した。

分離前はこの制約を避けるため、定数や小さなユーティリティを各 entry に複製していた。

## 再現条件の特定

まず「どういう条件で壊れるのか」を切り分けた。

| 条件 | 結果 |
|---|---|
| 定数1つだけのモジュールを content + background から import | **壊れない**(tree-shaking で消えるため) |
| 同上を popup も加えた3 entry から import | **壊れない**(同上) |
| 実際に使われる関数を持つ `domUtils.ts` を popup + content から import | **壊れる**(`dist/assets/domUtils.js` が生成され `content.js` が `import{n as e,...}from"./domUtils.js"`) |

つまり **「実際に使用されるコードを複数 entry が共有したとき」** に共有 chunk が生成される。検証用のダミー定数では再現しないため、調査時は実コードで確認する必要がある。

## 各案の検証結果

### 案1: `build.rollupOptions.output.manualChunks` で共有 chunk 生成を抑止する

**不可**。`manualChunks` は「あるモジュールをどの chunk に入れるか」を指定する仕組みで、1モジュールは1 chunk にしか属せない。同じモジュールを複数 entry へ複製して inline する用途には使えない(重複排除は Rollup の設計思想そのもの)。

### 案2: content script を `format: "iife"` の別ビルドに分離する

**採用**。単一 entry の IIFE は1ファイルで完結し、共有 chunk が発生しない。popup と background は ESM を維持できる。

## 採用した構成

`package.json` の `build` は、`BUILD_TARGET` で `vite.config.ts` の設定を切り替えて `vite build` を3回実行する。

- `BUILD_TARGET` 未設定: popup + background を従来通り ESM でビルド(`emptyOutDir: true`)
- `BUILD_TARGET=content` と `BUILD_TARGET=receiver`: 通常読み込み用と受信復旧用をそれぞれ IIFE でビルド(`emptyOutDir: false` で先の出力を保持)

content と receiver は独立しているため、popup や background と同じモジュールを使える。popup と background (`type: "module"` の service worker) はどちらも ESM を読み込めるため、両者の間で共有 chunk が生まれても問題ない。

## 残るリスク・注意点

- 構成変更で ESM 構文が再び混入しないよう、`.githooks/pre-push` から `scripts/checkContentScriptBundle.mjs` の `assertNoEsmSyntax` で `content.js` と `receiver.js` を検査する
- 共有 chunk による重複排除が効かないため出力サイズが増え、ビルドを分ける分だけ時間も増える
- content 側は iife のため、将来 content script で dynamic import を使いたくなった場合は別途検討が必要(現状そのような要件はない)
