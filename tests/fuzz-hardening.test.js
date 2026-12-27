/**
 * Truncador — adversarial hardening fuzz (tests/fuzz-hardening.test.js)
 * v0.4.0-dev Pass 2C: deterministic (mulberry32, seed 0xC0FFEE) stress of the
 * new defenses — 500 iterations of hostile events through the HMAC hash-chained
 * audit log (prototype-pollution keys, emoji, control chars, nested objects,
 * huge strings), tamper-op detection on a copied log, readCappedJson boundary/
 * overflow fuzz, stripAnsi injection/idempotency fuzz, and a random TOFU key
 * sequence. Every assertion is reproducible: same seed ⇒ same run.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AuditLog } from "../runner/audit-log.mjs";
import { verifyAuditChain } from "../runner/audit-chain.mjs";
import { createNodeRegistry, readCappedJson, stripAnsi } from "../runner/node-registry.mjs";

const SEED = 0xC0FFEE;
const SECRET = "fuzz-audit-secret-0123456789abcdef";

/** Deterministic PRNG (mulberry32): same seed ⇒ identical sequence everywhere. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HEX = "0123456789abcdef";
const PRINTABLE = "abcXYZ 019\"'\\{}[]:;/=+-_éü漢👑\u0000\u0001\u001b\u007f";

/** Random printable/control string of at most maxLen chars (may contain ESC). */
function randomText(rnd, maxLen) {
  let s = "";
  const n = Math.floor(rnd() * maxLen);
  for (let i = 0; i < n; i++) s += PRINTABLE[Math.floor(rnd() * PRINTABLE.length)];
  return s;
}

/** Random ANSI escape: complete CSI, OSC (BEL or ST), or lone/partial ESC. */
function randomAnsiSeq(rnd) {
  const roll = rnd();
  if (roll < 0.45) { // CSI: ESC [ params… final
    let s = "\x1b[";
    for (let i = 0, n = Math.floor(rnd() * 6); i < n; i++) s += "0123456789;?"[Math.floor(rnd() * 13)];
    return s + String.fromCharCode(0x40 + Math.floor(rnd() * 63)); // [@-~]
  }
  if (roll < 0.75) return `\x1b]${randomText(rnd, 20)}${rnd() < 0.5 ? "\x07" : "\x1b\\"}`;
  return rnd() < 0.5 ? "\x1b" : `\x1b${String.fromCharCode(0x40 + Math.floor(rnd() * 63))}`;
}

/** Hostile event: risky own keys (incl. __proto__), emoji, control chars, nesting, bulk. */
function randomEvent(rnd) {
  const ev = {};
  const keys = ["__proto__", "constructor", "prototype", "polluted", "isAdmin", "note"];
  for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++) {
    const key = keys[Math.floor(rnd() * keys.length)];
    const roll = rnd();
    if (roll < 0.25) ev[key] = randomText(rnd, 24);
    else if (roll < 0.45) ev[key] = { deep: { deeper: [randomText(rnd, 8), rnd() * 1e6] } };
    else if (roll < 0.55) ev[key] = "x".repeat(2000 + Math.floor(rnd() * 6000)); // bulk, printable only
    else if (roll < 0.7) ev[key] = rnd();
    else ev[key] = randomText(rnd, 4);
  }
  if (rnd() < 0.35) Object.assign(ev, JSON.parse('{"__proto__": {"polluted": true}}')); // own key, not a setter hit
  return ev;
}

/** Fake streaming fetch body: random chunk sizes, exactly like a real ReadableStream. */
function streamRes(text, rnd) {
  const buf = Buffer.from(text);
  let off = 0;
  return { body: { getReader: () => ({
    read: async () => {
      if (off >= buf.length) return { done: true };
      const end = Math.min(buf.length, off + 1 + Math.floor(rnd() * 512));
      const value = buf.subarray(off, end);
      off = end;
      return { done: false, value };
    },
    cancel: async () => {},
  }) } };
}

