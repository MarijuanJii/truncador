#!/usr/bin/env node
/**
 * Truncador — hardware tuner (scripts/tune.mjs)
 * v0.7.0: universal VRAM tiers (6GB–8GB / 12GB / 16GB–24GB+ — no GPU brand
 * names, they mirror the popup presets one-to-one) plus RAM auto-sizing via
 * os.totalmem(): under 48 GiB system RAM the KV cache gets --cache-type-k q8_0.
 * Detects the local GPU via nvidia-smi, picks the tier that fits the VRAM
 * budget, probes a live llama-server for health and slot headroom, optionally
 * runs a --bench micro-benchmark, and prints a ready-to-copy llama-server
 * command plus the token budget Truncador should use. Zero runtime npm deps
 * (node: built-ins only). Usage:
 *   node scripts/tune.mjs [--json] [--bench] [--url http://127.0.0.1:8081]
 */

import { totalmem } from "node:os";
import { pathToFileURL } from "node:url";
import { fetchJson, runCli } from "./doctor.mjs";

export const DEFAULT_LLAMA_URL = process.env.TRUNCADOR_LLAMA_URL || "http://127.0.0.1:8081";
export const BENCH_PROMPT = "Reply with exactly one short sentence about local AI inference.";
export const BENCH_TOKENS = 64; // short fixed completion → quick tok/s sample
export const RAM_CACHE_THRESHOLD_GIB = 48; // < 48 GiB system RAM → quantize the KV cache

/** Universal model tiers by total VRAM (MiB) — mirrors the popup HW presets. */
export const TIERS = [
  { minVramMiB: 15_000, tier: "16gb-24gb-plus", label: "16GB–24GB+ VRAM", model: "Qwen4-35B-A3B UD-Q4_K_XL",
    altModel: "Qwen2.5-Coder-14B Q4_K_M", ctx: 8_192, maxTokens: 8_192 },
  { minVramMiB: 10_000, tier: "12gb", label: "12GB VRAM", model: "Qwen2.5-Coder-14B Q4_K_M",
    altModel: "Qwen4-35B-A3B UD-Q4_K_XL", ctx: 4_096, maxTokens: 4_096 },
  { minVramMiB: 5_000, tier: "6gb-8gb", label: "6GB–8GB VRAM", model: "Qwen2.5-Coder-3B Q4_K_M",
    altModel: "Qwen3-4B Q4_K_M", ctx: 2_048, maxTokens: 2_048 },
  { minVramMiB: 0, tier: "cpu-only", label: "no NVIDIA GPU — CPU fallback", model: "Qwen2.5-Coder-3B Q4_K_M",
    altModel: "Qwen3-4B Q4 (expect slow tok/s)", ctx: 2_048, maxTokens: 900 },
];

/** v0.7.0 RAM auto-sizing: system RAM decides the KV-cache quantization advice. */
export function ramProfile(memBytes = totalmem()) {
  const gib = Math.max(0, Math.round(Number(memBytes) / 1024 ** 3));
  return { ramGiB: gib, cacheTypeK: gib < RAM_CACHE_THRESHOLD_GIB ? "q8_0" : null };
}

/** Parse `nvidia-smi --query-gpu=name,temperature.gpu,memory.free,memory.total` CSV. */
export function parseNvidiaSmi(out) {
  return String(out).split("\n").filter(Boolean).map((line) => {
    const [name, temp, freeMiB, totalMiB] = line.split(",").map((s) => s.trim());
    return { name, tempC: Number(temp), freeMiB: Number(freeMiB), totalMiB: Number(totalMiB) };
  }).filter((g) => Number.isFinite(g.totalMiB));
}

/** Pick the richest tier whose minVramMiB fits inside the detected VRAM. */
export function recommendTier(gpus) {
  const totalMiB = (gpus || []).reduce((sum, g) => sum + (g.totalMiB || 0), 0);
  return { ...TIERS.find((t) => totalMiB >= t.minVramMiB), totalVramMiB: totalMiB };
}

/**
 * v0.6.1: hardware-aware parallel subagent cap. VRAM tiers gate the base
 * fan-out; extra sidecar nodes (activeNodes) scale it up, hard-capped at 6.
 *   ≤8 GiB → 1 · ≤14 GiB → 2 (3 when a sidecar VRAM node is active)
 *   >14 GiB or activeNodes ≥ 3 → clamp(activeNodes + 1, 3, 6)
 */
export function computeMaxParallelSubagents({ vramMb = 0, activeNodes = 1 } = {}) {
  const n = Math.max(1, Math.floor(Number(activeNodes)) || 1);
  if (n >= 3 || vramMb > 14_336) return Math.min(6, Math.max(3, n + 1));
  if (vramMb <= 8_192) return 1;
  return n >= 2 ? 3 : 2; // ≤14 GiB tier: 2 slots, or 3 with sidecar VRAM
}

/** Ready-to-copy llama-server command for a tier (single-slot local stack). */
export function buildServerCommand(tier, { port = 8081, ctxOverride = null, ram = null } = {}) {
  const ctx = Number.isFinite(ctxOverride) && ctxOverride > 0 ? ctxOverride : tier.ctx;
  const kv = (ram || ramProfile()).cacheTypeK; // v0.7.0 RAM auto-sizing
  return [
    `llama-server -m ${tier.model.replace(/\s+(Q4_K_M|UD-Q4_K_XL)$/, "").replace(/\s/g, "-")}.gguf`,
    `  -c ${ctx} --host 127.0.0.1 --port ${port}${kv ? ` --cache-type-k ${kv}` : ""}`,
    "  # single-slot box: keep total_slots=1 and serialize subagents 1–2 at a time",
  ].join("\n");
}

