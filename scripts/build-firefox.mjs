/**
 * Truncador — Firefox build (scripts/build-firefox.mjs)
 *
 * Copies extension/ → dist-firefox/ unchanged. The shared manifest already
 * targets Firefox MV3 conventions (browser_specific_settings, sidebar_action,
 * background.scripts). Then packages dist-firefox/ into
 * dist-releases/truncador-firefox-vX.Y.Z-dev.zip + .xpi and records their
 * SHA-256 in dist-releases/SHA256SUMS.txt. Zero dependencies.
 */

import { cp, rm, mkdir, writeFile, readFile, copyFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip, collectFiles } from "./zip.mjs";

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

// Icons: every path the manifest references must exist in dist-firefox/.
const iconPaths = new Set([
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...Object.values(manifest.sidebar_action?.default_icon || {}),
]);
if (!iconPaths.size) {
  console.error("build-firefox: manifest references no icons");
  process.exit(1);
}
for (const p of iconPaths) {
  try { await stat(join(out, p)); } catch (err) {
    console.error(`build-firefox: missing icon "${p}"`);
    process.exit(1);
  }
}

// Package dist-firefox/ → dist-releases/truncador-firefox-v<version>.{zip,xpi}
const releases = join(root, "dist-releases");
await mkdir(releases, { recursive: true });
const baseName = `truncador-firefox-v${manifest.version}`;
const entries = await collectFiles(out);
const zipPath = join(releases, `${baseName}.zip`);
const xpiPath = join(releases, `${baseName}.xpi`);
await writeFile(zipPath, createZip(entries));
await copyFile(zipPath, xpiPath); // .xpi is a ZIP with a different extension

// Record SHA-256 in dist-releases/SHA256SUMS.txt (preserve other builds' lines).
const sumsPath = join(releases, "SHA256SUMS.txt");
let lines = [];
try {
  lines = (await readFile(sumsPath, "utf8")).split("\n").filter(Boolean);
} catch (err) { /* first build — start fresh */ }
lines = lines.filter((l) => !l.endsWith(`  ${baseName}.zip`) && !l.endsWith(`  ${baseName}.xpi`));
for (const p of [zipPath, xpiPath]) {
  const hash = createHash("sha256").update(await readFile(p)).digest("hex");
  lines.push(`${hash}  ${p.slice(releases.length + 1)}`);
}
await writeFile(sumsPath, lines.sort().join("\n") + "\n");

console.log(`build-firefox: dist-firefox/ ready (Truncador v${manifest.version})`);
console.log(`build-firefox: ${baseName}.zip + .xpi (${entries.length} files each)`);
