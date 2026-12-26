import { mkdirSync } from "node:fs";

// Wrangler validates the assets directory even for API-only tests.
mkdirSync("dist", { recursive: true });
