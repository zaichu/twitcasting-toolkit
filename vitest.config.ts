import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "e2e/**"],
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "https://twitcasting.tv/"
      }
    },
    globals: true,
    restoreMocks: true,
    setupFiles: ["./vitest.setup.ts"]
  }
});
