# Truncador — Security Model (v0.6.0)

Truncador is a local-first, zero-dependency browser extension for AI context
compression, plus an optional local runner daemon and multi-node cluster. This
document is the audit-ready summary of its security posture.

## 12-Layer Defense-in-Depth Security Map (v0.6.0)

Four trust zones, twelve layers — a breach of any single layer still leaves
the ones behind it standing:

| Zone | Layers |
|---|---|
| 🟢 **Zone 1 — Browser** (extension pages & content scripts) | **L1** Exact-site host allowlist + click-to-grant optional origins · **L2** Zero dynamic HTML sinks + `'self'` CSP, no inline/eval · **L3** Tiered redactor scrubs secrets *before* storage, clipboard or export |
| 🔵 **Zone 2 — Loopback daemon** (`127.0.0.1:4815`) | **L4** Loopback bind + Host-header gate (`403 HOST_REJECTED`) · **L5** HMAC-SHA256 request signatures, ≤60s replay window, `timingSafeEqual` · **L6** Hash-chained append-only audit log (tamper-*evident*) |
| 🟣 **Zone 3 — Fleet mesh** (LAN / Tailscale peers) | **L7** Ed25519 TOFU key pinning, persistent 0600 `known-peers.json` · **L8** 256 KB probe-body cap + ANSI stripping on peer metadata · **L9** Rootless Saboteur sandbox: `--network=none`, read-only repo, 512 MB / 1 CPU / 30s |
| 🟠 **Zone 4 — Execution gates** (v0.5.0 → v0.6.0) | **L10** 2-of-2 Quorum Gate: destructive paths (`.truncador/`, secrets, auth) never auto-approved · **L11** Signed Skill Cartridges: Ed25519-verified, `fence.js` neutralizes untrusted directives, executable keys hard-rejected · **L12** Pairing-only node discovery: signed invites + TOFU pins; no public registry, relay or internet-exposed endpoint |

Cross-cutting invariants: zero runtime npm dependencies (Node built-ins
only), deterministic hashed releases (`SHA256SUMS.txt`), and `shell: false`
on every spawn — enforced by `npm run audit` gates 1–10 on every release.

## Threat model — extension

| Threat | Mitigation |
| --- | --- |
| Extension reads arbitrary sites | Strict AI-site allowlist in `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) plus `activeTab`. Anything else requires an explicit per-origin grant via `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) and the "Enable on Current Site" click-to-grant flow. |
| Secrets leak into storage / clipboard / exports | `redactor.js` scrubs API keys, Bearer/JWT tokens, SSH & PGP private key blocks, generic secret assignments, and home-directory usernames (`/home/<user>` → `/home/Guest`) **before** anything is persisted in `chrome.storage.local`, copied to the clipboard, or exported. Every redaction returns `{ redactedText, redactionCount, matchedRules }` so the *Preview Raw Payload* inspector shows exact stats. |
| DOM XSS via injected HTML | Zero-`innerHTML` policy: all dynamic UI (popup and content script) is built exclusively with `document.createElement` + `textContent`. This also keeps Trusted Types CSP pages (e.g. Gemini) from blocking injection. No `outerHTML`, no `insertAdjacentHTML` anywhere in `extension/`. |
| Prompt/checkpoint corruption by nested code fences | `protocol.js#wrapSafeMarkdownFence` computes the longest backtick run in the payload and wraps it in a fence one tick longer (`maxRun + 1`, minimum 3), so nested ```` blocks never break checkpoint copy bubbles. |
| Supply-chain / tampered release | Builds are dependency-free scripts; releases are packaged deterministically and every artifact is hashed into `dist-releases/SHA256SUMS.txt` (SHA-256) for verification. |
| Data exfiltration | The extension makes no network calls of its own. All state lives in `chrome.storage.local` / `sessionStorage`; backups are user-initiated file downloads only. |

## Threat model — runner & node cluster (v0.3.0 → v0.4.0 Pass 2C)

The optional local runner (`runner/truncador-runner.mjs`, default
`127.0.0.1:4815`) exposes the audit log, node registry and session routes. It
is hardened as if every request were hostile:

