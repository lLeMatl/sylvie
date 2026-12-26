import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const config = "wrangler.toml";
const name = "sylvie-db";
const provided = process.env.D1_DATABASE_ID;
let id = provided;
if (!id) {
  const listed = JSON.parse(
    execFileSync("npx", ["--no-install", "wrangler", "d1", "list", "--json"], {
      encoding: "utf8",
    }),
  );
  const existing = listed.find((database) => database.name === name);
  if (existing) id = existing.uuid;
  else {
    const created = JSON.parse(
      execFileSync(
        "npx",
        ["--no-install", "wrangler", "d1", "create", name, "--json"],
        { encoding: "utf8" },
      ),
    );
    id = created.uuid ?? created.database_id;
  }
}
if (
  !id ||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
)
  throw new Error(
    "A real D1 database ID is required; no placeholder will be deployed.",
  );
const text = readFileSync(config, "utf8");
if (!/database_id = "[^"]+"/.test(text))
  throw new Error("D1 binding not found");
writeFileSync(
  config,
  text.replace(/database_id = "[^"]+"/, `database_id = "${id}"`),
);
console.log("D1 database binding configured (ID is not a secret).");
