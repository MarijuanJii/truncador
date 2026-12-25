/**
 * Truncador — Chromium build (scripts/build-chromium.mjs)
 *
 * Copies extension/ → dist-chromium/ and transforms manifest.json:
 *  - background.scripts → background.service_worker ("background.js")
 *    (redactor.js is pulled in via importScripts inside background.js)
 *  - sidebar_action → side_panel
 *  - adds the "sidePanel" permission
 *  - strips browser_specific_settings and sidebar_action
 * Then packages dist-chromium/ into dist-releases/truncador-chromium-vX.Y.Z-dev.zip
 * and records its SHA-256 in dist-releases/SHA256SUMS.txt. Zero dependencies.
 */

import { cp, rm, mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip, collectFiles } from "./zip.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "extension");
const out = join(root, "dist-chromium");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(src, out, { recursive: true });

const manifestPath = join(out, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const rawVersion = manifest.version;
if (rawVersion.includes("-")) {
  manifest.version = rawVersion.split("-")[0];
  manifest.version_name = rawVersion;
}

// 1. Service worker background.
if (manifest.background?.scripts) {
  delete manifest.background.scripts;
}
manifest.background = { service_worker: "background.js" };

// 2. Side panel instead of sidebar.
const sidePanel = manifest.sidebar_action ? { ...manifest.sidebar_action } : {};
delete sidePanel.default_panel;
sidePanel.default_path = "popup.html";
manifest.side_panel = sidePanel;

// 3. Permissions: add sidePanel, drop Firefox-only keys.
manifest.permissions = [...new Set([...(manifest.permissions || []), "sidePanel"])];
delete manifest.browser_specific_settings;
delete manifest.sidebar_action;

await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

// Sanity checks on the transformed manifest.
if (manifest.background?.service_worker !== "background.js") {
  console.error("build-chromium: service_worker not set");
  process.exit(1);
}
if (!manifest.permissions.includes("sidePanel")) {
  console.error("build-chromium: sidePanel permission missing");
  process.exit(1);
}
if (manifest.browser_specific_settings || manifest.sidebar_action) {
  console.error("build-chromium: Firefox-only keys not stripped");
  process.exit(1);
}

// 4. Icons: every path the manifest references must exist in dist-chromium/.
const iconPaths = new Set([
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...Object.values(manifest.side_panel?.default_icon || {}),
]);
if (!iconPaths.size) {
  console.error("build-chromium: manifest references no icons");
  process.exit(1);
}
for (const p of iconPaths) {
  try { await stat(join(out, p)); } catch (err) {
    console.error(`build-chromium: missing icon "${p}"`);
    process.exit(1);
  }
}

// Package dist-chromium/ → dist-releases/truncador-chromium-v<version>.zip
const releases = join(root, "dist-releases");
await mkdir(releases, { recursive: true });
const zipName = `truncador-chromium-v${rawVersion}.zip`;
const entries = await collectFiles(out);
const zipPath = join(releases, zipName);
await writeFile(zipPath, createZip(entries));

// Record SHA-256 in dist-releases/SHA256SUMS.txt (preserve other builds' lines).
const sumsPath = join(releases, "SHA256SUMS.txt");
let lines = [];
try {
  lines = (await readFile(sumsPath, "utf8")).split("\n").filter(Boolean);
} catch (err) { /* first build — start fresh */ }
const hash = createHash("sha256").update(await readFile(zipPath)).digest("hex");
lines = lines.filter((l) => !l.endsWith(`  ${zipName}`));
lines.push(`${hash}  ${zipName}`);
await writeFile(sumsPath, lines.sort().join("\n") + "\n");

console.log(`build-chromium: dist-chromium/ ready (Truncador v${rawVersion})`);
console.log(`build-chromium: ${zipName} (${entries.length} files) sha256=${hash.slice(0, 16)}…`);
