/**
 * Truncador — one-shot setup wizard (scripts/setup.mjs)
 * v0.5.0-dev Pass 2: combines the hardware tuner (GPU tier detection) and the
 * doctor checks in a single pass, optionally mints a teammate invite token,
 * and points at the local deck. Non-interactive with --check or --json (or
 * whenever stdin is not a TTY); interactive mode only asks about the invite.
 * Zero npm dependencies — everything is reused from tune.mjs / doctor.mjs /
 * invite.mjs, and every probe goes through execFile-based runCli/fetchJson.
 */

import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";

import { runTune } from "./tune.mjs";
import { runDoctor, findRunnerSecret } from "./doctor.mjs";
import { createInvite, buildJoinCommand, DEFAULT_HOST_URL } from "./invite.mjs";

export const DECK_URL = "http://127.0.0.1:4815/deck";
const ICONS = { ok: "✅", warn: "⚠️", fail: "❌", skip: "➖" };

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

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const out = await runSetup();
  process.exit(out.exitCode);
}