// --- 1. 500-iteration chained-log fuzz -------------------------------------------------------

test("fuzz: 500 iterations of hostile events keep the HMAC chain verifiable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-fuzz-"));
  const file = join(dir, "audit.jsonl");
  const rnd = mulberry32(SEED);
  const log = new AuditLog({ file, maxBytes: 8 * 1024 * 1024, secret: SECRET });
  let appended = 0;
  for (let iter = 0; iter < 500; iter++) {
    const batch = 1 + Math.floor(rnd() * 3);
    for (let b = 0; b < batch; b++) {
      await log.append(randomEvent(rnd));
      appended++;
    }
    if (iter % 50 === 49) { // periodic clean-chain checkpoints
      const res = verifyAuditChain(file, SECRET);
      assert.equal(res.ok, true, `iter ${iter}: ${JSON.stringify(res)}`);
      assert.equal(res.count, appended);
      assert.equal(res.fromGenesis, true);
    }
  }
  const final = verifyAuditChain(file, SECRET);
  assert.equal(final.ok, true, JSON.stringify(final));
  assert.equal(final.count, appended);
  // Prototype-pollution canaries: hostile __proto__ keys must stay inert data.
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).isAdmin, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  await rm(dir, { recursive: true, force: true });
});

// --- 2. Tamper ops on a copied log -----------------------------------------------------------

test("fuzz: flip/delete/duplicate/reorder/insert tampering is always detected", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-tamper-"));
  const file = join(dir, "audit.jsonl");
  const log = new AuditLog({ file, secret: SECRET });
  for (let i = 0; i < 12; i++) await log.append({ op: `op-${i}`, n: i });
  const original = (await readFile(file, "utf8")).split("\n").filter(Boolean);
  assert.equal(verifyAuditChain(file, SECRET).ok, true); // sanity: untouched log verifies
  const rnd = mulberry32(SEED ^ 0x5A11);
  const pick = (n) => Math.floor(rnd() * n);
  const ops = {
    flipByte: (ls) => { // one char changed ⇒ malformed JSON or mac/prev mismatch
      const i = pick(ls.length);
      const j = pick(ls[i].length);
      const alt = "ABCDEF0123456789xyz{}\""[pick(24)];
      ls[i] = ls[i].slice(0, j) + (ls[i][j] === alt ? "!" : alt) + ls[i].slice(j + 1);
      return ls;
    },
    deleteLine: (ls) => { const i = pick(ls.length - 1); ls.splice(i, 1); return ls; }, // never the tail (truncation is out of scope)
    duplicateLine: (ls) => { const i = pick(ls.length); ls.splice(i + 1, 0, ls[i]); return ls; },
    reorderLines: (ls) => { const i = pick(ls.length - 1); [ls[i], ls[i + 1]] = [ls[i + 1], ls[i]]; return ls; },
    insertGarbageLine: (ls) => {
      ls.splice(pick(ls.length + 1), 0, rnd() < 0.5 ? "not-json-at-all" : '{"evil":true}');
      return ls;
    },
  };
  for (const [name, mutate] of Object.entries(ops)) {
    await writeFile(file, `${mutate(original.slice()).join("\n")}\n`);
    const res = verifyAuditChain(file, SECRET);
    assert.equal(res.ok, false, `${name} went undetected`);
  }
  await rm(dir, { recursive: true, force: true });
});

// --- 3. readCappedJson boundary + overflow fuzz ------------------------------------------------

