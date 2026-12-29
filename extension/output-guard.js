/**
 * Truncador — pre-paste output guard (output-guard.js)
 *
 * v0.3.1 Pass 1: catches what a truncated / half-rendered AI answer leaves
 * behind BEFORE the user pastes it somewhere important. Pure static analyzer
 * (scanText / scanRenderedAssistantOutput) plus a non-intrusive DOM badge
 * built strictly with createElement + textContent — zero HTML sinks, zero
 * runtime dependencies. Runs as a content script on the AI web tabs.
 *
 * Detected kinds:
 *   truncated-url      bare domain like https://github.com/ or http://127.0.0.1
 *                      with no path/port — almost always a cut-off link.
 *   broken-badge       markdown image/link badge missing its outer [...] wrap,
 *                      e.g. `![Label](img)(target)` instead of `[![…](…) ](…)`.
 *   unclosed-quote     a " or ` opened and never closed (stream cut mid-string).
 *   trailing-escape    text ends with a lone `\` line-continuation character.
 *   bash-in-fish       `FOO=bar cmd` env-prefix or `(cmd &)` subshell-background
 *                      syntax that fish rejects — only flagged when the user's
 *                      host shell is fish.
 *
 * Every finding carries `repair` (a deterministic fix) or null; the badge
 * offers a 1-click "Copy Repaired Command" whenever repair is non-null.
 */

