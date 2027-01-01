/**
 * Truncador — Deck tab: [!CADENCE:] Working Style Card + /deck Web Cockpit (popup-deck.js)
 *
 * Zero-dependency popup module (browser global + Node export). Owns the Deck
 * drawer panel promoted from the old Lab tab: the opt-in Working Style Card
 * ([!CADENCE:], ≤90 tokens, travels with handoffs when enabled) and a button
 * that opens the local Web Cockpit deck at http://127.0.0.1:4815/deck in a new
 * tab — chrome.tabs.create with an explicit URL needs no `tabs` permission,
 * and the manifest CSP already allows 127.0.0.1:* . DOM via
 * createElement/textContent only; all persisted data goes through
 * TruncadorRedactor first (settings writes reuse popup.js's storage layer).
 */

"use strict";

(() => {
  const COCKPIT_DECK_URL = "http://127.0.0.1:4815/deck"; // local Web Cockpit deck surface

  let D = null; // deps injected by popup-pro.js init(): $, on, t, setStatus, getJson, store, SETTINGS_KEY
  const P = () => globalThis.TruncadorProtocol;
  const $ = (id) => document.getElementById(id); // same helper popup.js injects as D.$

  const saveSettings = async (patch) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    Object.assign(s, patch);
    await D.store.set({ [D.SETTINGS_KEY]: s });
    return s;
  };

  const patchDirectives = async (fn) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const d = s.directives || {};
    fn(d);
    await saveSettings({ directives: d });
  };

  // --- [!CADENCE:] Working Style Card -------------------------------------------------------

  function updateCadenceCount() {
    $("cadence-count").textContent = `${P().countTokens($("cadence-card").value)} / ${P().CADENCE_MAX_TOKENS}`;
  }

  async function loadDeck() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const cad = (s.directives || {}).cadence || {};
    $("cadence-enable").checked = Boolean(cad.enabled);
    $("cadence-card").value = cad.card || "";
    updateCadenceCount();
  }

  function wireDeck() {
    D.on("cadence-card", "input", updateCadenceCount);
    D.on("cadence-save", "click", async () => {
      const card = P().clampCadence($("cadence-card").value);
      await patchDirectives((d) => { d.cadence = { enabled: $("cadence-enable").checked, card }; });
      $("cadence-card").value = card;
      updateCadenceCount();
      D.setStatus($("cadence-status"), D.t("deck.cadenceSaved", { tokens: P().countTokens(card) }));
    });
    D.on("deck-open", "click", async () => {
      let online = false;
      try { await fetch("http://127.0.0.1:4815/health", { method: "GET" }); online = true; } catch (err) { online = false; } // 401 still proves the runner is up
      if (!online) D.setStatus($("deck-open"), D.t("deck.runnerOffline"));
      chrome.tabs.create({ url: COCKPIT_DECK_URL });
    });
    // v0.7.0 Clear-Antibody: operator-signed wipe of the runner's immune memory. The deck PWA has no
    // secret, so only this HMAC-signed extension call lands on /deck/antibody/clear (401 otherwise).
    D.on("clear-antibody", "click", async () => {
      if (!window.confirm(D.t("deck.clearAntibodyConfirm"))) return;
      const s = await D.getJson(D.SETTINGS_KEY, {});
      const secret = String(((s.autoAi || {}).secret) || "");
      const url = String(((s.autoAi || {}).url) || "http://127.0.0.1:4815").replace(/\/$/, "");
      try {
        const RC = globalThis.TruncadorRunnerClient;
        if (!RC || !RC.createClient || !secret) throw new Error(D.t("deck.clearAntibodyNoSecret"));
        const out = await RC.createClient({ url, secret }).call("POST", "/deck/antibody/clear", {});
        if (!out || out.ok !== true) throw new Error(String((out && out.error) || `HTTP ${(out && out.__status) || "?"}`));
        D.setStatus($("backup-status"), D.t("deck.antibodiesCleared", { count: Number(out.cleared) || 0 }));
      } catch (err) { D.setStatus($("backup-status"), D.t("deck.clearAntibodyFailed", { error: err.message }), true); }
    });
  }

  // --- Init --------------------------------------------------------------------------------

  globalThis.TruncadorDeck = {
    COCKPIT_DECK_URL, // test seam: the exact URL the Deck tab opens
    updateCadenceCount, loadDeck, wireDeck, // seams exercised through init(deps) in Node tests
    init(deps) {
      D = deps;
      wireDeck();
      loadDeck();
    },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.TruncadorDeck;
})();
