/**
 * Truncador — skeptic diff critic (runner/diff-critic.mjs)
 * v0.7.0: the verification seam of the builder→critic loop. Takes a raw unified
 * diff, excises prose ("builder excuses" — anything that is not diff grammar),
 * and reports what actually changed: per-file +added/-removed line counts, how
 * many prose lines were excised, and any suspicious claim phrases found in them
 * ("should work", "trust me", "tested locally", …). Metadata-only output: diff
 * line content never leaves the process. Pure; zero runtime dependencies.
 */

/** Diff grammar: git headers, hunk headers, and +/-/space-prefixed content lines. */
const DIFF_LINE_RE = /^(diff --git |index [0-9a-fA-F]+|--- |\+\+\+ |@@ |\\ No newline|[-+ ])/;
/** Builder-excuse claim phrases the skeptic counts instead of trusting. */
const CLAIM_RE = /\b(should (work|pass|fix)|trust me|i ?('ve| have)? (tested|verified|checked)( this)? locally|definitely (fixed|works)|no issues|all good)\b/i;

export const CRITIC_MAX_FILES = 24; // per-file detail cap; totals always cover every file

/** v0.7.1 Human-Audit Intent Summary: one plain-English line per changed file, from metadata only. */
function intentFor(f) {
  const net = f.added - f.removed;
  const shape = net === 0 ? "balanced edits" : net > 0 ? `net +${net} (mostly additions)` : `net ${net} (mostly removals)`;
  const focus = f.added && f.removed
    ? "check the rewritten sections still match the original intent"
    : f.added ? "read the new code end-to-end before trusting it" : "confirm nothing else depended on the removed lines";
  return `${f.file}: ${shape} — ${focus}.`;
}

/**
 * Critique a raw unified diff. Strips builder excuses, keeps only diff grammar,
 * and returns a skeptical verdict: REAL_DIFF | REAL_DIFF_WITH_EXCUSES | NO_CHANGES.
 * @param {string} raw unified diff text (git diff output, possibly polluted with prose)
 * @returns {{ ok: boolean, files: Array, fileCount: number, added: number, removed: number,
 *             excusedLines: number, suspiciousClaims: number, verdict: string }}
 */
export function criticOnlyDiff(raw) {
  const lines = String(raw == null ? "" : raw).split("\n");
  const kept = [];
  let excusedLines = 0;
  let suspiciousClaims = 0;
  for (const line of lines) {
    if (!line.trim()) continue; // blank separators are neither diff nor excuse
    if (DIFF_LINE_RE.test(line)) kept.push(line);
    else { excusedLines += 1; if (CLAIM_RE.test(line)) suspiciousClaims += 1; }
  }
  const files = [];
  let current = null;
  for (const line of kept) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
      current = { file: m ? m[2] : String(line).slice(11), added: 0, removed: 0 };
      files.push(current);
    } else if (current && line.startsWith("+") && !line.startsWith("+++")) current.added += 1;
    else if (current && line.startsWith("-") && !line.startsWith("---")) current.removed += 1;
  }
  const shown = files.slice(0, CRITIC_MAX_FILES).map((f) => ({ ...f }));
  const added = files.reduce((s, f) => s + f.added, 0);
  const removed = files.reduce((s, f) => s + f.removed, 0);
  return {
    ok: true, files: shown, fileCount: files.length, added, removed, excusedLines, suspiciousClaims,
    intentSummaries: shown.map(intentFor), // v0.7.1: one audit-intent line per shown file
    verdict: files.length ? (excusedLines || suspiciousClaims ? "REAL_DIFF_WITH_EXCUSES" : "REAL_DIFF") : "NO_CHANGES",
  };
}
