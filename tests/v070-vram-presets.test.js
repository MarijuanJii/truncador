/**
 * Truncador — universal VRAM preset tests (tests/v070-vram-presets.test.js)
 *
 * Run with: node --test tests/v070-vram-presets.test.js
 * Covers the v0.7.0 brand-free hardware story end to end:
 *   - popup-pro.js HW_PRESETS (loaded through the dock.test.js createRequire seam):
 *     universal tiers, gamedev budget, legacy rtx4070ti/pascal6gb aliases.
 *   - scripts/tune.mjs TIERS mirror the popup budgets one-to-one with matching
 *     context sizes; labels carry no GPU brand names.
 *   - RAM auto-sizing: ramProfile() quantizes the KV cache under 48 GiB and
 *     buildServerCommand() renders --cache-type-k q8_0 only when told to.
 *   - nvidia-smi CSV parsing + tier recommendation (multi-GPU sums, CPU fallback).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
req("../extension/popup-pro.js"); // IIFE registers globalThis.TruncadorPopupPro (no DOM at load)
const { HW_PRESETS } = globalThis.TruncadorPopupPro;

const GIB = 1024 ** 3;

test("HW_PRESETS: universal tiers, gamedev flag and off switch", () => {
  assert.equal(HW_PRESETS.off, null);
  assert.deepEqual(HW_PRESETS["6gb-8gb"], { maxTokens: 2048, maxLoc: 350 });
  assert.deepEqual(HW_PRESETS["12gb"], { maxTokens: 4096, maxLoc: 350 });
  assert.deepEqual(HW_PRESETS["16gb-24gb-plus"], { maxTokens: 8192, maxLoc: 350 });
  assert.deepEqual(HW_PRESETS.gamedev, { maxTokens: 4096, maxLoc: 350, gamedev: true }, "Game Dev stays a distinct strict-mode budget");
});

test("legacy rtx4070ti/pascal6gb aliases resolve to their universal budgets", () => {
  assert.deepEqual(HW_PRESETS.rtx4070ti, { maxTokens: 4096, maxLoc: 350 });
  assert.deepEqual(HW_PRESETS.pascal6gb, { maxTokens: 2048, maxLoc: 350 });
  assert.equal(HW_PRESETS.rtx4070ti.maxTokens, HW_PRESETS["12gb"].maxTokens);
  assert.equal(HW_PRESETS.pascal6gb.maxTokens, HW_PRESETS["6gb-8gb"].maxTokens);
});

test("universal keys are brand-free (no GPU vendor names outside the legacy aliases)", () => {
  const universal = Object.keys(HW_PRESETS).filter((k) => k !== "rtx4070ti" && k !== "pascal6gb");
  assert.deepEqual(universal.sort(), ["12gb", "16gb-24gb-plus", "6gb-8gb", "gamedev", "off"]);
  for (const k of universal) assert.doesNotMatch(k, /rtx|nvidia|geforce|pascal|quadro/i, `"${k}" leaks a brand name`);
});

test("tune.mjs TIERS mirror the popup budgets one-to-one with brand-free labels", async () => {
  const { TIERS } = await import("../scripts/tune.mjs");
  assert.deepEqual(TIERS.map((t) => t.tier), ["16gb-24gb-plus", "12gb", "6gb-8gb", "cpu-only"]);
  assert.deepEqual(TIERS.slice(0, 3).map((t) => t.label), ["16GB\u201324GB+ VRAM", "12GB VRAM", "6GB\u20138GB VRAM"]);
  for (const t of TIERS.slice(0, 3)) {
    assert.equal(HW_PRESETS[t.tier].maxTokens, t.maxTokens, `${t.tier}: popup and tuner budgets agree`);
    assert.equal(t.ctx, t.maxTokens, `${t.tier}: context window matches the token budget`);
  }
  const mins = TIERS.map((t) => t.minVramMiB);
  assert.deepEqual(mins, [...mins].sort((a, b) => b - a), "tiers are ordered richest-first for recommendTier()");
});

test("ramProfile quantizes the KV cache below 48 GiB and not above", async () => {
  const { ramProfile, RAM_CACHE_THRESHOLD_GIB } = await import("../scripts/tune.mjs");
  assert.equal(RAM_CACHE_THRESHOLD_GIB, 48);
  assert.deepEqual(ramProfile(32 * GIB), { ramGiB: 32, cacheTypeK: "q8_0" });
  assert.deepEqual(ramProfile(64 * GIB), { ramGiB: 64, cacheTypeK: null });
  assert.equal(ramProfile(48 * GIB).cacheTypeK, null, "exactly 48 GiB is not quantized");
  assert.equal(ramProfile(47.6 * GIB).cacheTypeK, null, "47.6 rounds up to 48 → no quant");
  assert.equal(ramProfile(47.4 * GIB).cacheTypeK, "q8_0", "47.4 rounds down to 47 → quant");
});

test("buildServerCommand renders the KV flag only when the profile asks for it", async () => {
  const { TIERS, buildServerCommand } = await import("../scripts/tune.mjs");
  const big = TIERS[0]; // Qwen4-35B-A3B UD-Q4_K_XL
  const quantized = buildServerCommand(big, { port: 9090, ram: { cacheTypeK: "q8_0" } });
  assert.match(quantized, /llama-server -m Qwen4-35B-A3B\.gguf/, "quant suffix stripped, spaces dashed");
  assert.match(quantized, /--port 9090/);
  assert.match(quantized, /--cache-type-k q8_0/);
  const plain = buildServerCommand(big, { ram: { cacheTypeK: null } });
  assert.doesNotMatch(plain, /--cache-type-k/, "no quant flag on roomy-RAM boxes");
  assert.match(plain, /-c 8192/, "default context comes from the tier");
  const overridden = buildServerCommand(big, { ctxOverride: 4096, ram: { cacheTypeK: null } });
  assert.match(overridden, /-c 4096/, "ctxOverride wins over the tier default");
  const mid = buildServerCommand(TIERS[1], { ram: { cacheTypeK: null } });
  assert.match(mid, /-m Qwen2\.5-Coder-14B\.gguf/);
});

test("parseNvidiaSmi reads the CSV and drops rows without a finite total", async () => {
  const { parseNvidiaSmi } = await import("../scripts/tune.mjs");
  const gpus = parseNvidiaSmi("NVIDIA GeForce RTX 4070 Ti, 45, 8000, 12288\nbroken-row\n");
  assert.deepEqual(gpus, [{ name: "NVIDIA GeForce RTX 4070 Ti", tempC: 45, freeMiB: 8000, totalMiB: 12288 }]);
});

test("recommendTier sums multi-GPU VRAM and falls back to CPU-only", async () => {
  const { recommendTier } = await import("../scripts/tune.mjs");
  assert.equal(recommendTier([{ totalMiB: 24_000 }]).tier, "16gb-24gb-plus");
  assert.equal(recommendTier([{ totalMiB: 12_000 }]).tier, "12gb");
  assert.equal(recommendTier([{ totalMiB: 8_000 }]).tier, "6gb-8gb");
  assert.equal(recommendTier([{ totalMiB: 3_000 }]).tier, "cpu-only");
  assert.equal(recommendTier([{ totalMiB: 6_000 }, { totalMiB: 6_000 }]).tier, "12gb", "sidecar VRAM adds up");
  const none = recommendTier([]);
  assert.equal(none.tier, "cpu-only");
  assert.equal(none.totalVramMiB, 0);
});