| Threat | Mitigation |
| --- | --- |
| LAN / drive-by access to the daemon | Loopback bind by default plus a Host-header allowlist gate — anything else gets `403 HOST_REJECTED` (audited). Slowloris-style stalled requests die on an idle timeout cap. |
| Unsigned or replayed requests | Every non-GET route requires `X-Truncador-Sig`: HMAC-SHA256 over timestamp + method + path + body, keyed by a persistent 0600 secret (`~/.config/truncador/runner.secret`, refreshed only via `--rotate-secret`) distributed out-of-band (invite handshake). Timestamps outside a ≤60 s window are rejected; comparison is `timingSafeEqual`. Failures return `401 BAD_SIGNATURE` and are audited. |
| Forged / oversized peer probe responses | `node-registry.mjs` streams probe bodies through `readCappedJson` with a hard 256 KB cap (`MAX_PROBE_BODY_BYTES`) — an unbounded or hostile JSON body aborts the probe (the node degrades gracefully, staying online) instead of exhausting memory. |
| Terminal escape injection via node metadata | Peer-supplied `id`, `url`, `label` and `gpu` strings pass through `stripAnsi()` (CSI/OSC/lone-ESC removal, fixed-point) before normalization, so ANSI payloads can never re-emerge in `/nodes` output or terminal logs. |
| Node identity swap (MITM re-registration) | Ed25519 **TOFU key pinning**: the first `publicKey` seen for an id (88 hex chars = SPKI DER) is pinned; a later upsert with a different key throws and surfaces as `400` on `POST /nodes`. Since v0.5.0 pins persist to `~/.config/truncador/known-peers.json` (mode 0600, path overridable via `TRUNCADOR_KNOWN_PEERS_PATH`) so a restart cannot launder a key swap; removal is an operator action only (`invite.mjs --unpin <nodeId>` after out-of-band fingerprint verification) — there is deliberately **no HTTP unpin route**. |
| Audit-log tampering (edit / delete / duplicate / reorder) | Every audit line is HMAC hash-chained: `{ chain: { prev, mac } }` where `mac = HMAC-SHA256(auditKey, prev + "." + body)` (`runner/audit-chain.mjs`). Verification follows one rotation generation and reports the first broken line. See limitations below — this is tamper *evidence*, not prevention. |
| Key-file confusion | The chain key is a dedicated stable secret (default `runner/audit/audit.key`, mode 0600, gitignored; `TRUNCADOR_AUDIT_KEY` env wins) — deliberately **not** the runner secret, which can be rotated (`--rotate-secret`) and therefore cannot anchor a chain. A corrupt existing key file fails closed instead of silently starting a new chain. |

### Audit chain semantics (be precise about what it proves)

- **Strict**: internal `prev`/`mac` linkage. Editing, deleting, duplicating,
  reordering or inserting any line breaks the chain and verification reports
  the exact file + line + reason. The chain advances only after a durable
  write, so a failed append never leaves a gap.
- **Soft genesis**: rotation overwrites `<name>.1.jsonl`, so after two
  rotations the surviving head legitimately continues a lost history. That is
  indistinguishable from a deleted archive and reports `fromGenesis:false`
  (CLI WARN) rather than failing. Archive `runner/audit/` to restore full
  genesis coverage.
- **Upgrade note**: a legacy unchained `audit.jsonl` (pre-v0.4.0) fails
  verification once chaining is on — delete or rotate it once on upgrade.

## v0.5.0 addendum — cockpit, persistent pins, auto-duck & execution gates

- **Web Cockpit auth story (deliberate)**: `GET /deck`, its static assets,
  `GET /manifest.webmanifest` and the deck SSE/state feed are **not** HMAC-signed
  — a browser `EventSource` cannot carry custom headers. They stay protected by
  the loopback bind + Host-header gate (`403 HOST_REJECTED`) and expose only
  read-only snapshots (leases, timelapse, antibodies, nodes, topology,
  briefing) that contain no `runner.secret`, no local filesystem paths and no
  raw peer keys. Every mutating route keeps its HMAC signature; there is no
  unauthenticated write.
- **StreamSync drawer isolation**: the cockpit iframe is sandboxed
  (`allow-scripts allow-same-origin allow-popups`), sends
  `Referrer-Policy: no-referrer`, and only ever loads the exact
  `https://streamsync-web.streamsync-app.workers.dev` origin; multi-stream URLs
  are validated against an HTTPS host allowlist (twitch.tv, youtube.com,
  youtu.be, kick.com) before they can be rendered as links.
