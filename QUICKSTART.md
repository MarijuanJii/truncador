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
| *(optional)* **[llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server`** | Local model inference on port 8081 | `llama-server --version` |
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

## 2. One-shot setup wizard (recommended)

```sh
npm run setup        # tuner + doctor in one pass; --check for non-interactive
```

The wizard:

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
- Optional push notifications: set `TRUNCADOR_NTFY_URL=https://ntfy.sh/your-topic`
  before starting to receive redacted milestone/permission pings on your phone.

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

`TRUNCADOR_LLAMA_URL` overrides the default `http://127.0.0.1:8081`.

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
| `npm run setup` | Tuner + doctor combo wizard |
| `npm run tune` | GPU tier recommendation + llama-server command (`--bench` to measure) |
| `npm run doctor` | Stack health checklist with copy-pasteable fixes |
| `npm test` | Run the full test suite |
| `npm run audit` | Repo invariants check |
| `npm run invite` | Mint a teammate join one-liner (Tailscale mesh, no port forwarding) |
| `npm run build:chromium` / `build:firefox` | Package the extension |

---

## 8. Troubleshooting

- **"Runner offline — run npm start"** in the popup → the daemon isn't running;
  start it with `npm start` and refresh the popup.
- **Port 4815 busy** → `TRUNCADOR_PORT=4900 npm start`, then update the
  extension's runner URL in the Bridge settings.
- **`/health` returns 401** → that's correct: the endpoint is signature-gated.
  Any HTTP response means the runner is alive; only a connection refusal means offline.
- **GPU not detected** → install NVIDIA drivers + `nvidia-smi`; the tuner falls
  back to CPU tier detection otherwise.
- **llama-server unreachable** → check it's listening on 8081
  (`curl http://127.0.0.1:8081/health`), or set `TRUNCADOR_LLAMA_URL`.
- **Windows path issues** → run everything from the repo root; the runner and
  scripts use relative paths only.

---

*Full architecture, directive grammar and the nervous-system map live in
[README.md](README.md); per-locale translations in [docs/](docs/).*
