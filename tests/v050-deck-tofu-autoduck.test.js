/**
 * Truncador — v0.5.0-dev Pass 1 tests (tests/v050-deck-tofu-autoduck.test.js)
 *
 * Run with: node --test tests/v050-deck-tofu-autoduck.test.js
 * Covers:
 *   - tofu-pins.mjs: durable pin store (0600, atomic, fail-closed on garbage),
 *     TRUNCADOR_KNOWN_PEERS_PATH override, registry TOFU rejection across a
 *     restart and the operator `--unpin` path from scripts/invite.mjs.
 *   - audio-bridge.mjs auto-duck: pactl volume math (−35%), delayed restore,
 *     Discord exclusion, mid-duck rollback, win32/darwin os-native, ENOENT noop.
 *   - deck-routes.mjs: HTTPS stream allowlist, fail-closed SSE sanitizer and
 *     the live runner's unsigned /deck cockpit (no secret/url/key/path leaks).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createTofuPinStore, resolvePinsFile, PINS_ENV_VAR } from "../runner/tofu-pins.mjs";
import { createNodeRegistry } from "../runner/node-registry.mjs";
import { unpinPeer } from "../scripts/invite.mjs";
import { startDiscordAutoDuck, stopDiscordAutoDuck } from "../runner/audio-bridge.mjs";
import { isAllowedStreamUrl, sanitizeDeckEvent, resanitizeFrame, STREAMSYNC_URL } from "../runner/deck-routes.mjs";
import { createRunner, signRequest, RUNNER_VERSION } from "../runner/truncador-runner.mjs";

const SECRET = "test-secret-v050-0123456789abcdef";
const KEY_A = "a".repeat(88); // valid 88-hex Ed25519 SPKI DER shape
const KEY_B = "b".repeat(88);

/** Signed headers for the runner's HMAC scheme: `${ts}.${method}.${path}.${body}`. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

// --- persistent TOFU pins ------------------------------------------------------------------------

test("tofu pins: set/get/delete persist to a 0600 file and survive a restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-pins-"));
  try {
    const file = join(dir, "known-peers.json");
    const store = createTofuPinStore({ file });
    assert.equal(store.set("node-a", KEY_A.toUpperCase()), KEY_A, "pins normalize to lowercase");
    assert.equal(statSync(file).mode & 0o077, 0, "pin file is owner-read only (0600)");
    const onDisk = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.pins["node-a"], KEY_A);
    assert.equal(createTofuPinStore({ file }).get("node-a"), KEY_A, "a fresh boot reloads the pins");
    assert.equal(store.delete("node-a"), true);
    assert.equal(store.delete("node-a"), false, "deleting twice reports nothing removed");
    assert.equal(createTofuPinStore({ file }).get("node-a"), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("tofu pins: corrupt files fail closed; the env var overrides every path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-pins-"));
  try {
    const file = join(dir, "known-peers.json");
    writeFileSync(file, "{ not json at all");
    assert.equal(createTofuPinStore({ file }).all().size, 0, "garbage never becomes a trusted pin");
    const saved = process.env[PINS_ENV_VAR];
    try {
      process.env[PINS_ENV_VAR] = join(dir, "env-peers.json");
      assert.equal(resolvePinsFile({}), join(dir, "env-peers.json"), "env beats the default path");
      assert.equal(resolvePinsFile({ pinsFile: file }), join(dir, "env-peers.json"), "env beats an explicit option");
    } finally {
      if (saved === undefined) delete process.env[PINS_ENV_VAR];
      else process.env[PINS_ENV_VAR] = saved;
    }
    assert.equal(resolvePinsFile({}), null, "no env + no option → inert memory-only store");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("tofu pins: registry rejects key swaps across restarts; --unpin lets a rotated key back in", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-tofu-"));
  try {
    const file = join(dir, "known-peers.json");
    const opts = { pinsFile: file, nodesFile: join(dir, "nodes.json") };
    const peerUrl = "http://10.9.8.7:4815"; // normalizeNode requires a url on every record
    createNodeRegistry(opts).upsert({ id: "peer-x", label: "friend box", url: peerUrl, publicKey: KEY_A });
    assert.equal(createTofuPinStore({ file }).get("peer-x"), KEY_A, "the first key is pinned to disk");
    const rebooted = createNodeRegistry(opts); // a restart cannot launder a key swap
    assert.throws(() => rebooted.upsert({ id: "peer-x", url: peerUrl, publicKey: KEY_B }), /TOFU pin/);
    const out = unpinPeer("peer-x", { pinsFile: file }); // operator action after fingerprint check
    assert.equal(out.unpinned, true);
    const afterUnpin = createNodeRegistry(opts);
    afterUnpin.upsert({ id: "peer-x", url: peerUrl, publicKey: KEY_B });
    assert.equal(afterUnpin.getPinnedKey("peer-x"), KEY_B, "the rotated key re-pins cleanly");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// --- Cross-OS Discord voice auto-ducking ----------------------------------------------------------

test("autoduck: pactl ducks media sink-inputs 35% and restores the originals after the delay", async () => {
  const calls = [];
  const execImpl = async (file, args) => {
    calls.push([file, ...args]);
    if (args[0] === "--format=json") {
      return JSON.stringify([
        { info: { "sink-input.id": "41", "application.name": "Firefox" }, volume: { "front-left": 32768 } }, // 50%
        { info: { "sink-input.id": "42", "application.name": "Discord" }, volume: { "front-left": 65536 } },
      ]);
    }
    return "";
  };
  const start = await startDiscordAutoDuck({ platform: "linux", execImpl });
  assert.equal(start.ok, true);
  assert.equal(start.mode, "pactl");
  assert.equal(start.ducked, 1, "only the media stream ducks — Discord voice is excluded");
  const duck = calls.find((c) => c[1] === "set-sink-input-volume");
  assert.deepEqual(duck, ["pactl", "set-sink-input-volume", "41", "33%"], "50% × (1 − 0.35) ≈ 33%");
  const again = await startDiscordAutoDuck({ platform: "linux", execImpl });
  assert.equal(again.resumed, true, "a second start() resumes instead of re-ducing");
  const stop = await stopDiscordAutoDuck({ execImpl, restoreDelayMs: 5 });
  assert.equal(stop.restored, 1);
  const sets = calls.filter((c) => c[1] === "set-sink-input-volume");
  assert.deepEqual(sets.at(-1), ["pactl", "set-sink-input-volume", "41", "50%"], "the original volume comes back");
});

test("autoduck: win32/darwin are os-native; missing binaries degrade to a clean noop", async () => {
  assert.deepEqual(await startDiscordAutoDuck({ platform: "win32" }), { ok: true, mode: "os-native", ducked: 0 });
  assert.deepEqual(await startDiscordAutoDuck({ platform: "darwin" }), { ok: true, mode: "os-native", ducked: 0 });
  const enoent = async () => { throw Object.assign(new Error("spawn pactl ENOENT"), { code: "ENOENT" }); };
  assert.deepEqual(await startDiscordAutoDuck({ platform: "linux", execImpl: enoent }), { ok: true, mode: "unsupported-noop", ducked: 0 });
  const stop = await stopDiscordAutoDuck(); // no session was ever created — never throws
  assert.equal(stop.mode, "no-op");
});

test("autoduck: a mid-duck failure rolls back and leaves nothing to restore", async () => {
  let sets = 0;
  const execImpl = async (file, args) => {
    if (args[0] === "--format=json") {
      return JSON.stringify([
        { info: { "sink-input.id": "1", "application.name": "spotify" }, volume: { "front-left": 65536 } },
        { info: { "sink-input.id": "2", "application.name": "mpv" }, volume: { "front-left": 65536 } },
      ]);
    }
    sets += 1;
    if (sets === 2) throw new Error("daemon vanished"); // the second duck fails mid-flight
    return "";
  };
  const out = await startDiscordAutoDuck({ platform: "linux", execImpl });
  assert.equal(out.ok, false, "mid-duck failure surfaces as ok:false");
  assert.match(out.error, /daemon vanished/);
  assert.ok(sets >= 3, "the first duck was undone before the error surfaced");
  const stop = await stopDiscordAutoDuck({ execImpl });
  assert.equal(stop.mode, "no-op", "the failed session was rolled back — nothing left to restore");
});

// --- deck stream allowlist + SSE sanitizer ----------------------------------------------------------

test("deck: the stream switcher only accepts https URLs on the four allowlisted hosts", () => {
  assert.ok(isAllowedStreamUrl("https://twitch.tv/tyler"));
  assert.ok(isAllowedStreamUrl("https://www.twitch.tv/tyler"), "subdomains pass");
  assert.ok(isAllowedStreamUrl("https://youtube.com/watch?v=1") && isAllowedStreamUrl("https://youtu.be/x"));
  assert.ok(isAllowedStreamUrl("https://kick.com/tyler"));
  assert.ok(!isAllowedStreamUrl("http://twitch.tv/tyler"), "plain http is never allowed");
  assert.ok(!isAllowedStreamUrl("https://evil.example/twitch.tv"), "lookalike paths fail");
  assert.ok(!isAllowedStreamUrl("https://twitch.tv.evil.com/x"), "suffix tricks fail");
  assert.ok(!isAllowedStreamUrl("javascript:alert(1)") && !isAllowedStreamUrl("not a url"));
});

test("deck: the SSE sanitizer is fail-closed — unknown events and cwd carriers never pass", () => {
  assert.equal(sanitizeDeckEvent("session", { cwd: "/home/tye/secret" }), null);
  assert.equal(sanitizeDeckEvent("shelve", { cwd: "/x" }), null);
  assert.equal(sanitizeDeckEvent("resume", { cwd: "/x" }), null);
  assert.equal(sanitizeDeckEvent("mystery", {}), null, "unknown event names are dropped");
  const nodeEv = sanitizeDeckEvent("nodes", {
    event: "register", node: { id: "n1", label: "box", url: "http://10.0.0.9:4815", publicKey: KEY_A },
  });
  assert.equal(nodeEv.node.id, "n1");
  assert.ok(!("url" in nodeEv.node) && !("publicKey" in nodeEv.node), "peer url/keys are stripped");
  assert.equal(sanitizeDeckEvent("nodes", { event: "remove", node: { id: "n1" } }), null, "remove is never broadcast");
  const frame = sanitizeDeckEvent("timelapse", { sha: "abc", stepId: "s1", summary: "ok", thumbnail: "/home/tye/.config/x.png" });
  assert.ok(!("thumbnail" in frame), "thumbnails (which may be paths) are stripped from frames");
});

test("deck: resanitizeFrame re-encodes safe frames and drops unsafe ones", () => {
  const safe = resanitizeFrame(`event: run\ndata: ${JSON.stringify({ status: "done", stepId: "s1", secret: SECRET })}\n\n`);
  assert.match(safe, /^event: run\ndata: /);
  assert.ok(!safe.includes(SECRET), "unknown fields never ride along");
  assert.equal(resanitizeFrame(`event: session\ndata: ${JSON.stringify({ cwd: "/x" })}\n\n`), null);
  assert.equal(resanitizeFrame("garbage frame"), null);
});

// --- live runner: the unsigned /deck cockpit -----------------------------------------------------------------

test("runner: /deck is served unsigned, read-only and leaks no secrets, urls, keys or paths", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-deck-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;

  // Register a node whose url + publicKey must NEVER appear in any deck payload.
  const regBody = JSON.stringify({ id: "peer-leak", label: "friend box", url: "http://10.0.0.9:4815", publicKey: KEY_A, roles: ["verifier"] });
  assert.equal((await fetch(`${base}/nodes`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes", regBody), body: regBody })).status, 200);
  assert.equal((await fetch(`${base}/health`)).status, 401, "signed routes still reject unsigned callers");

  const page = await fetch(`${base}/deck`); // no signing headers — a browser EventSource/fetch cannot carry them
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const csp = page.headers.get("content-security-policy") || "";
  assert.ok(csp.includes(`frame-src ${STREAMSYNC_URL.replace(/\/$/, "")}`), "CSP pins the drawer iframe to the StreamSync origin");
  const html = await page.text();
  assert.ok(html.includes(STREAMSYNC_URL), "the StreamSync drawer origin is hardcoded in the page");

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get("content-type"), /application\/manifest\+json/);
  assert.equal((await fetch(`${base}/deck`, { method: "POST" })).status, 405, "deck assets are read-only");

  const stateRes = await fetch(`${base}/deck/state`);
  assert.equal(stateRes.status, 200);
  const raw = await stateRes.text();
  const state = JSON.parse(raw);
  assert.equal(state.version, RUNNER_VERSION);
  assert.ok(!raw.includes(SECRET), "the runner secret never appears in deck payloads");
  assert.ok(!raw.includes("10.0.0.9"), "peer URLs stay server-side");
  assert.ok(!raw.includes(KEY_A), "peer public keys stay server-side");
  assert.ok(!raw.includes(dir), "no local filesystem paths leak");
  const node = state.nodes.find((n) => n.id === "peer-leak");
  assert.ok(node && !("url" in node) && !("publicKey" in node), "the node projection is whitelisted");

  const stream = await fetch(`${base}/deck/events`); // unsigned SSE, same loopback story
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type"), /text\/event-stream/);
  const reader = stream.body.getReader();
  const first = await reader.read();
  const chunk = new TextDecoder().decode(first.value);
  assert.ok(chunk.startsWith("event: hello") && chunk.includes(`"version":"${RUNNER_VERSION}"`), "the hello frame carries the runner version");
  await reader.cancel();
});