/**
 * Truncador — Chromium build (scripts/build-chromium.mjs)
 *
 * Copies extension/ → dist-chromium/ and transforms manifest.json:
 *  - background.scripts → background.service_worker ("background.js")
 *    (redactor.js is pulled in via importScripts inside background.js)
 *  - sidebar_action → side_panel
 *  - adds the "sidePanel" permission
 *  - strips browser_specific_settings and sidebar_action
 * Zero dependencies.
 */

import { cp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "extension");
const out = join(root, "dist-chromium");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(src, out, { recursive: true });

const manifestPath = join(out, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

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

console.log(`build-chromium: dist-chromium/ ready (Truncador v${manifest.version})`);
