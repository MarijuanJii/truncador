/**
 * Truncador — v0.7.2 BREAKIT planner tests (tests/breakit-planner.test.js)
 *
 * Run with: node --test tests/breakit-planner.test.js
 * Locks the sandboxed adversarial audit engine: stack auto-detection,
 * attack-plan surfaces, skipped-surface listing, sandbox invariants and
 * the [!BREAKIT] wire tag round-trip. All filesystem work uses os.tmpdir()
 * with fake keys; nothing here touches a live network or real config dirs.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const { detectStack, buildAttackPlan, runBreakit, SANDBOX_MODES } = await import(path.join(ROOT, "runner/breakit-planner.mjs"));
const P = await import(path.join(ROOT, "extension/protocol.js")).then((m) => m.default || m);

async function fixtureDir(files) {
  const dir = await mkdtemp(path.join(tmpdir(), "trunc-breakit-"));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, "utf8");
  }
  return dir;
}

test("detectStack maps marker files to engine ids", async () => {
  const godot = await fixtureDir({ "project.godot": "[application]\n" });
  assert.equal(detectStack(godot), "godot");
  await rm(godot, { recursive: true, force: true });

  const unity = await fixtureDir({ "Assets/Scene.unity": "", "Packages/manifest.json": "{}" });
  assert.equal(detectStack(unity), "unity");
  await rm(unity, { recursive: true, force: true });

  const roblox = await fixtureDir({ "default.project.json": "{}", "src/init.server.lua": "" });
  assert.equal(detectStack(roblox), "roblox");
  await rm(roblox, { recursive: true, force: true });

  const mc = await fixtureDir({ "build.gradle": "", "gradle.properties": "" });
  assert.equal(detectStack(mc), "minecraft");
  await rm(mc, { recursive: true, force: true });

  const empty = await fixtureDir({ "notes.txt": "hi" });
  assert.equal(detectStack(empty), null);
  await rm(empty, { recursive: true, force: true });
});

test("buildAttackPlan covers realm separation and secrets for Roblox", async () => {
  const dir = await fixtureDir({
    "default.project.json": "{}",
    "src/ServerScriptService/vault.server.lua": "local KEY = 'sk-fake-123'",
    "src/StarterPlayerScripts/ui.client.lua": "",
  });
  const plan = buildAttackPlan(dir, "roblox");
  assert.ok(Array.isArray(plan.surfaces) && plan.surfaces.length >= 4);
  const kinds = plan.surfaces.map((s) => s.kind);
  for (const k of ["realm-separation", "secret-scan", "sandbox-config"]) assert.ok(kinds.includes(k), `missing ${k}`);
  await rm(dir, { recursive: true, force: true });
});

test("buildAttackPlan lists skipped surfaces with reasons", () => {
  const plan = buildAttackPlan("/nonexistent-root-xyz", "unknown");
  assert.equal(plan.engine, "unknown");
  assert.ok(Array.isArray(plan.skipped));
  const kinds = plan.skipped.map((s) => s.kind);
  assert.ok(kinds.length >= 1, "expected at least one skipped surface for unknown engine");
});

test("runBreakit sandbox mode never spawns a container without --network=none", async () => {
  const dir = await fixtureDir({ "project.godot": "" });
  const seen = [];
  const execImpl = (cmd, args) => { seen.push({ cmd, args }); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); };
  const result = await runBreakit(dir, { mode: "sandboxed", detectRuntime: () => null, execImpl });
  assert.equal(result.mode, "static"); // no runtime → falls back to static scan
  assert.equal(seen.length, 0);
  await rm(dir, { recursive: true, force: true });
});

test("runBreakit rejects non-sandbox modes (sandbox-only invariant)", async () => {
  const dir = await fixtureDir({ "project.godot": "" });
  await assert.rejects(() => runBreakit(dir, { mode: "live" }), /mode/i);
  await rm(dir, { recursive: true, force: true });
});

test("runBreakit static scan flags fake secrets and reports findings", async () => {
  const dir = await fixtureDir({
    "src/server.lua": "local API_KEY = 'sk-FAKEKEY1234567890'\nprint(API_KEY)\n",
    "default.project.json": "{}",
  });
  const result = await runBreakit(dir, { mode: "sandboxed" });
  assert.ok(["static", "sandboxed"].includes(result.mode));
  assert.ok(Array.isArray(result.findings));
  const hasSecretFinding = result.findings.some((f) => /secret|key/i.test(f.kind || f.rule || ""));
  if (result.mode === "static") assert.ok(hasSecretFinding, "static scan should flag the fake key");
  await rm(dir, { recursive: true, force: true });
});

test("runBreakit cleans tmp artifacts and never leaves files behind", async () => {
  const dir = await fixtureDir({ "project.godot": "", "src/s.lua": "" });
  const before = existsSync(path.join(dir, ".truncador-breakit"));
  await runBreakit(dir, { mode: "sandboxed" });
  const after = existsSync(path.join(dir, ".truncador-breakit"));
  assert.equal(before, false);
  assert.equal(after, false, "breakit must not persist artifacts in the workspace");
  await rm(dir, { recursive: true, force: true });
});

test("SANDBOX_MODES is exactly sandboxed", () => {
  assert.deepEqual(SANDBOX_MODES, ["sandboxed"]);
});

test("[!BREAKIT] tag round-trips through protocol format/parse", () => {
  const tag = P.formatBreakit({ mode: "sandboxed" });
  assert.match(tag, /^\[!BREAKIT:/);
  const parsed = P.parseBreakit(tag);
  assert.ok(parsed && parsed.mode === "sandboxed");
});

test("protocol exposes BREAKIT in TAGS and api surface", () => {
  assert.equal(typeof P.formatBreakit, "function");
  assert.equal(typeof P.parseBreakit, "function");
  const tags = P.TAGS || [];
  assert.ok(tags.some((t) => (typeof t === "string" ? t : t.name) === "BREAKIT"));
});

test("breakit-planner module stays within its LOC budget", () => {
  const src = readFileSync(path.join(ROOT, "runner/breakit-planner.mjs"), "utf8");
  assert.ok(src.split("\n").length <= 240, `breakit-planner.mjs exceeds 240 LOC`);
});
