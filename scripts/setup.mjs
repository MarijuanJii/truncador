/**
 * Truncador — one-shot setup (scripts/setup.mjs)
 * v0.6.3: default mode installs the Native Messaging host for 1-click Start/Stop from the extension
 * popup (wrapper + com.truncador.runner manifests in every detected browser dir; --extension-id pins
 * allowed_origins; --autostart enables the background user service). --check / --json keep the v0.5.0
 * tuner+doctor diagnostics contract; --uninstall removes everything this script installs.
 * Zero npm dependencies — probes reuse tune.mjs / doctor.mjs / invite.mjs.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { runTune } from "./tune.mjs";
import { runDoctor, findRunnerSecret } from "./doctor.mjs";
import { createInvite, buildJoinCommand, DEFAULT_HOST_URL } from "./invite.mjs";

export const DECK_URL = "http://127.0.0.1:4815/deck";
const ICONS = { ok: "✅", warn: "⚠️", fail: "❌", skip: "➖" };
const HOST_NAME = "com.truncador.runner";
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST_SCRIPT = join(REPO_ROOT, "runner", "native-host.mjs");
const CONFIG_DIR = join(homedir(), ".config", "truncador");

/** Gather tune + doctor together; both are read-only probes and run in parallel. */
export async function gatherDiagnostics() {
  const [tune, doctor] = await Promise.all([runTune({}), runDoctor()]);
  return { tune, doctor, deckUrl: DECK_URL };
}

/** Try to mint an invite; never let a missing secret break the whole setup. */
export function tryInvite({ host, name } = {}) {
  if (!findRunnerSecret()) return { ok: false, error: "no runner secret yet — start the runner once (npm run runner)" };
  try {
    const token = createInvite({ host: host || DEFAULT_HOST_URL, name });
    return { ok: true, token, joinCommand: buildJoinCommand(token) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function printReport({ tune, doctor, deckUrl }, invite) {
  console.log("🧭 Truncador setup");
  const t = tune.tier;
  console.log(`   GPU tier: ${t.tier} (${t.label}) — model ${t.model}, ctx ${t.ctx}`);
  if (tune.gpuNote && !tune.gpus.length) console.log(`   note: ${tune.gpuNote}`);
  console.log(`   llama-server: ${tune.llama.up ? "up" : `not reachable (${tune.llama.error || "?"})`}`);
  for (const r of doctor.results) {
    console.log(`${ICONS[r.status] || "?"} ${r.name}: ${r.detail}`);
    if (r.fix && r.status !== "ok") console.log(`     fix: ${r.fix}`);
  }
  if (invite && invite.ok) {
    console.log("\n🎟️  Invite for a teammate (paste into their truncador checkout):");
    console.log(`   ${invite.joinCommand}`);
  }
  console.log(`\n🖥️  Open the deck: ${deckUrl}`);
}

/** Interactive extra: ask about an invite token (name optional). */
async function interactiveInvite(host) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question("Mint a teammate invite token now? [y/N] ")).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") return null;
    const name = (await rl.question("Their name (optional, Enter to skip): ")).trim();
    return tryInvite({ host, name });
  } finally {
    rl.close();
  }
}

export async function runSetup(argv = process.argv.slice(2)) {
  const json = argv.includes("--json");
  const checkOnly = argv.includes("--check");
  const hostArg = argv.find((a) => a.startsWith("--host="));
  const host = hostArg ? hostArg.slice(7) : DEFAULT_HOST_URL;

  // Invite policy: --check never mints; interactive TTY asks first; otherwise
  // an explicit --invite mints silently (scriptable).
  let invite = null;
  if (!checkOnly && !json && process.stdin.isTTY) invite = await interactiveInvite(host);
  else if (argv.includes("--invite")) invite = tryInvite({ host });

  const diag = await gatherDiagnostics();
  if (json) console.log(JSON.stringify({ ...diag, invite }, null, 2));
  else printReport(diag, invite);
  return { ...diag, invite, exitCode: diag.doctor.exitCode };
}

