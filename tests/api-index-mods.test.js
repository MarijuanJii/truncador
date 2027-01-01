/**
 * Truncador — v0.7.2 ecosystem + API index tests (tests/api-index-mods.test.js)
 *
 * Run with: node --test tests/api-index-mods.test.js
 * Locks the expanded game/modding ecosystem detection (Godot, Unity, Unreal,
 * Bevy, Three.js, Roblox, s&box, Minecraft, Project Zomboid, RimWorld,
 * Factorio, Terraria, WoW AddOns, Garry's Mod), the realm-separation checks
 * and the local [!API_REF] signature indexer. Filesystem fixtures live in
 * os.tmpdir() only; no live network anywhere.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const gate = await import(path.join(ROOT, "runner/gamedev-gate.mjs"));
const apiIndex = await import(path.join(ROOT, "runner/api-index.mjs"));

async function fixtureDir(files) {
  const dir = await mkdtemp(path.join(tmpdir(), "trunc-eco-"));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, "utf8");
  }
  return dir;
}

test("detectEngine recognizes the v0.7.2 modding ecosystems", async () => {
  const cases = [
    { files: { "default.project.json": "{}" }, engine: "roblox" },
    { files: { "game.sbproj": "{}", "Code/Main.razor": "" }, engine: "sbox" },
    { files: { "build.gradle": "", "src/main/java/x.java": "" }, engine: "minecraft" },
    { files: { "mods/example/mod.info": "" }, engine: "pz" },
    { files: { "About/About.xml": "<ModMetaData/>" }, engine: "rimworld" },
    { files: { "info.json": "{}" }, engine: "factorio" },
    { files: { "build.txt": "[mod]\nname=x\n" }, engine: "terraria" },
    { files: { "ExampleMod.toc": "## Title: x\n" }, engine: "wow" },
    { files: { "addon.json": "{}", "lua/autorun/x.lua": "" }, engine: "gmod" },
  ];
  for (const c of cases) {
    const dir = await fixtureDir(c.files);
    assert.equal(gate.detectEngine(dir), c.engine, `detectEngine(${Object.keys(c.files)[0]})`);
    await rm(dir, { recursive: true, force: true });
  }
});

test("detectEngine keeps existing engine mappings (no regression)", async () => {
  const godot = await fixtureDir({ "project.godot": "" });
  assert.equal(gate.detectEngine(godot), "godot");
  await rm(godot, { recursive: true, force: true });
  const web = await fixtureDir({ "package.json": "{}" });
  assert.equal(gate.detectEngine(web), "web");
  await rm(web, { recursive: true, force: true });
});

test("checkRealmSeparation flags server/client bleed in Roblox projects", async () => {
  const bad = await fixtureDir({
    "default.project.json": "{}",
    "src/StarterPlayerScripts/svc.lua": "local http = game:GetService('HttpService')\n",
  });
  const res = gate.checkRealmSeparation(bad, "roblox");
  assert.ok(res.findings.length >= 1, "expected realm bleed finding");
  await rm(bad, { recursive: true, force: true });

  const good = await fixtureDir({
    "default.project.json": "{}",
    "src/ServerScriptService/srv.lua": "",
    "src/StarterPlayerScripts/cli.lua": "",
  });
  assert.equal(gate.checkRealmSeparation(good, "roblox").findings.length, 0);
  await rm(good, { recursive: true, force: true });
});

test("checkRealmSeparation is inert for non-realm engines", async () => {
  const dir = await fixtureDir({ "project.godot": "", "main.lua": "" });
  assert.equal(gate.checkRealmSeparation(dir, "godot").findings.length, 0);
  await rm(dir, { recursive: true, force: true });
});

test("indexApi extracts signatures from .d.ts stubs", async () => {
  const dir = await fixtureDir({
    "types/three.d.ts": [
      "export class Mesh extends Object3D { constructor(geometry?: BufferGeometry); lookAt(x: number, y: number, z: number): void; }",
      "export function animate(fn: (t: number) => void): number;",
    ].join("\n"),
  });
  const block = apiIndex.indexApi(dir);
  assert.match(block, /^\[!API_REF:/);
  assert.match(block, /Mesh/);
  assert.match(block, /animate/);
  assert.ok(block.length <= 400 * 6, "API_REF block must stay within ~400 tokens");
  await rm(dir, { recursive: true, force: true });
});

test("indexApi extracts Lua and C# stub signatures", async () => {
  const dir = await fixtureDir({
    "api/roblox.lua": "-- @class Workspace\nfunction Workspace.GetPartsByName(names) end\n--- @event PlayerAdded\n",
    "stubs/unity.cs": "public class Transform { public Vector3 position; public void Rotate(Vector3 v); }\n",
  });
  const block = apiIndex.indexApi(dir);
  assert.match(block, /Workspace/);
  assert.match(block, /Transform/);
  await rm(dir, { recursive: true, force: true });
});

test("indexApi returns an empty-but-valid block when nothing is found", async () => {
  const dir = await fixtureDir({ "notes.md": "# nothing here" });
  const block = apiIndex.indexApi(dir);
  assert.match(block, /^\[!API_REF/);
  await rm(dir, { recursive: true, force: true });
});

test("api-index module stays within its LOC budget", () => {
  const src = readFileSync(path.join(ROOT, "runner/api-index.mjs"), "utf8");
  assert.ok(src.split("\n").length <= 220, `api-index.mjs exceeds 220 LOC`);
});

test("POST /project/api-index is wired into project routes", () => {
  const src = readFileSync(path.join(ROOT, "runner/project-init.mjs"), "utf8");
  assert.match(src, /api-index/);
  const runnerSrc = readFileSync(path.join(ROOT, "runner/truncador-runner.mjs"), "utf8");
  assert.match(runnerSrc, /\/project\/api-index/);
});
