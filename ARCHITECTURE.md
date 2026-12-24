# Truncador — Architecture (v0.2.0-dev)

Zero-dependency vanilla JS/HTML/CSS extension. Every source file is unminified
and ≤350 LOC. Two build targets from one shared `extension/` tree:

- **Chromium** (`scripts/build-chromium.mjs` → `dist-chromium/`, zip in
  `dist-releases/`): MV3 service worker, `side_panel`.
- **Firefox** (`scripts/build-firefox.mjs` → `dist-firefox/`, `.zip` + `.xpi`):
  MV3 event page (`background.scripts`), `sidebar_action`.

## Modules

| File | Role |
| --- | --- |
| `extension/protocol.js` | Wire protocol: version, configurable command prefix (`[!` default; `::`, `@trunc:` optional), canonical tags (`[!FOCUS:]`, `[!KEEP:]`, `[!GOTCHA:]`, `[!DROP:]`, `[!ROLE:]`, `[!STEP_CONFIG:]`, `[!ROADMAP]`, `[!CRITIQUE]`, `[!CHECKPOINT]`), 3-axis `STEP_CONFIG` parser with independent axis locks, dynamic backtick fence sanitizer (`wrapSafeMarkdownFence`), Prompt+Checkpoint merger. |
| `extension/redactor.js` | Deterministic secret scrubber → `{ redactedText, redactionCount, matchedRules }`. Runs before every storage write, clipboard copy, export, and preview. |
| `extension/i18n.js` + `locales/*.json` | `t(key, vars)` with English fallback, `applyI18n(root)` for `[data-i18n]` / `[data-i18n-title]`. UI labels localize; canonical wire tags stay English. |
| `extension/selectors.js` | Language-agnostic input/send/stream-status selectors per AI host (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) plus generic localhost/custom fallbacks. |
| `extension/content.js` | Native-prototype value setter + bubbling `InputEvent`/`insertText` injection, `sessionStorage` turn counter, 500 ms SPA route watcher, `MutationObserver` stream-completion detector, `beforeunload` crash-capture draft save, `Alt+Shift+C` / `Alt+Shift+S` message handlers. |
| `extension/background.js` | Commands, badge thresholds, snooze via `chrome.alarms`, `tabs.sendMessage` with `chrome.scripting.executeScript` fallback. |
| `extension/popup.*` | Profile, checkpoints (rolling 0/6/12/24/48 + Save Now), 1 s-debounced Prompt Draft Vault with `revision` conflict guard, Snooze (15 m / This Tab / Off), **Preview Raw Payload** drawer with redaction stats. |

## Key flows

### Checkpoint capture (Alt+Shift+C)
`background` → `tabs.sendMessage({type:"truncador:capture-checkpoint"})` to the
active tab; if no content script is listening (pre-reload), it falls back to
`chrome.scripting.executeScript({files:["content.js"]})` and retries. The
content script builds a summary from the latest assistant turn, redacts it via
`redactor.js`, and copies it in the user-gesture context.

### Prompt injection (Alt+Shift+S / popup)
Text is wrapped with `protocol.wrapSafeMarkdownFence` when it contains code,
merged via `mergePromptCheckpoint`, then injected through the native value
setter + `InputEvent("insertText")` so framework state stays in sync. The turn
counter in `sessionStorage` increments on each send.

### Rolling checkpoints & Draft Vault
Popup settings persist under `truncador.settings`. Draft autosave debounces at
1 s and carries a monotonically increasing `revision`; a save whose base
revision is stale is rejected with a conflict notice instead of clobbering.

### Snooze
`chrome.alarms` drives the 15-minute snooze; "This Tab" stores a per-tab flag;
badge updates are suppressed while snoozed.

## Testing & verification

- `node --check` on every `.js`/`.mjs`.
- `node --test tests/*.test.js` — redaction stats, fence sanitizer, STEP_CONFIG
  axis locks, Prompt+Checkpoint merge.
- Build scripts emit `dist-releases/SHA256SUMS.txt` (deterministic SHA-256).