// --- v0.6.3 Native Messaging host installer -----------------------------------------------------

/** Executable wrapper the browsers launch; Windows gets .cmd, everything else a POSIX sh script. */
export function nativeHostWrapper() {
  const file = process.platform === "win32" ? join(CONFIG_DIR, "native-host.cmd") : join(CONFIG_DIR, "native-host.sh");
  const body = process.platform === "win32"
    ? `@echo off\r\n"${process.execPath}" "${HOST_SCRIPT}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${HOST_SCRIPT}" "$@"\n`;
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(file, body, "utf8");
  if (process.platform !== "win32") chmodSync(file, 0o755);
  return file;
}

/** Browser NativeMessagingHosts dirs whose browser base dir exists on this machine. */
export function detectBrowserDirs() {
  const home = homedir();
  const mac = process.platform === "darwin";
  const appSupport = mac ? join(home, "Library", "Application Support") : join(home, ".config");
  const chromiumBases = mac ? ["Google/Chrome", "Chromium", "BraveSoftware/Brave-Browser"] : ["google-chrome", "chromium", "BraveSoftware/Brave-Browser"];
  const dirs = chromiumBases.map((b) => join(appSupport, b)).filter((base) => existsSync(base)).map((base) => join(base, "NativeMessagingHosts"));
  const ffBase = mac ? join(appSupport, "Mozilla") : join(home, ".mozilla");
  if (existsSync(ffBase)) dirs.push(mac ? join(ffBase, "NativeMessagingHosts") : join(ffBase, "native-messaging-hosts"));
  return dirs;
}

/** Chromium host manifest — allowed_origins pins the extension, or stays a wildcard placeholder. */
export function chromiumManifest(wrapper, extensionId) {
  const origins = extensionId ? [`chrome-extension://${extensionId}/`] : ["chrome-extension://*"];
  return JSON.stringify({ name: HOST_NAME, description: "Truncador one-click runner control", path: wrapper, type: "stdio", allowed_origins: origins }, null, 2);
}

/** Firefox host manifest — gecko add-on id allowlist (matches extension/manifest.json browser_specific_settings). */
export function firefoxManifest(wrapper) {
  return JSON.stringify({ name: HOST_NAME, description: "Truncador one-click runner control", path: wrapper, type: "stdio", allowed_extensions: ["truncador@local-first.dev"] }, null, 2);
}

/** systemd --user unit template (Linux background service; npm run install-service). */
export function systemdUserUnit() {
  const runner = join(REPO_ROOT, "runner", "truncador-runner.mjs");
  return ["[Unit]", "Description=Truncador runner (local orchestration daemon)", "", "[Service]",
    `WorkingDirectory=${REPO_ROOT}`, `ExecStart=${process.execPath} ${runner}`,
    "Restart=on-failure", "", "[Install]", "WantedBy=default.target", ""].join("\n");
}

/** macOS LaunchAgents plist template (npm run install-service on darwin). */
export function launchAgentPlist() {
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">', "<dict>", "<key>Label</key>", `<string>${HOST_NAME}</string>`, "<key>ProgramArguments</key>", "<array>",
    `<string>${process.execPath}</string>`, `<string>${join(REPO_ROOT, "runner", "truncador-runner.mjs")}</string>`, "</array>",
    `<key>WorkingDirectory</key>`, `<string>${REPO_ROOT}</string>`, "<key>RunAtLoad</key>", "<true/>", "</dict>", "</plist>", ""].join("\n");
}

