# Truncador — Security Model (v0.2.0-dev)

Truncador is a local-first, zero-dependency browser extension for AI context
compression. This document is the audit-ready summary of its security posture.

## Threat model

| Threat | Mitigation |
| --- | --- |
| Extension reads arbitrary sites | Strict AI-site allowlist in `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) plus `activeTab`. Anything else requires an explicit per-origin grant via `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) and the "Enable on Current Site" click-to-grant flow. |
| Secrets leak into storage / clipboard / exports | `redactor.js` scrubs API keys, Bearer/JWT tokens, SSH & PGP private key blocks, generic secret assignments, and home-directory usernames (`/home/<user>` → `/home/Guest`) **before** anything is persisted in `chrome.storage.local`, copied to the clipboard, or exported. Every redaction returns `{ redactedText, redactionCount, matchedRules }` so the *Preview Raw Payload* inspector shows exact stats. |
| DOM XSS via injected HTML | Zero-`innerHTML` policy: all dynamic UI (popup and content script) is built exclusively with `document.createElement` + `textContent`. This also keeps Trusted Types CSP pages (e.g. Gemini) from blocking injection. No `outerHTML`, no `insertAdjacentHTML` anywhere in `extension/`. |
| Prompt/checkpoint corruption by nested code fences | `protocol.js#wrapSafeMarkdownFence` computes the longest backtick run in the payload and wraps it in a fence one tick longer (`maxRun + 1`, minimum 3), so nested ```` blocks never break checkpoint copy bubbles. |
| Supply-chain / tampered release | Builds are dependency-free scripts; releases are packaged deterministically and every artifact is hashed into `dist-releases/SHA256SUMS.txt` (SHA-256) for verification. |
| Data exfiltration | No network calls of any kind. All state lives in `chrome.storage.local` / `sessionStorage`; backups are user-initiated file downloads only. |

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
