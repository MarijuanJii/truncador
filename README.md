# Truncador

**v0.1.0** — local-first AI context compression as a zero-dependency MV3 browser extension.

Truncador helps you survive long AI coding sessions: it compresses rolling
project state into checkpoints, redacts secrets before anything is saved or
exported, and produces one-click handoffs between a **Cloud Architect** (the
AI planning your work) and a **Local Workhorse** (the agent/model executing it).

Everything stays in `chrome.storage.local`. No servers, no telemetry, no
dependencies — not even at build time.

## Features

### Global Profile & Coding / Architect Mode
- Save your OS, shell, hardware, AI stack, and permanent security rules once;
  they are prepended to every handoff.
- Toggle **Coding / Architect Mode** to append two hard rules to full handoffs:
  - **3-Strike Escalation** — after 3 failed attempts at the same fix, stop
    patching, re-read the error and surrounding code, find the root cause.
  - **`git diff`-first** — always inspect uncommitted state before proposing
    changes; never trust memory of file contents.

### Per-Project Checkpoints (Compact / Standard / Deep)
- Up to **500** checkpoints stored locally.
- Each checkpoint captures a **Diff-Only Delta**:
  `+ Added`, `~ Changed`, `! Gotchas`.
- **Deep** checkpoints generate a **Context Gap Checklist** (dirty files, last
  command, uncommitted diff, test status, environment assumptions, next step).
- One click copies the combined **Global + Architect + Checkpoint** handoff.

### Secret Auto-Redaction (`redactor.js`)
Masks, with `[REDACTED]`, before saving or exporting:
- OpenAI-style keys (`sk-`, `sk-proj-`)
- GitHub tokens (`ghp_`, `github_pat_`)
- Google API keys (`AIza…`)
- `Bearer` tokens (scheme preserved)
- `PRIVATE KEY` blocks (PEM/OpenSSH/PGP)
- Generic `api_key = "…"` style assignments

### Passive Context Badge & Workhorse Grabber
- `content.js` passively estimates the visible conversation length on known AI
  chat hosts (~every 15s, ~4 chars/token heuristic) and reports it to the
  background worker.
- The toolbar badge is color-coded at **12k** (yellow) → **35k** (orange) →
  **65k+** (red); green below 12k.
- `Alt+Shift+C` copies the last `<pre><code>` block from the active tab
  (redacted first, copied via the content script).
- `Alt+T` opens the popup / sidebar.

### Search & JSON Backup
- Filter saved checkpoints by name or delta text.
- Export/import `truncador-backup.json`; exports are redacted automatically and
  imports only merge known Truncador keys (re-redacted on the way in).

## Layout

```
extension/            shared MV3 source (Firefox-flavored manifest)
  manifest.json       v0.1.0, permissions: storage, clipboardWrite, activeTab
  redactor.js         secret masking module (shared by popup + worker)
  background.js       commands, badge, code-block grabber
  content.js          passive context estimator + clipboard helper
  popup.html/css/js   profile, checkpoints, backup UI
scripts/
  build-firefox.mjs   extension/ → dist-firefox/ (manifest unchanged)
  build-chromium.mjs  extension/ → dist-chromium/ (service_worker, side_panel)
```

## Build & Load

```sh
node scripts/build-firefox.mjs    # → dist-firefox/
node scripts/build-chromium.mjs   # → dist-chromium/
```

- **Firefox:** `about:debugging` → *This Firefox* → *Load Temporary Add-on…* →
  pick `dist-firefox/manifest.json`.
- **Chromium:** `chrome://extensions` → Developer mode → *Load unpacked* →
  pick `dist-chromium/`.

The Chromium build converts the manifest automatically:
`background.scripts` → `background.service_worker`, `sidebar_action` →
`side_panel`, adds the `sidePanel` permission, and strips Firefox-only keys.

## Keyboard shortcuts

| Shortcut       | Action                                      |
| -------------- | ------------------------------------------- |
| `Alt+T`        | Open Truncador popup / sidebar              |
| `Alt+Shift+C`  | Copy last code block from the active tab    |

## Security notes

- No `innerHTML` is ever used on untrusted strings; the UI builds DOM nodes via
  `createElement`/`textContent`.
- Redaction runs before every save, handoff copy, and backup export.
- The extension requests only `storage`, `clipboardWrite`, and `activeTab`.

## License

MIT