- **Persistent TOFU pins**: `known-peers.json` is written atomically with mode
  0600 next to the runner config; a corrupt file fails closed to empty pins and
  is audited rather than trusted.
- **Discord auto-ducking** (`runner/audio-bridge.mjs`) is opt-in and spawns
  `pactl` / `wpctl` with argument arrays and `shell: false` only — no shell
  interpreter, no string commands; Windows/macOS return a clean native status
  instead of shelling out to anything.
- **Quorum & shift ledgers**: the Quorum Gate rejects destructive path patterns
  from auto-approval outright; Shift Mode session ledgers are written 0600 and
  capped at 2,400 tokens so role-swap history stays local and bounded.
- **Cartridge sanitization** (`runner/cartridge-loader.mjs` + `fence.js`):
  packs must verify an Ed25519 signature before load; directive-bearing strings
  from untrusted packs are neutralized, and executable keys (commands, scripts)
  are hard-rejected — a cartridge can carry prompts, never code.
- **No public federation directory.** Node discovery happens only between peers
  you explicitly pair (`npm run invite`, TOFU pins in `known-peers.json`) —
  there is no public registry, no relay and no internet-exposed endpoint.

## v0.4.5 addendum — voice, leases & immune memory

- **Voice Co-Director redaction**: `[!SAY:]` / `[!ASK_VOICE:]` utterances pass
  through the redactor before synthesis; raw secrets can never reach a speaker
  or the signed `/audio/speak` seam (HMAC-gated like every non-GET route).
- **File-ownership leases** (`runner/lease-manager.mjs`) turn concurrent edits
  into an explicit `409 LEASE_CONFLICT` instead of silent clobbering; TTL-bounded
  (default 15m, max 60m) so a dead teammate never locks a scope forever.
- **Antibody quarantine is fail-closed**: a step that trips ≥4 failure signatures
  is quarantined before it can burn more tokens or re-expose redacted content.

## Manifest & packaging gates (`scripts/audit.mjs`, run via `npm run audit`)

Ten automated gates enforce the hard constraints; the security-relevant ones:

- **Gate 2** — zero dynamic HTML sinks (`innerHTML` / `outerHTML` /
  `insertAdjacentHTML` / `eval` / `new Function`) in extension/, runner/ and
  scripts/.
- **Gate 8** — no shell escape hatches: zero `shell: true` spawn options and
  zero direct child-process exec sinks anywhere in runner/ or scripts/.
- **Gate 9** — manifest CSP exists under `content_security_policy.extension_pages`
  with `'self'` defaults, no `'unsafe-inline'` / `'unsafe-eval'` /
  `'unsafe-hashes'`, and a `connect-src` that keeps the loopback runner
  reachable (`127.0.0.1` + `localhost`).