(function (global) {
  "use strict";

  const URL_RE = /https?:\/\/[^\s)`"'<>]+/g;
  const BARE_REPO_RE = /^https?:\/\/(?:github|gitlab|bitbucket)\.[a-z.]+\/?$/i;
  const BARE_LOCAL_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/i;
  // Image badge NOT preceded by "[" — the outer [...] link wrap is missing.
  const BADGE_RE = /(?<!\[)!\[([^\]\n]*)\]\(([^)\s]+)\)(\(([^)\s]+)\))?/g;
  // Literal cut-off shape "!Label](url)" — opening bracket never rendered.
  const BROKEN_LABEL_RE = /(^|[^[\]!])!(\w[\w\s.-]*)\]\(([^)\s]+)\)/g;
  const TRAILING_ESCAPE_RE = /\\$/;
  const ENV_PREFIX_RE = /^\s*[A-Za-z_][A-Za-z0-9_]*=\S+(\s+\S.*)?$/;
  const SUBSHELL_BG_RE = /\(\s*[^()\n]*&\s*\)/;

  /** Trim trailing sentence punctuation that is not part of the URL itself. */
  function trimUrl(u) {
    return u.replace(/[.,;:!?.,]+$/, "");
  }

  /** Kind 1: truncated / bare-domain URLs (no deterministic repair — we cannot guess the path). */
  function scanUrls(text, findings) {
    for (const m of text.matchAll(URL_RE)) {
      const url = trimUrl(m[0]);
      if (!url) continue;
      if (BARE_REPO_RE.test(url) || BARE_LOCAL_RE.test(url)) {
        findings.push({ kind: "truncated-url", text: url, repair: null });
      }
    }
  }

  /** Kind 2: malformed markdown badges missing the outer [...] wrap. */
  function scanBadges(text, findings) {
    for (const m of text.matchAll(BADGE_RE)) {
      if (!m[4]) continue; // standalone ![alt](src) is valid markdown — only linked badges are malformed here
      const whole = m[0]; // ![label](src)(target): outer [ ... ] never rendered
      findings.push({ kind: "broken-badge", text: whole, repair: `[![${m[1]}](${m[2]})](${m[4]})` });
    }
    for (const m of text.matchAll(BROKEN_LABEL_RE)) {
      // !Label](url) — the opening bracket was cut off entirely.
      const whole = `!${m[2]}](${m[3]})`;
      findings.push({ kind: "broken-badge", text: whole, repair: `[${whole}` });
    }
  }

  /** Kind 3+4: unclosed quotes and trailing `\` line-continuation cut-offs. */
  function scanCuts(text, findings) {
    let open = null;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === "\\") { i += 1; continue; } // escaped character: never a delimiter
      if (ch === '"' || ch === "`") open = open === ch ? null : (open || ch);
    }
    if (open) findings.push({ kind: "unclosed-quote", text: `unclosed ${open}`, repair: `${text}${open}` });
    if (TRAILING_ESCAPE_RE.test(text.trimEnd())) {
      findings.push({ kind: "trailing-escape", text: "ends with \\", repair: text.trimEnd().replace(/\\$/, "").trimEnd() });
    }
  }

  /** Kind 5: bash-only syntax that fish rejects (only when hostShell === "fish"). */
  function scanBashInFish(text, findings) {
    for (const line of text.split("\n")) {
      if (ENV_PREFIX_RE.test(line)) {
        const repaired = line.replace(/^(\s*)([A-Za-z_][A-Za-z0-9_]*=\S+.*)$/, "$1env $2");
        findings.push({ kind: "bash-in-fish", text: line.trim(), repair: repaired });
      } else if (SUBSHELL_BG_RE.test(line)) {
        const repaired = line.replace(SUBSHELL_BG_RE, (m) => m.replace(/^\(\s*/, "").replace(/\s*\)$/, ""));
        findings.push({ kind: "bash-in-fish", text: line.trim(), repair: repaired });
      }
    }
  }

  /**
   * Pure static scan of one rendered text unit. Returns findings ordered by
   * rule; each is { kind, text, repair } with repair === null when no
   * deterministic fix exists.
   */
  function scanText(text, hostShell = "fish") {
    const src = String(text == null ? "" : text);
    const findings = [];
    scanUrls(src, findings);
    scanBadges(src, findings);
    scanCuts(src, findings);
    if (hostShell === "fish") scanBashInFish(src, findings);
    return findings;
  }

  /**
   * Scan every assistant code block / link under rootEl. `code` nodes nested
   * directly inside a `pre` are skipped so the same text is never reported
   * twice. Works with any element exposing querySelectorAll/textContent.
   */
  function scanRenderedAssistantOutput(rootEl, hostShell = "fish") {
    if (!rootEl || typeof rootEl.querySelectorAll !== "function") return [];
    const nodes = Array.from(rootEl.querySelectorAll("pre, code, a"));
    const findings = [];
    for (const node of nodes) {
      const parent = node.parentElement;
      if (node.tagName === "CODE" && parent && parent.tagName === "PRE") continue;
      for (const f of scanText(node.textContent || "", hostShell)) {
        findings.push({ ...f, node });
      }
    }
    return findings;
  }

  /**
   * Non-intrusive badge: a small ⚠ chip appended after the offending node,
   * plus a "Copy Repaired Command" button when the finding is repairable.
   * Built with createElement + textContent only — never innerHTML.
   * Pass 2B: the chip lives inside a CLOSED shadow root (host.shadowRoot stays
   * null), so page scripts can neither read nor spoof the guard UI; the host
   * keeps zero light-DOM content. Environments without attachShadow (test
   * stubs) fall back to a plain light-DOM append with identical behavior.
   */
  function renderGuardBadge(finding, doc = global.document) {
    if (!doc || !finding || !finding.node) return null;
    const host = doc.createElement("span");
    host.className = "tg-guard-badge";
    const shadow = typeof host.attachShadow === "function" ? host.attachShadow({ mode: "closed" }) : null;
    const chip = shadow || host; // badge content stays private inside the shadow when available
    chip.textContent = `⚠ Truncador: ${finding.kind.replace(/-/g, " ")}`;
    if (finding.repair != null && typeof finding.node.after === "function") {
      const btn = doc.createElement("button");
      btn.className = "tg-guard-copy";
      btn.type = "button";
      btn.textContent = "Copy Repaired Command";
      btn.addEventListener("click", () => {
        if (global.navigator && global.navigator.clipboard) {
          global.navigator.clipboard.writeText(finding.repair).catch(() => {});
        }
      });
      chip.appendChild(btn);
    }
    finding.node.after(host); // only the empty host lands in the page; its shadow stays closed
    return host;
  }

  /** Scan the whole page once and badge every deterministic finding. */
  function boot(hostShell = "fish", doc = global.document) {
    if (!doc || !doc.body) return [];
    const findings = scanRenderedAssistantOutput(doc.body, hostShell);
    for (const f of findings) renderGuardBadge(f, doc);
    return findings;
  }

  /* ---------- v0.6.0-dev Pass 1: normalize / completeness / constraints / handoff ---------- */

  /** Smart-punctuation → ASCII map applied in order (quotes, dashes, zero-width, NBSP). */
  const SMART_PUNCT_MAP = [
    [/[\u201C\u201D]/g, '"'], [/[\u2018\u2019]/g, "'"],
    [/\u2014/g, "--"], [/\u2013/g, "-"],
    [/[\u200B\u200C\u200D\uFEFF]/g, ""], [/\u00A0/g, " "],
  ];

  /** Curly quotes/dashes and zero-width/NBSP chars become plain ASCII. */
  function normalizeSmartPunctuation(text) {
    let out = String(text == null ? "" : text);
    for (const [re, sub] of SMART_PUNCT_MAP) out = out.replace(re, sub);
    return out;
  }

  /**
   * Structural completeness: every {} [] () balanced outside code fences and
   * every ``` fence closed. Fenced blocks are stripped before bracket counting
   * so code samples never cause false alarms; prose brackets still must match.
   */
  function checkStructuralCompleteness(text) {
    const src = String(text == null ? "" : text);
    const issues = [];
    const fenceLines = (src.match(/^[ \t]*```/gm) || []).length;
    if (fenceLines % 2 !== 0) issues.push("UNCLOSED_FENCE");
    const prose = src.replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm, "");
    const openers = "{[(";
    const closers = "}])";
    const pairOf = { "}": "{", "]": "[", ")": "(" };
    const stack = [];
    for (const ch of prose) {
      if (openers.includes(ch)) stack.push(ch);
      else if (closers.includes(ch)) {
        if (stack.pop() !== pairOf[ch]) { issues.push(`UNBALANCED_${ch}`); break; }
      }
    }
    if (stack.length) issues.push("UNCLOSED_BRACKETS");
    return { ok: issues.length === 0, issues };
  }

  /** ~4 chars per token; the pinned footer never exceeds 80 tokens. */
  const TAIL_TOKEN_BUDGET = 80;

  /**
   * Pin a [!CONSTRAINTS] footer at the very END of a Workhorse prompt: models
   * weight trailing instructions heaviest, so the hard constraints survive
   * long contexts instead of drowning in the middle.
   */
  function appendTailConstraints(prompt, constraintsSummary, maxParallel) {
    const summary = normalizeSmartPunctuation(String(constraintsSummary == null ? "" : constraintsSummary)).trim();
    const budget = TAIL_TOKEN_BUDGET * 4;
    let clipped = summary.length > budget ? `${summary.slice(0, budget - 1)}…` : summary;
    if (Number.isFinite(maxParallel) && maxParallel > 0) clipped += `\nmax_parallel=${Math.floor(maxParallel)}`; // v0.6.1 fan-out cap
    return `${String(prompt == null ? "" : prompt)}\n\n[!CONSTRAINTS]\n${clipped}\n`;
  }

  /**
   * Extract [!STAGE_HANDOFF] blocks (optional label=... on the marker line,
   * closed by [/STAGE_HANDOFF] or end-of-text) into { cleaned, staged }.
   * `cleaned` is the prompt with those blocks removed — nested Mermaid/code
   * fences travel to the vault verbatim instead of corrupting the prompt.
   */
  function extractStagedHandoffs(text) {
    const lines = String(text == null ? "" : text).split("\n");
    const staged = [];
    const kept = [];
    let current = null;
    for (const line of lines) {
      if (!current && /^\s*\[!STAGE_HANDOFF\]/.test(line)) {
        const m = /label=([^\s\]]+)/.exec(line);
        current = { label: m ? m[1] : "handoff", rawText: [] };
        continue;
      }
      if (current && /^\s*\[\/STAGE_HANDOFF\]/.test(line)) {
        staged.push({ label: current.label, rawText: current.rawText.join("\n") });
        current = null;
        continue;
      }
      if (current) current.rawText.push(line);
      else kept.push(line);
    }
    if (current) staged.push({ label: current.label, rawText: current.rawText.join("\n") }); // unclosed marker still stages
    return { cleaned: kept.join("\n"), staged };
  }

  /**
   * Extract + (optionally) POST each staged handoff to the daemon's
   * /handoff/stage route. Pure extraction when no stageUrl is given; network
   * staging needs an explicit stageUrl and a fetch implementation.
   */
  async function stageHandoffs(text, { stageUrl, fetchImpl } = {}) {
    const { cleaned, staged } = extractStagedHandoffs(text);
    const results = [];
    if (stageUrl) {
      const doFetch = fetchImpl || (typeof global.fetch === "function" ? global.fetch : null);
      for (const item of staged) {
        try {
          const res = await doFetch(stageUrl, {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item),
          });
          results.push({ ok: Boolean(res && res.ok), status: res ? res.status : 0 });
        } catch (err) {
          results.push({ ok: false, status: 0, error: String((err && err.message) || err) });
        }
      }
    }
    return { cleaned, staged, results };
  }

  const api = {
    scanText, scanRenderedAssistantOutput, renderGuardBadge, boot,
    normalizeSmartPunctuation, checkStructuralCompleteness, appendTailConstraints,
    extractStagedHandoffs, stageHandoffs, TAIL_TOKEN_BUDGET,
    KINDS: ["truncated-url", "broken-badge", "unclosed-quote", "trailing-escape", "bash-in-fish"],
  };

  global.TruncadorOutputGuard = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // Auto-wire inside the AI web tabs; stay inert under Node/tests.
  if (typeof document !== "undefined" && typeof window !== "undefined" && !global.__TRUNCADOR_NODE_TEST__) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => boot());
    } else {
      boot();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
