import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.json" },
      miniflare: {
        bindings: {
          PUBLIC_URL: "https://simkl-mcp.example.com",
          SIMKL_CLIENT_ID: "test-client-id",
          SIMKL_CLIENT_SECRET: "test-client-secret",
          ALLOWED_USERS: "",
        },
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"], restoreMocks: true },
});