/** Install wrapper + manifests into every detected browser dir; --autostart also enables the service. */
export function installNativeHost({ extensionId = null, autostart = false } = {}) {
  const wrapper = nativeHostWrapper();
  const installed = [];
  for (const dir of detectBrowserDirs()) {
    mkdirSync(dir, { recursive: true });
    const isFirefox = dir.includes("mozilla");
    writeFileSync(join(dir, `${HOST_NAME}.json`), isFirefox ? firefoxManifest(wrapper) : chromiumManifest(wrapper, extensionId), "utf8");
    installed.push(join(dir, `${HOST_NAME}.json`));
  }
  const service = autostart ? installService() : null;
  return { wrapper, installed, service };
}

/** Enable the background user service: systemd unit on Linux, LaunchAgent on macOS. Best effort. */
export function installService() {
  if (process.platform === "linux") {
    const dir = join(homedir(), ".config", "systemd", "user");
    mkdirSync(dir, { recursive: true });
    const unit = join(dir, "truncador-runner.service");
    writeFileSync(unit, systemdUserUnit(), "utf8");
    const r = spawnSync("systemctl", ["--user", "enable", "--now", "truncador-runner.service"], { encoding: "utf8" });
    return { kind: "systemd", file: unit, ok: r.status === 0, detail: (r.stderr || r.stdout || "").trim() };
  }
  if (process.platform === "darwin") {
    const dir = join(homedir(), "Library", "LaunchAgents");
    mkdirSync(dir, { recursive: true });
    const plist = join(dir, `${HOST_NAME}.plist`);
    writeFileSync(plist, launchAgentPlist(), "utf8");
    const r = spawnSync("launchctl", ["bootstrap", `gui/${process.getuid()}`, plist], { encoding: "utf8" });
    return { kind: "launchd", file: plist, ok: r.status === 0, detail: (r.stderr || r.stdout || "").trim() };
  }
  return { kind: "none", file: null, ok: false, detail: "autostart not supported on this platform — use npm run runner" };
}

/** Remove every artifact installNativeHost/installService wrote; missing files are fine. */
export function uninstallNativeHost() {
  const removed = [];
  for (const dir of detectBrowserDirs()) {
    const f = join(dir, `${HOST_NAME}.json`);
    if (existsSync(f)) { rmSync(f, { force: true }); removed.push(f); }
  }
  for (const f of [join(CONFIG_DIR, "native-host.sh"), join(CONFIG_DIR, "native-host.cmd")]) {
    if (existsSync(f)) { rmSync(f, { force: true }); removed.push(f); }
  }
  const unit = join(homedir(), ".config", "systemd", "user", "truncador-runner.service");
  const plist = join(homedir(), "Library", "LaunchAgents", `${HOST_NAME}.plist`);
  if (existsSync(unit)) {
    spawnSync("systemctl", ["--user", "disable", "--now", "truncador-runner.service"], { encoding: "utf8" });
    rmSync(unit, { force: true }); removed.push(unit);
  }
  if (existsSync(plist)) {
    spawnSync("launchctl", ["bootout", `gui/${process.getuid()}`, plist], { encoding: "utf8" });
    rmSync(plist, { force: true }); removed.push(plist);
  }
  return { removed };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes("--check") || argv.includes("--json")) process.exit((await runSetup(argv)).exitCode);
  else if (argv.includes("--uninstall")) console.log(JSON.stringify(uninstallNativeHost(), null, 2));
  else {
    const extArg = argv.find((a) => a.startsWith("--extension-id="));
    const out = installNativeHost({ extensionId: extArg ? extArg.slice(15) : null, autostart: argv.includes("--autostart") });
    console.log(`✅ Native host wrapper: ${out.wrapper}`);
    for (const f of out.installed) console.log(`   manifest → ${f}`);
    if (!out.installed.length) console.log("⚠️  no supported browser dirs detected — load the extension, then re-run");
    if (out.service) console.log(`${out.service.ok ? "✅" : "⚠️"} autostart (${out.service.kind}): ${out.service.detail || out.service.file}`);
    console.log("\nNext: reload the extension, then use Start/Stop Runner in the popup.");
  }
}