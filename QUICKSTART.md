# Truncador QUICKSTART

Get the full local AI rig running on Linux, macOS or Windows in ~10 minutes.
Zero npm dependencies — Node.js ≥ 20 and a browser are all you need.

---

## 0. Prerequisites (any OS)

| What | Why | Check |
|---|---|---|
| **Node.js ≥ 20** | Runner, tests, builds — everything is plain `node:` built-ins | `node --version` |
| **git** | Worktree isolation + micro-checkpoints (`runner/git-isolation.mjs`) | `git --version` |
| **A Chromium browser** (Brave/Chrome/Edge) *or* Firefox | Loads the extension popup | — |
| *(optional)* **[llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server`** | Local model inference on 8080 **or** 8081 — the runner probes both | `llama-server --version` |
| *(optional)* **NVIDIA GPU + `nvidia-smi`** | Auto tier detection & thermal guards | `nvidia-smi` |

> No GPU? No problem — Truncador degrades gracefully: the runner, deck and
> extension all work CPU-only; only local inference needs llama-server.

---

## 1. Get the code

```sh
git clone <your-fork-or-repo-url> truncador
cd truncador
```

No `npm install` step exists — the repo ships with zero runtime dependencies.

---

## 2. One-shot setup (recommended)

```sh
npm run setup        # v0.6.3: installs the native-messaging host for 1-click Start/Stop
npm run setup -- --check --json   # tuner + doctor diagnostics (machine-readable, read-only)
```

`npm run setup` writes an executable wrapper plus a `com.truncador.runner`
manifest into every detected browser's NativeMessagingHosts dir, so the
extension popup's **▶ Start Runner / ⏹ Stop Runner** buttons control the local
daemon with one click. Options:

- `--extension-id <id>` — pin `allowed_origins` to your unpacked extension id
  (find it on `chrome://extensions`; without it the manifest stays a wildcard).
- `--autostart` (or `npm run install-service`) — also enable the background
  user service: a systemd unit on Linux, a LaunchAgent on macOS.
- `npm run uninstall-service` — remove every artifact this script installed.

The diagnostics wizard (`--check` / `--json`):

1. **Tunes your hardware** — detects GPU tier, prints the exact
   `llama-server -m … --ctx-size …` command for your card (`--bench` measures it).
2. **Runs the doctor** — checks runner (127.0.0.1:4815), llama-server (8081),
   GPU temps, sandbox readiness and provider timeouts in ~1.5 s.
3. Optionally mints a teammate **invite token** (`npm run invite`).

---

## 3. Start the runner

```sh
npm start            # same as: node runner/truncador-runner.mjs
```

- Listens on **http://127.0.0.1:4815** and prints `TRUNCADOR_SECRET` — keep it local.
- The Web Cockpit deck is at **http://127.0.0.1:4815/deck**.
- **Ctrl+C is the kill switch**: it closes `127.0.0.1:4815`, drops every remote
  and peer connection, and leaves zero background daemons behind.
- Optional push notifications: set `TRUNCADOR_NTFY_URL=https://ntfy.sh/your-topic`
  before starting to receive redacted milestone/permission pings on your phone.

### Private-only access (Tailscale, never the public internet)

`/deck` is strictly local by default. To reach it from your phone or a friend's
machine, bind to a **private Tailscale IP** — never `0.0.0.0`:

```sh
TRUNCADOR_HOST=$(tailscale ip -4) npm start   # → http://<tailscale-ip>:4815/deck
```

The Host-header gate still rejects anything that isn't your tailnet address, and
Ctrl+C instantly revokes all remote access. See §8 for the full security model.

### Platform notes

**Linux**
```sh
npm start                                   # foreground
nohup npm start >runner.log 2>&1 &          # or background it
```

**macOS**
```sh
npm start
# If port 4815 is busy: TRUNCADOR_PORT=4900 npm start
```

**Windows (PowerShell)**
```powershell
npm start
$env:TRUNCADOR_NTFY_URL = "https://ntfy.sh/your-topic"   # optional
```
> On Windows use a terminal with UTF-8 (`chcp 65001`) if emoji render oddly.

---

## 4. Start llama-server (optional — local inference)

```sh
npm run tune            # prints the exact command for YOUR gpu tier
llama-server -m <model>.gguf --ctx-size <n> --port 8081
```

`TRUNCADOR_LLAMA_URL` overrides the default `http://127.0.0.1:8081`. The local
node health probe tries `http://127.0.0.1:8080/health` first and falls back to
the configured URL, so either llama-server setup lights up `local · online`.

---

## 5. Load the browser extension

Build first (from repo root):

```sh
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/*.zip
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi
```

Then:

| Browser | Steps |
|---|---|
| **Brave / Chrome / Edge** | `brave://extensions` (or `chrome://extensions`) → enable **Developer mode** → **Load unpacked** → select `dist-chromium/` |
| **Firefox** | `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick `dist-firefox/manifest.json` |

The popup shows live **Bridge 🌉** and **Runner 🛰️** status pills in the header,
a 🔔 Notification Bay badge for milestones/permissions/escalations, and a
**Deck** tab that opens the Web Cockpit. If the runner is offline when you click
*Open /deck Web Cockpit*, the popup tells you to run `npm start`.

---

## 6. Verify everything

```sh
node scripts/doctor.mjs      # ✅/⚠️/❌ checklist of the whole stack
node --test tests/           # full test suite
node scripts/audit.mjs       # repo invariants (LOC ceiling, locales, security)
curl -s http://127.0.0.1:4815/health   # 401 is EXPECTED — it proves the runner is up
```

---

## 7. Day-to-day commands

| Command | What it does |
|---|---|
| `npm start` | Run the orchestration daemon (prints `TRUNCADOR_SECRET`) |
| `npm run setup` | Install the native-messaging host (1-click Start/Stop); `--check --json` for tuner+doctor diagnostics |
| `npm run install-service` / `uninstall-service` | Enable / remove the background runner service (systemd or LaunchAgent) |
| `npm run tune` | GPU tier recommendation + llama-server command (`--bench` to measure) |
| `npm run doctor` | Stack health checklist with copy-pasteable fixes |
| `npm test` | Run the full test suite |
| `npm run audit` | Repo invariants check |
| `npm run invite` | Mint a teammate join one-liner (Tailscale mesh, no port forwarding) |
| `npm run build:chromium` / `build:firefox` | Package the extension |

---

## 8. Private-only security model

Three rules keep your rig private — they are enforced by design, not policy:

1. **Instant Kill-Switch** — the runner is a foreground process. `Ctrl+C` closes
   `127.0.0.1:4815`, terminates every remote and peer connection at once, and
   leaves zero background daemons running. No orphaned listeners, ever.
2. **Private-Only Access** — `/deck` binds to loopback by default and is strictly
   local. Expose it only over a private tailnet:
   `TRUNCADOR_HOST=$(tailscale ip -4) npm start` →
   `http://<tailscale-ip>:4815/deck`. Never bind `0.0.0.0`; there is no public
   federation directory, no relay, and no internet-exposed cockpit.
3. **Trusted-Friends-Only Compute Pooling** — pool GPUs only with peers you
   trust, over a private Tailscale/WireGuard tailnet (`npm run invite`, Ed25519
   ZK handshake, no port forwarding). Give friends stateless inference roles —
   `verifier`, `distiller`, `scribe` — which get zero disk and zero shell
   access; code-execution workhorses stay strictly on your own machine.

Full threat model: [SECURITY.md](SECURITY.md) · mesh design: [ARCHITECTURE.md](ARCHITECTURE.md).

---

## 9. Troubleshooting

- **"Runner offline — run npm start"** in the popup → the daemon isn't running;
  start it with `npm start` and refresh the popup.
- **Port 4815 busy** → `TRUNCADOR_PORT=4900 npm start`, then update the
  extension's runner URL in the Bridge settings.
- **`/health` returns 401** → that's correct: the endpoint is signature-gated.
  Any HTTP response means the runner is alive; only a connection refusal means offline.
- **GPU not detected** → install NVIDIA drivers + `nvidia-smi`; the tuner falls
  back to CPU tier detection otherwise.
- **llama-server unreachable** → check it's listening on 8080 or 8081
  (`curl http://127.0.0.1:8081/health`), or set `TRUNCADOR_LLAMA_URL`.
- **Windows path issues** → run everything from the repo root; the runner and
  scripts use relative paths only.

---

*Full architecture, directive grammar and the nervous-system map live in
[README.md](README.md); per-locale translations in [docs/](docs/).*
