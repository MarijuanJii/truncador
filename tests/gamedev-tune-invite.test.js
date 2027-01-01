/**
 * Truncador — v0.4.0-dev Pass 1 tests (tests/gamedev-tune-invite.test.js)
 * Covers the four new modules: scripts/tune.mjs (nvidia-smi parsing, VRAM tier
 * recommendation, llama-server command builder), scripts/invite.mjs (token
 * mint/parse round-trip, malformed/expired rejection, full ZK join against an
 * injectable fetch + HMAC signature check), runner/gamedev-gate.mjs (engine
 * detection, modularity / orphan-meta / res-refs / hot-loop-gc rules, clean
 * tree passes) and runner/project-init.mjs (bootstrap never overwrites, git
 * steps via injectable execImpl, POST /project/init + /gamedev/check routes).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { parseNvidiaSmi, recommendTier, buildServerCommand, ramProfile, TIERS } from "../scripts/tune.mjs";
import { createInvite, parseInvite, buildJoinCommand, joinHost, DEFAULT_SIDECAR_ROLES } from "../scripts/invite.mjs";
import { signRequest } from "../runner/truncador-runner.mjs";
import { createZkPeerAuth } from "../runner/zk-peer-auth.mjs";
import { countLoc, detectEngine, checkHotLoopGc, checkProject, MAX_SCRIPT_LOC } from "../runner/gamedev-gate.mjs";
import { initProject, createProjectRoutes, GITIGNORES, DEFAULT_BRANCH } from "../runner/project-init.mjs";

const SECRET = "unit-test-runner-secret";
const mkDir = () => mkdtempSync(join(tmpdir(), "truncador-v040-"));

// --- scripts/tune.mjs ---------------------------------------------------------------------------

test("parseNvidiaSmi parses CSV rows and drops malformed ones", () => {
  const gpus = parseNvidiaSmi("NVIDIA GeForce RTX 4070 Ti, 54, 11264, 12288\nJunk line\n");
  assert.equal(gpus.length, 1);
  assert.deepEqual(gpus[0], { name: "NVIDIA GeForce RTX 4070 Ti", tempC: 54, freeMiB: 11264, totalMiB: 12288 });
});

test("recommendTier picks the richest tier that fits the summed VRAM", () => {
  assert.equal(recommendTier(parseNvidiaSmi("RTX 4070 Ti, 50, 100, 12288")).tier, "12gb");
  const two = parseNvidiaSmi("RTX 3060, 50, 100, 12288\nRTX 3060, 50, 100, 12288\n");
  assert.equal(recommendTier(two).tier, "16gb-24gb-plus"); // 24 GB total → top tier
  assert.equal(recommendTier(parseNvidiaSmi("GTX 1060, 60, 3000, 6144")).tier, "6gb-8gb");
  assert.equal(recommendTier([]).tier, "cpu-only");
  assert.equal(TIERS.at(-1).minVramMiB, 0); // cpu fallback always matches
});

test("v0.7.0 universal tiers are brand-free and RAM auto-sizing kicks in under 48 GiB", () => {
  for (const t of TIERS) assert.doesNotMatch(t.label, /RTX|Pascal|GeForce/i); // no GPU-brand labels
  const byTier = Object.fromEntries(TIERS.map((t) => [t.tier, t]));
  assert.equal(byTier["6gb-8gb"].ctx, 2_048);
  assert.equal(byTier["12gb"].ctx, 4_096);
  assert.equal(byTier["16gb-24gb-plus"].ctx, 8_192);
  const low = ramProfile(32 * 1024 ** 3); // 32 GiB → quantized KV cache
  assert.equal(low.ramGiB, 32);
  assert.equal(low.cacheTypeK, "q8_0");
  assert.match(buildServerCommand(byTier["12gb"], { port: 4812, ram: low }), /--cache-type-k q8_0/);
  const high = ramProfile(64 * 1024 ** 3); // ≥48 GiB → full precision
  assert.equal(high.cacheTypeK, null);
  assert.doesNotMatch(buildServerCommand(byTier["12gb"], { port: 4812, ram: high }), /cache-type-k/);
});

test("buildServerCommand emits a single-slot llama-server line with ctx override", () => {
  const tier = recommendTier(parseNvidiaSmi("RTX 4070 Ti, 50, 100, 12288"));
  const cmd = buildServerCommand(tier, { port: 4812 });
  assert.match(cmd, /llama-server -m Qwen2\.5-Coder-14B\.gguf/); // quantization suffix stripped
  assert.match(cmd, /-c 4096 --host 127\.0\.0\.1 --port 4812/);
  assert.match(cmd, /total_slots=1/);
  const overridden = buildServerCommand(tier, { ctxOverride: 8192 });
  assert.match(overridden, /-c 8192/);
});

// --- scripts/invite.mjs --------------------------------------------------------------------------

test("createInvite → parseInvite round-trips every field", () => {
  const token = createInvite({ host: "https://host.tailnet:4815/", roles: ["verifier", "observer"], name: "friend box", secret: SECRET });
  const p = parseInvite(token);
  assert.equal(p.host, "https://host.tailnet:4815"); // trailing slash trimmed
  assert.match(p.id, /^friend-[0-9a-f]{6}$/);
  assert.deepEqual(p.roles, ["verifier", "observer"]);
  assert.equal(p.name, "friend box");
  assert.equal(p.secret, SECRET);
  assert.ok(p.pk && p.sk && p.exp > Date.now());
  const roles = new Set(); // default roles are a non-empty sidecar list
  for (const r of DEFAULT_SIDECAR_ROLES) roles.add(r);
  assert.ok(roles.size >= 1);
});

test("parseInvite refuses malformed, wrong-version and expired tokens", () => {
  assert.equal(parseInvite("not-a-token"), null);
  assert.equal(parseInvite(""), null);
  const good = parseInvite(createInvite({ secret: SECRET }));
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  assert.equal(parseInvite(b64({ ...good, v: 99 })), null); // wrong version
  assert.equal(parseInvite(b64({ ...good, exp: Date.now() - 1_000 })), null); // expired
  assert.equal(parseInvite(b64({ ...good, roles: [] })), null); // empty roles
  assert.equal(parseInvite(b64({ ...good, pk: "" })), null); // missing key material
});

test("buildJoinCommand is the exact one-line join the friend pastes", () => {
  const line = buildJoinCommand("TOK3N", "http://friend-box:4815");
  assert.equal(line, "node scripts/invite.mjs --join=TOK3N --self-url=http://friend-box:4815");
});

test("joinHost runs the full ZK handshake + register against an injectable fetch", async () => {
  const payload = parseInvite(createInvite({ host: "http://host.test:4815", roles: ["verifier"], secret: SECRET }));
  const zk = createZkPeerAuth();
  const calls = [];
  let registerBody = null;
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    const body = JSON.parse(opts.body);
    calls.push(u.pathname);
    // every request must carry a valid HMAC signature over ts.method.path.body
    const sig = signRequest(SECRET, opts.headers["x-truncador-timestamp"], "POST", u.pathname, opts.body);
    assert.equal(opts.headers["x-truncador-sig"], sig);
    let out;
    if (u.pathname === "/nodes/zk-challenge") out = zk.handle(u.pathname, body);
    else if (u.pathname === "/nodes/zk-verify") out = zk.handle(u.pathname, body);
    else if (u.pathname === "/nodes") { registerBody = body; out = { status: 200, body: { ok: true, id: body.id } }; }
    else out = { status: 404, body: { error: "NOT_FOUND" } };
    return { ok: out.status < 400, status: out.status, text: async () => JSON.stringify(out.body) };
  };
  const out = await joinHost(payload, { selfUrl: "http://friend-box:4815", fetchImpl });
  assert.equal(out.ok, true);
  assert.deepEqual(calls, ["/nodes/zk-challenge", "/nodes/zk-verify", "/nodes"]);
  assert.ok(zk.verifyToken(out.token)); // session token is live in the host store
  assert.equal(registerBody.action, "register");
  assert.equal(registerBody.tier, "sidecar");
  assert.deepEqual(registerBody.roles, ["verifier"]);
  assert.equal(registerBody.url, "http://friend-box:4815");
});

// --- runner/gamedev-gate.mjs ---------------------------------------------------------------------

test("countLoc ignores a single trailing newline", () => {
  assert.equal(countLoc("a\nb\nc\n"), 3);
  assert.equal(countLoc(""), 0);
});

test("detectEngine recognises godot / bevy / web roots", () => {
  const godotDir = mkDir();
  writeFileSync(join(godotDir, "project.godot"), "[application]\n");
  assert.equal(detectEngine(godotDir), "godot");
  const bevyDir = mkDir();
  writeFileSync(join(bevyDir, "Cargo.toml"), '[dependencies]\nbevy = "0.14"\n');
  assert.equal(detectEngine(bevyDir), "bevy");
  const webDir = mkDir();
  writeFileSync(join(webDir, "package.json"), "{}\n");
  assert.equal(detectEngine(webDir), "web"); // package.json is the last-resort guess
});

test("checkHotLoopGc flags per-frame allocations only inside hot-loop bodies", () => {
  const gd = [
    "func _ready():",
    "\tvar boot = Node.new() # setup alloc is fine",
    "",
    "func _process(_delta):",
    "\tvar bullet = load(\"res://bullet.tscn\")",
    "\t# new Sprite2D in a comment is skipped",
    "\tpass",
    "",
    "func elsewhere():",
    "\tvar ok = GameObject.Find(\"x\") # outside the loop — not flagged",
  ].join("\n");
  const hits = checkHotLoopGc("player.gd", gd);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 5);
  assert.equal(hits[0].rule, "hot-loop-gc");
  const cs = "void Update() {\n  var go = new GameObject();\n}\n";
  assert.equal(checkHotLoopGc("spawner.cs", cs).length, 1); // brace-counted C# body
  assert.deepEqual(checkHotLoopGc("notes.txt", "func _process(): new X()"), []); // non-source ext skipped
});

test("checkProject reports modularity / orphan-meta / res-refs and passes a clean tree", () => {
  const dir = mkDir();
  writeFileSync(join(dir, "project.godot"), "[application]\n");
  writeFileSync(join(dir, "big.gd"), Array.from({ length: MAX_SCRIPT_LOC + 1 }, (_, i) => `var v${i} = ${i}`).join("\n") + "\n");
  writeFileSync(join(dir, "ghost.png.meta"), "[remap]\n"); // companion ghost.png was deleted
  writeFileSync(join(dir, "scene.tscn"), '[ext_resource type="Texture2D" path="res://ghost.png" id="1"]\n');
  const report = checkProject(dir);
  assert.equal(report.engine, "godot");
  assert.equal(report.ok, false);
  const rules = new Set(report.findings.map((f) => f.rule));
  assert.deepEqual([...rules].sort(), ["modularity", "orphan-meta", "res-refs"]);
  assert.equal(report.byRule.modularity, 1);
  const clean = mkDir();
  writeFileSync(join(clean, "project.godot"), "[application]\n");
  writeFileSync(join(clean, "player.gd"), "extends Node2D\n\nfunc _ready():\n\tqueue_redraw()\n");
  const okReport = checkProject(clean);
  assert.equal(okReport.ok, true);
  assert.deepEqual(okReport.findings, []);
});

// --- runner/project-init.mjs ----------------------------------------------------------------------

test("initProject bootstraps git + engine files without overwriting anything", () => {
  const dir = mkDir();
  writeFileSync(join(dir, "project.godot"), "[application]\n"); // auto-detect → godot
  writeFileSync(join(dir, ".gitignore"), "# mine\n");
  const gitCalls = [];
  const execImpl = (cmd, args) => { gitCalls.push(args.join(" ")); return ""; };
  const rec = initProject({ dir, engine: "auto", execImpl });
  assert.equal(rec.engine, "godot");
  assert.deepEqual(rec.created, ["GDD.md"]); // only GDD.md was new — .gitignore pre-existed
  assert.deepEqual(rec.skipped, [".gitignore"]);
  assert.ok(existsSync(join(dir, "GDD.md")));
  assert.match(readFileSync(join(dir, "GDD.md"), "utf8"), /Game Design Document — godot/);
  assert.equal(readFileSync(join(dir, ".gitignore"), "utf8"), "# mine\n"); // never overwritten
  assert.deepEqual(gitCalls, [
    "-c core.hooksPath=/dev/null init", // pass 2B: repo hooks must never run
    "-c core.hooksPath=/dev/null checkout -q -b truncador-ai",
  ]);
  assert.equal(rec.git.initialized, true);
  assert.equal(rec.git.branch, DEFAULT_BRANCH);
});

test("initProject skips git init inside an existing repo and degrades on exec failure", () => {
  const dir = mkDir();
  writeFileSync(join(dir, ".git"), "gitdir: elsewhere\n"); // pretend it's already a repo/worktree
  let calls = 0;
  const rec = initProject({ dir, engine: "web", execImpl: () => { calls++; return ""; } });
  assert.equal(calls, 1); // only the branch checkout — no second git init
  writeFileSync(join(dir, ".git"), "");
  const broken = initProject({ dir: mkDir(), engine: "bevy", execImpl: () => { throw new Error("git missing"); } });
  assert.equal(broken.ok, true); // files still bootstrapped — degrade, don't fail
  assert.match(broken.git.error, /git missing/);
  assert.ok(existsSync(join(broken.dir, "GDD.md")));
  assert.ok(GITIGNORES.bevy.includes("/target/"));
});

test("createProjectRoutes serves /project/init and /gamedev/check with input guards", async () => {
  const auditEntries = [];
  const audit = { append: async (e) => { auditEntries.push(e); } };
  const routes = createProjectRoutes({ audit, execImpl: () => "" });
  const dir = mkDir();
  const initRes = await routes("/project/init", JSON.stringify({ dir, engine: "web" }));
  assert.equal(initRes.status, 200);
  assert.equal(initRes.body.ok, true);
  assert.equal(initRes.body.engine, "web");
  const checkDir = mkDir();
  writeFileSync(join(checkDir, "project.godot"), "[application]\n");
  const checkRes = await routes("/gamedev/check", JSON.stringify({ dir: checkDir }));
  assert.equal(checkRes.status, 200);
  assert.equal(checkRes.body.ok, true);
  assert.deepEqual((await routes("/project/init", "{}")).body, { error: "DIR_REQUIRED" });
  assert.deepEqual((await routes("/project/init", "{oops")).body, { error: "BAD_JSON" });
  assert.deepEqual((await routes("/nope", JSON.stringify({ dir }))).body, { error: "NOT_FOUND" });
  assert.equal(auditEntries.length, 2); // init + check were both audited
  assert.equal(auditEntries[0].type, "project-init");
});