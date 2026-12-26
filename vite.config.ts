import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// classic script に共有 chunk の import が混入しないよう、通常読み込み用と受信復旧用を個別にビルドする。
const target = process.env.BUILD_TARGET;

export default defineConfig({
  plugins: [react()],
  build: target === "content" || target === "receiver"
    ? {
        emptyOutDir: false,
        rollupOptions: {
          input: resolve(__dirname, `src/${target}.ts`),
          output: {
            format: "iife",
            entryFileNames: `assets/${target}.js`
          }
        }
      }
    : {
        emptyOutDir: true,
        rollupOptions: {
          input: {
            popup: resolve(__dirname, "popup.html"),
            background: resolve(__dirname, "src/background.ts")
          },
          output: {
            entryFileNames: "assets/[name].js",
            chunkFileNames: "assets/[name].js",
            assetFileNames: "assets/[name][extname]"
          }
        }
      }
});
