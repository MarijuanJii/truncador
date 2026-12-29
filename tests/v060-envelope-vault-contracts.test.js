/**
 * Truncador — v0.6.0-dev Pass 1 tests (tests/v060-envelope-vault-contracts.test.js)
 *
 * Run with: node --test tests/v060-envelope-vault-contracts.test.js
 * Covers: monotonic downward capability intersection (no widening of web or
 * readExtra past the User Ceiling), [!SHIFT_ROLE] Workhorse demotion dropping
 * web+shell, auto-provisioned $TMPDIR/truncador-<sessionId> scratch (rw, zero
 * prompts) with sibling /tmp blocked, :ro enforcement for extraReadDirs,
 * protected main/master branch guard, policy file 0600 enforcement, smart
 * punctuation normalization, brace/fence structural completeness, tail-pinned
 * [!CONSTRAINTS] footers, the fence-free handoff vault (redaction + control
 * char stripping + FIFO cap), /deck sanitization through the shared singleton,
 * and [!API_LOCK] contract verification of locked routes/directives/keys.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_USER_CEILING, SHIFT_ROLE_DIRECTIVE, safeSessionId, policyPathFrom,
  loadUserCeiling, intersectStepEnvelope, checkBranchAndTreeGuard,
} from "../runner/capability-envelope.mjs";
import { createHandoffVault, HANDOFF_CAP } from "../runner/handoff-vault.mjs";
import { CONTRACTS_FILE, API_LOCK_DIRECTIVE, loadContracts, collectSourceTexts, verifyContracts } from "../runner/contract-guard.mjs";
import { createRunner, signRequest } from "../runner/truncador-runner.mjs";

const require = createRequire(import.meta.url);
const Guard = require("../extension/output-guard.js"); // module.exports seam (inert under Node)

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "v060-test-secret";
const mktmp = () => mkdtempSync(join(tmpdir(), "truncador-v060-"));

/** Signed headers for the runner's HMAC scheme: `${ts}.${method}.${path}.${body}`. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return { "content-type": "application/json", "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts) };
}

// --- monotonic capability envelope ----------------------------------------------------------------------

test("envelope: intersection is downward-only — web and readExtra never widen past the ceiling", () => {
  const dir = mktmp();
  try {
    const allowed = join(dir, "allowed"); mkdirSync(allowed);
    const sub = join(allowed, "sub"); mkdirSync(sub);
    const ceiling = { web: false, allowTmp: true, extraReadDirs: [allowed] };
    // Step asks for web + a dir outside the ceiling: neither may be granted.
    const env = intersectStepEnvelope({ userCeiling: ceiling, stepEnvelope: { web: true, readExtra: ["/etc", sub] }, sessionId: "s1" });
    assert.equal(env.web, false, "web stays off — ceiling says no");
    assert.deepEqual(env.readExtra.map((r) => r.path), [sub], "only the in-ceiling dir survives");
    assert.equal(env.readExtra[0].access, "ro", "extraReadDirs are strict :ro");
    assert.deepEqual(env.rejectedReadExtra, [{ path: "/etc", reason: "OUTSIDE_CEILING" }]);
    // A second intersection over an already-narrowed envelope cannot re-grant web.
    const again = intersectStepEnvelope({ userCeiling: ceiling, stepEnvelope: env, sessionId: "s1" });
    assert.equal(again.web, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("envelope: [!SHIFT_ROLE] demotion to workhorse drops web+shell, never widens", () => {
  assert.equal(SHIFT_ROLE_DIRECTIVE, "[!SHIFT_ROLE]", "directive token is contract-locked");
  const ceiling = { web: true, allowTmp: false, extraReadDirs: [] };
  // Explicit role demotion.
  const env = intersectStepEnvelope({ userCeiling: ceiling, stepEnvelope: { web: true, shell: true, write: true }, sessionId: "s2", role: "workhorse" });
  assert.equal(env.role, "workhorse");
  assert.equal(env.web, false); assert.equal(env.shell, false);
  assert.equal(env.write, true, "write survives the demotion");
  assert.ok(env.denied.includes("shift-role-workhorse-drops-web-and-shell"));
  // Architect carrying a shiftedTo marker is demoted identically.
  const shifted = intersectStepEnvelope({ userCeiling: ceiling, stepEnvelope: { web: true, shell: true, shiftedTo: "workhorse" }, sessionId: "s2", role: "architect" });
  assert.equal(shifted.web, false); assert.equal(shifted.shell, false);
});

test("envelope: per-session scratch auto-provisions rw; sibling tmp paths are blocked", (t) => {
  const sid = `v060-scratch-${process.pid}`;
  const scratch = join(tmpdir(), `truncador-${safeSessionId(sid)}`);
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const env = intersectStepEnvelope({ userCeiling: { allowTmp: true }, stepEnvelope: {}, sessionId: sid });
  assert.deepEqual(env.scratch, { path: scratch, access: "rw" }, "scratch exists with zero prompts");
  assert.ok(existsSync(scratch), "scratch dir is really provisioned on disk");
  // A sibling truncador-* dir (not ours) and any foreign tmp path stay blocked.
  const sibling = join(tmpdir(), "truncador-someone-else"); mkdirSync(sibling, { recursive: true });
  t.after(() => rmSync(sibling, { recursive: true, force: true }));
  const probe = intersectStepEnvelope({ userCeiling: { allowTmp: true }, stepEnvelope: { readExtra: [sibling] }, sessionId: sid });
  assert.deepEqual(probe.rejectedReadExtra, [{ path: sibling, reason: "SIBLING_TMP_BLOCKED" }]);
  // allowTmp:false → no scratch at all.
  const off = intersectStepEnvelope({ userCeiling: { allowTmp: false }, stepEnvelope: {}, sessionId: sid });
  assert.equal(off.scratch, null);
});

test("envelope: protected main/master rejects autonomous writes unless overridden", () => {
  assert.deepEqual(DEFAULT_USER_CEILING.protectedBranches, ["main", "master"]);
  assert.deepEqual(checkBranchAndTreeGuard({ repoRoot: REPO_ROOT, branch: "main" }),
    { ok: false, error: "PROTECTED_BRANCH", branch: "main", repoRoot: REPO_ROOT });
  // Even an override refuses a dirty protected tree.
  const dirty = checkBranchAndTreeGuard({ branch: "master", dirty: true, allowProtected: true });
  assert.equal(dirty.ok, false); assert.equal(dirty.error, "DIRTY_PROTECTED_TREE");
  assert.equal(checkBranchAndTreeGuard({ branch: "feat/x" }).ok, true, "feature branches are free");
});

test("policy: missing file → locked defaults; group/other-readable file fails closed", (t) => {
  const dir = mktmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const missing = join(dir, "nope.json");
  assert.equal(loadUserCeiling({ policyPath: missing }).source, "defaults");
  assert.equal(loadUserCeiling({ env: {} }).file, join(process.env.HOME || "", ".config", "truncador", "policy.json"));
  const file = join(dir, "policy.json");
  writeFileSync(file, JSON.stringify({ web: true })); chmodSync(file, 0o644);
  assert.throws(() => loadUserCeiling({ policyPath: file }), /POLICY_INSECURE_MODE.*chmod 600/);
  chmodSync(file, 0o600);
  const ceil = loadUserCeiling({ policyPath: file });
  assert.equal(ceil.web, true); assert.equal(ceil.source, "file");
  assert.deepEqual(ceil.blockedPaths, DEFAULT_USER_CEILING.blockedPaths, "defaults backfill empty fields");
  assert.ok(policyPathFrom({ TRUNCADOR_POLICY_PATH: "/x/policy.json" }) === "/x/policy.json");
});

// --- output guard: normalize / completeness / tail constraints / handoff --------------------------------

test("output-guard: smart punctuation and zero-width chars normalize to ASCII", () => {
  const src = "\u201chello\u201d \u2018world\u2019 — dash \u2013 nbsp\u00A0here\u200B\u200C\u200D\uFEFF";
  assert.equal(Guard.normalizeSmartPunctuation(src), "\"hello\" 'world' -- dash - nbsp here");
  assert.equal(Guard.normalizeSmartPunctuation(null), "");
});

test("output-guard: structural completeness catches unclosed fences and brackets", () => {
  assert.deepEqual(Guard.checkStructuralCompleteness("ok {pair} [list] (group)"), { ok: true, issues: [] });
  // Fenced code with unbalanced brackets inside must NOT false-alarm.
  const fenced = "text\n```js\nif (a { [ \n```\nafter";
  assert.deepEqual(Guard.checkStructuralCompleteness(fenced), { ok: true, issues: [] });
  assert.ok(Guard.checkStructuralCompleteness("text\n```js\ncode").issues.includes("UNCLOSED_FENCE"));
  assert.ok(Guard.checkStructuralCompleteness("broken { and [mix").issues.includes("UNCLOSED_BRACKETS"));
  assert.ok(Guard.checkStructuralCompleteness("mismatch ) here").issues.includes("UNBALANCED_)"));
});

test("output-guard: [!CONSTRAINTS] footer pins at the very end within 80 tokens", () => {
  const out = Guard.appendTailConstraints("do the thing", "no shell\nno web");
  assert.ok(out.startsWith("do the thing\n\n[!CONSTRAINTS]\n"));
  assert.ok(out.endsWith("no shell\nno web\n"), "footer is the last thing in the prompt");
  const long = Guard.appendTailConstraints("p", "x".repeat(5000));
  const marker = "[!CONSTRAINTS]\n";
  const clipped = long.slice(long.indexOf(marker) + marker.length).replace(/\n$/, "");
  assert.ok(clipped.length <= Guard.TAIL_TOKEN_BUDGET * 4, `summary clipped to ~${Guard.TAIL_TOKEN_BUDGET} tokens`);
});

test("output-guard: [!STAGE_HANDOFF] blocks extract verbatim; cleaned prompt stays fence-free", () => {
  const src = ["before", "[!STAGE_HANDOFF] label=plan", "```mermaid", "graph TD; A-->B;", "```", "[/STAGE_HANDOFF]", "after"].join("\n");
  const { cleaned, staged } = Guard.extractStagedHandoffs(src);
  assert.equal(cleaned, "before\nafter");
  assert.equal(staged.length, 1);
  assert.equal(staged[0].label, "plan");
  assert.ok(staged[0].rawText.includes("```mermaid"), "nested fences travel verbatim");
  // Unclosed marker still stages at EOF; default label applies.
  const tail = Guard.extractStagedHandoffs("[!STAGE_HANDOFF]\ntrailing block");
  assert.equal(tail.staged[0].label, "handoff");
  assert.equal(tail.staged[0].rawText, "trailing block");
});

test("output-guard: stageHandoffs POSTs each block to the daemon route", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; };
  const res = await Guard.stageHandoffs("[!STAGE_HANDOFF] label=a\nraw", { stageUrl: "http://x/handoff/stage", fetchImpl });
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].ok, true);
  assert.deepEqual(seen[0].body, { label: "a", rawText: "raw" });
  // No stageUrl → pure extraction, no network.
  const pure = await Guard.stageHandoffs("[!STAGE_HANDOFF]\nx");
  assert.equal(pure.results.length, 0);
});

// --- handoff vault + contracts ---------------------------------------------------------------------------

test("vault: redacts secrets, strips control chars, FIFO-evicts oldest", () => {
  const vault = createHandoffVault({ cap: 2 });
  const secret = `sk-${"A1b2C3d4E5f6G7h8I9j0".repeat(2)}`;
  const staged = vault.stage({ label: "s", rawText: `token ${secret}\u0007bell` });
  assert.ok(staged.redactionCount >= 1, "redactor caught the key");
  assert.ok(staged.id && staged.bytes > 0);
  const latest = vault.latest();
  assert.equal(latest.text.includes(secret), false, "secret never leaves the vault");
  assert.equal(latest.text.includes("\u0007"), false, "control chars stripped from projection");
  vault.stage({ label: "two", rawText: "2" }); vault.stage({ label: "three", rawText: "3" });
  assert.equal(vault.size(), 2, "FIFO cap holds");
  assert.equal(vault.latest().label, "three");
  assert.deepEqual(Object.keys(vault.list()[0]).sort(), ["bytes", "createdAt", "id", "label"], "list is metadata-only");
  assert.equal(HANDOFF_CAP, 25);
});

test("contracts: [!API_LOCK] tokens verify against real sources; renames fail loudly", () => {
  assert.equal(API_LOCK_DIRECTIVE, "[!API_LOCK]");
  assert.ok(CONTRACTS_FILE === join(".truncador", "contracts.json"));
  const contracts = loadContracts({ repoRoot: REPO_ROOT });
  for (const token of ["/policy/evaluate", "/handoff/stage", "/handoff/latest", "/contracts/verify"]) {
    assert.ok(contracts.routes.includes(token), `route ${token} is locked`);
  }
  const report = verifyContracts({ contracts, sourceTexts: collectSourceTexts({ repoRoot: REPO_ROOT }) });
  assert.equal(report.ok, true, JSON.stringify(report.violations));
  assert.ok(report.checked >= 12, "every locked token was checked");
  // A renamed route/directive/key must surface as a violation.
  const broken = verifyContracts({ contracts: { routes: ["/policy/eval"], directives: ["[!REMOVED]"], responseKeys: ["nope"] }, sourceTexts: [{ file: "x", text: "" }] });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.violations.map((v) => v.token), ["/policy/eval", "[!REMOVED]", "nope"]);
});

// --- live runner: Pass 1 routes (signed) + /deck/handoff (unsigned projection) ----------------------------

test("runner: Pass 1 routes are signed, sanitized and share one vault with the deck", async (t) => {
  const dir = mktmp();
  const prevPolicy = process.env.TRUNCADOR_POLICY_PATH;
  process.env.TRUNCADOR_POLICY_PATH = join(dir, "absent-policy.json"); // deterministic defaults
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => {
    if (prevPolicy === undefined) delete process.env.TRUNCADOR_POLICY_PATH; else process.env.TRUNCADOR_POLICY_PATH = prevPolicy;
    await runner.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${runner.port}`;
  const post = async (path, body) => {
    const raw = JSON.stringify(body);
    return fetch(`${base}${path}`, { method: "POST", headers: signedHeaders(SECRET, "POST", path, raw), body: raw });
  };

  assert.equal((await fetch(`${base}/handoff/stage`, { method: "POST", body: "{}" })).status, 401, "Pass 1 routes inherit HMAC auth");

  const pol = await (await post("/policy/evaluate", { stepEnvelope: { web: true }, sessionId: "live-1", role: "architect" })).json();
  assert.equal(pol.ok, true);
  assert.equal(pol.envelope.web, false, "default ceiling keeps web off");
  assert.equal(typeof pol.envelope.scratch.path, "string");

  const secret = `sk-${"Z9y8X7w6V5u4T3s2R1q0".repeat(2)}`;
  const stageRes = await (await post("/handoff/stage", { label: "live", rawText: `key ${secret}\u0007`, redact: true })).json();
  assert.equal(stageRes.ok, true);
  assert.ok(stageRes.redactionCount >= 1 && stageRes.id);

  const latest = await (await fetch(`${base}/handoff/latest`, { headers: signedHeaders(SECRET, "GET", "/handoff/latest") })).json();
  assert.equal(latest.handoff.label, "live");
  assert.equal(latest.handoff.text.includes(secret), false, "signed projection is redacted");

  // The unsigned deck drawer reads the SAME vault — same id, same sanitized text.
  const deck = await (await fetch(`${base}/deck/handoff`)).json();
  assert.equal(deck.handoff.id, latest.handoff.id);
  assert.equal(deck.handoff.text.includes(secret), false, "deck projection is redacted too");
  assert.equal(deck.handoff.text.includes("\u0007"), false);

  const verify = await (await post("/contracts/verify", { repoRoot: REPO_ROOT })).json();
  assert.equal(verify.ok, true, JSON.stringify(verify.violations));
  assert.ok(verify.checked >= 12);

  assert.equal((await fetch(`${base}/nope`, { headers: signedHeaders(SECRET, "GET", "/nope") })).status, 404, "unknown paths still fall through");
});