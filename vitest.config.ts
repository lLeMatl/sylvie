import {
  defineWorkersConfig,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig(async () => ({
  test: {
    include: ["tests/**/*.test.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            ADMIN_TOKEN: "test-admin-token-not-for-production-123456",
            CONFIG_KEY: "test-config-key-not-for-production-123456",
            ENVIRONMENT: "development",
            TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          },
        },
      },
    },
  },
}));
