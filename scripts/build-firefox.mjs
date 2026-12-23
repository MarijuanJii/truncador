/**
 * Truncador — Firefox build (scripts/build-firefox.mjs)
 *
 * Copies extension/ → dist-firefox/ unchanged. The shared manifest already
 * targets Firefox MV3 conventions (browser_specific_settings, sidebar_action,
 * background.scripts). Zero dependencies.
 */

import { cp, rm, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "extension");
const out = join(root, "dist-firefox");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(src, out, { recursive: true });

// Sanity check: the manifest must stay valid JSON and keep Firefox bits.
const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
if (!manifest.browser_specific_settings?.gecko?.id) {
  console.error("build-firefox: manifest is missing browser_specific_settings.gecko.id");
  process.exit(1);
}
if (!manifest.sidebar_action) {
  console.error("build-firefox: manifest is missing sidebar_action");
  process.exit(1);
}

console.log(`build-firefox: dist-firefox/ ready (Truncador v${manifest.version})`);