- **Gate 10** — required `host_permissions` must be exact sites; host-part
  wildcards (`<all_urls>`, scheme://host-star) are allowed only under
  `optional_host_permissions`.

## Invariants (enforced by review + tests)

1. **No dynamic HTML sinks.** Grep for `innerHTML`, `outerHTML`,
   `insertAdjacentHTML` inside `extension/` must return nothing.
2. **Redact before persist/display.** Every storage write, clipboard write,
   backup export, and payload preview passes through `TruncadorRedactor`.
3. **Raw secrets are never logged.** No `console.log` of user payloads; only
   counts and rule names may be logged.
4. **Deterministic packaging.** `scripts/build-chromium.mjs` /
   `scripts/build-firefox.mjs` produce identical file sets and write
   `SHA256SUMS.txt`.
5. **Zero runtime npm dependencies.** Node.js built-ins only
   (`crypto`, `fs`, `path`, `http`) across the whole repo.

## Data flow

```
  popup.html/popup.js ──messages──▶ background.js (service worker / event page)
        │                              │
        │ redactor.js (save/export)    │ commands: Alt+Shift+C / Alt+Shift+S
        ▼                              ▼ tabs.sendMessage (+ scripting fallback)
 chrome.storage.local ◀──────── content.js (AI hosts only)
                                    │      │
                          selectors.js   protocol.js / i18n.js
                          (DOM finders)  (tags, fences, labels)
```

- `popup` ↔ `background`: settings, snooze alarms, checkpoint requests.
- `background` ↔ `content`: capture/checkpoint/insert-prompt messages; content
  script only ever runs on allowlisted origins.
- `protocol.js` defines the canonical wire tags (`[!FOCUS:]`, `[!CHECKPOINT]`,
  …) that are **always English** regardless of UI language; `i18n.js` localizes
  only human-facing labels.

## v0.6.0 addendum — Architect memory & cartridge export

- **Signed contrastive cartridge export** (`POST /architect/cartridge/export`):
  only lessons with `weight >= 0.65` are eligible, and every exported pattern is
  run through the tiered redactor *before* signing — secrets can never ride a
  pack. The Ed25519 private key comes from `TRUNCADOR_CARTRIDGE_PRIVKEY` (PEM or
  base64 seed); if unset the route mints an ephemeral keypair and returns only
  the public half. Export is fail-closed: an archive with no verified lessons
  answers `424 NO_VERIFIED_LESSONS` rather than shipping a near-empty pack.
- **Architect archive privacy**: the JSONL archive lives at
  `~/.config/truncador/architect-archive.jsonl` with mode `0600` and never
  leaves the machine except through the verified export above; `[!POTENTIAL_PATTERN]`
  captures store redacted anti/fix pattern pairs, not raw transcripts.
- **Crash-resume step journal** is likewise local-only (loopback daemon), so a
  mid-session crash replays without any state crossing the network.

## Private-only security model (v0.6.2)

Three design rules keep a Truncador rig off the public internet entirely:

1. **Instant Kill-Switch.** The runner is a foreground process, never a daemon.
   `Ctrl+C` closes `127.0.0.1:4815`, terminates every remote and peer connection
   in one step, and leaves zero background listeners behind — there is nothing
   to orphan and nothing left exposed after the session ends.
2. **Private-Only Access.** The Web Cockpit (`/deck`) binds to loopback by
   default and is strictly local. The only sanctioned remote path is a private
   tailnet: `TRUNCADOR_HOST=$(tailscale ip -4) npm start` exposes
   `http://<tailscale-ip>:4815/deck` — never `0.0.0.0`. The Host-header gate
   rejects requests that aren't addressed to your own bind address, and there is
   no public federation directory, no Cloudflare relay and no internet-exposed
   cockpit anywhere in the stack.
3. **Trusted-Friends-Only Compute Pooling.** GPUs may be pooled only with peers
   you explicitly pair (`npm run invite`, Ed25519 zero-knowledge handshake,
   TOFU-pinned keys), over a private Tailscale/WireGuard tailnet — no port
   forwarding required. Grant friends **stateless inference roles** only:
   `verifier`, `distiller` and `scribe` receive prompts and return results with
   zero disk and zero shell access to your machine; code-execution workhorses
   (the roles that run commands or touch the filesystem) stay strictly private.

## Known limitations (honest list)

1. **Tail truncation is undetectable without an external anchor.** An attacker
   with write access can drop the last lines and re-stamp nothing — the chain
   still verifies up to the new tail. `npm run audit:logs` prints the head mac;
   record it off-box (or ship `audit.jsonl` read-only / off-machine) to detect
   truncation.
2. **The chain key lives on the same host as the log.** A root-level attacker
   can read both and re-sign a forged history. The chain raises the bar for
   casual tampering and gives forensic evidence; it is not a remote-attestation
   system.
3. **TOFU pins share the host's trust domain.** Pins persist across restarts
   (v0.5.0), but the pin file lives on the same machine: a root-level attacker
   with write access can rewrite `known-peers.json` to bless a swapped key.
   Pair with out-of-band fingerprint checks for high-assurance fleets.
4. **Legacy logs fail once.** Upgrading from pre-v0.4.0: delete or rotate the
   existing unchained `audit.jsonl` before trusting verification results.

## Reporting a Vulnerability

Please do **not** open a public issue for security problems. Report via either
channel:

- ✉️ Email **marijuanjii@gmail.com** (preferred — PGP on request), or
- 🐙 GitHub **Private Vulnerability Reporting** on the repository's Security
  tab.

Include reproduction steps, affected version (popup footer or
`package.json`) and impact assessment. Expect acknowledgment
within 72 hours; fixes land behind the audit gates and ship in the next patch
release with credit unless you prefer anonymity.