/** Probe llama-server /health + /props for live slot headroom; null when down. */
export async function probeLlama(url, timeoutMs = 900) {
  try {
    await fetchJson(`${url}/health`, { timeoutMs });
    const info = { up: true };
    try {
      const props = await fetchJson(`${url}/props`, { timeoutMs });
      if (Number.isFinite(props.total_slots)) info.totalSlots = Math.max(1, props.total_slots);
      if (Number.isFinite(props.n_ctx)) info.ctx = props.n_ctx;
    } catch (err) { /* older llama-server without /props */ }
    return info;
  } catch (err) {
    return { up: false, error: err.message };
  }
}

/** --bench micro-benchmark: fixed short completion → tokens/sec from timings. */
export async function benchLlama(url, timeoutMs = 30_000) {
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/completion`, {
      method: "POST", signal: ac.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: BENCH_PROMPT, n_predict: BENCH_TOKENS, cache_prompt: false }),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const perSec = data?.timings?.predicted_per_second;
    return Number.isFinite(perSec) ? { ok: true, tokensPerSec: Math.round(perSec * 10) / 10, ms: Date.now() - started }
      : { ok: false, error: "no timings in response" };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Full tuning pass: GPU census → tier → live probe → optional bench. */
export async function runTune({ url = DEFAULT_LLAMA_URL, bench = false, port = 8081, activeNodes = 1 } = {}) {
  const smi = await runCli("nvidia-smi",
    ["--query-gpu=name,temperature.gpu,memory.free,memory.total", "--format=csv,noheader,nounits"], 2_000);
  const gpus = smi.ok ? parseNvidiaSmi(smi.out) : [];
  const gpuNote = smi.ok ? null : (/not found|ENOENT/i.test(smi.out) ? "nvidia-smi not found" : smi.out.split("\n")[0]);
  const tier = recommendTier(gpus);
  const ram = ramProfile(); // v0.7.0: system RAM drives KV-cache sizing advice
  const llama = await probeLlama(url);
  const result = { gpus, gpuNote, tier, ram, llama, command: buildServerCommand(tier, { port, ram }),
    maxParallelSubagents: computeMaxParallelSubagents({ vramMb: tier.totalVramMiB, activeNodes }) };
  if (bench) result.bench = llama.up ? await benchLlama(url) : { ok: false, error: "llama-server not up" };
  return result;
}

function printReport({ gpus, gpuNote, tier, ram, llama, command, bench, maxParallelSubagents }) {
  console.log(`🎛️  Truncador hardware tuner`);
  if (gpus.length) {
    for (const g of gpus) console.log(`   GPU: ${g.name} — ${g.tempC}°C, ${g.freeMiB}/${g.totalMiB} MiB VRAM free`);
  } else {
    console.log(`   GPU: ${gpuNote || "none detected"} — CPU-only tier`);
  }
  console.log(`\n📦 Recommended tier: ${tier.tier} (${tier.label}, ${tier.totalVramMiB} MiB total VRAM)`);
  console.log(`   Model: ${tier.model}   (alt: ${tier.altModel})`);
  console.log(`   Context: ${tier.ctx}   Token budget: ≤${tier.maxTokens.toLocaleString("en-US")} tokens per request`);
  console.log(`   System RAM: ${ram.ramGiB} GiB → KV cache ${ram.cacheTypeK ? `quantized (--cache-type-k ${ram.cacheTypeK})` : "full precision"}`);
  console.log(`   Parallel subagents: max_parallel=${maxParallelSubagents}`);
  if (llama.up) {
    const slots = llama.totalSlots ? `, total_slots=${llama.totalSlots}` : "";
    console.log(`\n🔌 llama-server: up at ${DEFAULT_LLAMA_URL}${slots}${llama.ctx ? `, n_ctx=${llama.ctx}` : ""}`);
    if (llama.totalSlots === 1) {
      console.log("   ⚠️ single-slot box — run translation subagents 1–2 at a time, never in parallel bursts");
    }
  } else {
    console.log(`\n🔌 llama-server: not reachable (${llama.error})`);
  }
  if (bench) {
    console.log(bench.ok ? `⏱️  Bench: ${bench.tokensPerSec} tok/s (${BENCH_TOKENS}-token sample, ${bench.ms}ms)`
      : `⏱️  Bench failed: ${bench.error}`);
  }
  console.log(`\n📋 Copy-paste server command:\n${command}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const urlArg = process.argv.find((a) => a.startsWith("--url="));
  const portArg = process.argv.find((a) => a.startsWith("--port="));
  const nodesArg = process.argv.find((a) => a.startsWith("--nodes="));
  const result = await runTune({
    url: urlArg ? urlArg.slice(6) : DEFAULT_LLAMA_URL,
    bench: process.argv.includes("--bench"),
    port: portArg ? Number(portArg.slice(7)) || 8081 : 8081,
    activeNodes: nodesArg ? Number(nodesArg.slice(8)) || 1 : 1,
  });
  if (process.argv.includes("--json")) console.log(JSON.stringify(result, null, 2));
  else printReport(result);
}