test("fuzz: readCappedJson accepts ≤cap bodies and rejects >cap with random chunking", async () => {
  const rnd = mulberry32(SEED ^ 0xC49);
  for (let i = 0; i < 200; i++) {
    const cap = 16 + Math.floor(rnd() * 480);
    const base = JSON.stringify({ i, pad: "" }).length; // ASCII ⇒ byteLength === length
    const target = cap - 2 + Math.floor(rnd() * 5); // straddle the boundary both ways
    const payload = JSON.stringify({ i, pad: "x".repeat(Math.max(0, target - base)) });
    const res = streamRes(payload, rnd);
    if (Buffer.byteLength(payload) <= cap) {
      assert.deepEqual(await readCappedJson(res, cap), { i, pad: "x".repeat(Math.max(0, target - base)) });
    } else {
      await assert.rejects(() => readCappedJson(res, cap), /probe body exceeds/);
    }
  }
  // Exact-boundary pair: length === cap passes, cap+1 throws.
  const exact = JSON.stringify({ pad: "x".repeat(64 - JSON.stringify({ pad: "" }).length) });
  assert.equal(exact.length, 64);
  assert.deepEqual(await readCappedJson(streamRes(exact, rnd), 64), JSON.parse(exact));
  await assert.rejects(() => readCappedJson(streamRes(`${exact} `, rnd), 64), /exceeds/);
});

// --- 4. stripAnsi injection + idempotency fuzz ---------------------------------------------------

test("fuzz: stripAnsi removes every escape introducer and is idempotent", () => {
  const rnd = mulberry32(SEED ^ 0x5711);
  for (let i = 0; i < 300; i++) {
    let s = "";
    for (let p = 0, n = 1 + Math.floor(rnd() * 6); p < n; p++) {
      s += rnd() < 0.5 ? randomAnsiSeq(rnd) : randomText(rnd, 12).replaceAll("\x1b", "");
    }
    const stripped = stripAnsi(s);
    assert.ok(!stripped.includes("\x1b"), `ESC survived: ${JSON.stringify(stripped)}`);
    assert.equal(stripAnsi(stripped), stripped, "not idempotent");
    const plain = randomText(rnd, 40).replaceAll("\x1b", "");
    assert.equal(stripAnsi(plain), plain, "plain text was altered");
  }
});

// --- 5. TOFU pin sequence fuzz -------------------------------------------------------------------

test("fuzz: TOFU pins track first-seen keys; swaps rejected until unpin", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-tofu-"));
  const reg = createNodeRegistry({ envRaw: "", nodesFile: join(dir, "nodes.json"), localUrl: "http://127.0.0.1:9" });
  const rnd = mulberry32(SEED ^ 0x0BAD);
  const expected = new Map(); // id → pinned key (lowercase), mirrored from the registry's view
  const badKeys = ["z".repeat(88), "a".repeat(87), "g1".repeat(44)];
  for (let i = 0; i < 300; i++) {
    const id = `n${Math.floor(rnd() * 4)}`;
    if (rnd() < 0.12) { reg.unpin(id); expected.delete(id); continue; } // operator accepts a rotation
    const isBad = rnd() < 0.25;
    const key = isBad ? badKeys[Math.floor(rnd() * badKeys.length)]
      : Array.from({ length: 88 }, () => {
          const h = HEX[Math.floor(rnd() * 16)];
          return rnd() < 0.5 ? h : h.toUpperCase();
        }).join("");
    const url = `http://${id}.peer:8081`;
    if (isBad) {
      assert.throws(() => reg.upsert({ id, url, publicKey: key }), /bad publicKey/);
      continue; // format gate fires before any pin comparison — state unchanged
    }
    const pinned = expected.get(id);
    if (pinned != null && pinned !== key.toLowerCase()) {
      assert.throws(() => reg.upsert({ id, url, publicKey: key }), /TOFU pin/);
      continue;
    }
    const rec = reg.upsert({ id, url, publicKey: key });
    assert.equal(rec.publicKey, key); // record keeps the presented casing…
    assert.equal(reg.getPinnedKey(id), key.toLowerCase()); // …pin is normalized
    expected.set(id, key.toLowerCase());
  }
  await rm(dir, { recursive: true, force: true });
});
