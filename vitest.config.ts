import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("migrations");
  return {
    plugins: [
      cloudflareTest({
        // テストは Cloudflare に繋がずに動かす。AI のバインドは使わず、提案はテストで差し替える。
        remoteBindings: false,
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, AUTH_MODE: "off" } },
      }),
    ],
    // test/ だけを拾う。.claude/worktrees に置かれた別の作業コピーのテストまで走らせないため。
    test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
  };
});
