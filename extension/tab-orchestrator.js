/**
 * Truncador — multi-tab orchestrator (tab-orchestrator.js)
 * v0.6.0-dev Pass 2: tracks the primary chat tab plus a shadow tab used for
 * rate-limit failover, runs parallel cloud slots that are isolated by their
 * own [!LEASE] scopes (a lease key can never be shared across two slots), and
 * watches DOM node / turn counts so a 👑 Grand Ledger rollover fires before
 * context rot sets in. Pure state machine: no chrome.* calls inside — the
 * background worker injects the tabs API it needs, which keeps this file
 * unit-testable under Node. Zero dependencies; never touches chat text.
 */

(function (global) {
  "use strict";

  const DEFAULTS = {
    domNodeRollover: 12000, // 👑 Grand Ledger trigger: DOM nodes in the transcript root
    turnRollover: 40, // 👑 Grand Ledger trigger: assistant turns since last rollover
    maxSlots: 3, // parallel cloud slots (each holds exactly one [!LEASE] scope)
    rateLimitCooldownMs: 60000, // cooled-down primary cannot be re-promoted this long
  };

  let slotSeq = 0;

  /** Normalise a tab id to a number or null. */
  function tabNum(id) {
    const n = Number(id);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * Factory. Deps: { defaults, now, onRollover(payload), tabs }.
   * onRollover fires once per threshold crossing with { tabId, reason, domNodes, turns }.
   */
  function createTabOrchestrator(deps = {}) {
    const cfg = { ...DEFAULTS, ...(deps.defaults || {}) };
    const now = deps.now || (() => Date.now());
    const onRollover = typeof deps.onRollover === "function" ? deps.onRollover : () => {};

    const state = {
      primaryTabId: null,
      shadowTabId: null,
      cooledDown: new Map(), // tabId → cooldown expiry (ms epoch)
      slots: [], // [{ id, provider, leaseKey, tabId, acquiredAt }]
      ledger: new Map(), // tabId → { domNodes, turns }
    };

    /** Register (or re-register) a tab; first tab becomes primary. */
    function registerTab(tabId) {
      const id = tabNum(tabId);
      if (id === null) return { ok: false, error: "BAD_TAB_ID" };
      state.cooledDown.delete(id);
      if (state.primaryTabId === null) state.primaryTabId = id;
      else if (state.shadowTabId === null && state.shadowTabId !== id) state.shadowTabId = id;
      return { ok: true, primaryTabId: state.primaryTabId, shadowTabId: state.shadowTabId };
    }

    /** Forget a closed tab; promote the shadow when the primary dies. */
    function forgetTab(tabId) {
      const id = tabNum(tabId);
      if (id === null) return { ok: false, error: "BAD_TAB_ID" };
      state.cooledDown.delete(id);
      state.ledger.delete(id);
      releaseSlotsForTab(id);
      let promoted = false;
      if (state.primaryTabId === id) {
        state.primaryTabId = state.shadowTabId;
        state.shadowTabId = null;
        promoted = state.primaryTabId !== null;
      } else if (state.shadowTabId === id) {
        state.shadowTabId = null;
      }
      return { ok: true, promoted };
    }

    /** Rate-limit hit on `tabId`: fail over primary → shadow when possible. */
    function noteRateLimit(tabId) {
      const id = tabNum(tabId);
      if (id === null) return { ok: false, error: "BAD_TAB_ID" };
      state.cooledDown.set(id, now() + cfg.rateLimitCooldownMs);
      let failedOver = false;
      if (state.primaryTabId === id && state.shadowTabId !== null) {
        state.primaryTabId = state.shadowTabId; // shadow takes the wheel…
        state.shadowTabId = null; // …and a fresh tab may register as the new shadow
        failedOver = true;
      }
      return { ok: true, failedOver, primaryTabId: state.primaryTabId, shadowTabId: state.shadowTabId };
    }

    /** True while `tabId` is rate-limited and cannot be re-promoted. */
    function isCooledDown(tabId) {
      const until = state.cooledDown.get(tabNum(tabId));
      return typeof until === "number" && now() < until;
    }

    /**
     * Acquire a cloud slot isolated by its own [!LEASE] scope. A lease key may
     * back at most one live slot — duplicates are rejected with LEASE_IN_USE so
     * two providers can never write through the same lease.
     */
    function acquireSlot({ provider, leaseKey, tabId } = {}) {
      const key = String(leaseKey || "").trim();
      if (!provider || !key) return { ok: false, error: "BAD_SLOT" };
      if (state.slots.length >= cfg.maxSlots) return { ok: false, error: "SLOT_LIMIT", maxSlots: cfg.maxSlots };
      if (state.slots.some((s) => s.leaseKey === key)) return { ok: false, error: "LEASE_IN_USE", leaseKey: key.slice(0, 64) };
      const slot = { id: `slot-${++slotSeq}`, provider: String(provider).slice(0, 40), leaseKey: key.slice(0, 128),
        tabId: tabNum(tabId), acquiredAt: now() };
      state.slots.push(slot);
      return { ok: true, slot: { ...slot } };
    }

    /** Release one slot by id (or every slot bound to a tab). */
    function releaseSlot(slotId) {
      const before = state.slots.length;
      state.slots = state.slots.filter((s) => s.id !== String(slotId));
      return { ok: true, released: before - state.slots.length };
    }

    function releaseSlotsForTab(id) {
      state.slots = state.slots.filter((s) => s.tabId !== id);
    }

    /**
     * Feed DOM/turn telemetry for a tab. Crossing either threshold fires the
     * 👑 Grand Ledger rollover callback once, then resets that tab's counters.
     */
    function noteTurn({ tabId, domNodes = 0, turns = 0 } = {}) {
      const id = tabNum(tabId);
      if (id === null) return { ok: false, error: "BAD_TAB_ID" };
      const led = state.ledger.get(id) || { domNodes: 0, turns: 0 };
      led.domNodes = Math.max(led.domNodes, Number(domNodes) || 0);
      led.turns += Math.max(0, Number(turns) || 0);
      const reason = led.domNodes >= cfg.domNodeRollover ? "dom-nodes" : led.turns >= cfg.turnRollover ? "turn-count" : null;
      if (!reason) { state.ledger.set(id, led); return { ok: true, rollover: false, ledger: { ...led } }; }
      state.ledger.set(id, { domNodes: 0, turns: 0 }); // fresh 👑 Grand Ledger page
      const payload = { tabId: id, reason, domNodes: led.domNodes, turns: led.turns };
      onRollover(payload);
      return { ok: true, rollover: true, ledger: { domNodes: 0, turns: 0 }, rolloverPayload: payload };
    }

    /** Read-only view for the popup / tests (never contains chat text). */
    function snapshot() {
      return {
        primaryTabId: state.primaryTabId,
        shadowTabId: state.shadowTabId,
        slots: state.slots.map((s) => ({ ...s })),
        ledger: [...state.ledger.entries()].map(([tabId, led]) => ({ tabId, ...led })),
      };
    }

    /** Dispatch one { action, payload } message from the worker/popup. */
    function handle(action, payload = {}) {
      if (action === "register") return registerTab(payload.tabId);
      if (action === "forget") return forgetTab(payload.tabId);
      if (action === "rate-limit") return noteRateLimit(payload.tabId);
      if (action === "slot-acquire") return acquireSlot(payload);
      if (action === "slot-release") return releaseSlot(payload.slotId);
      if (action === "note-turn") return noteTurn(payload);
      if (action === "snapshot") return snapshot();
      return { ok: false, error: "UNKNOWN_ACTION" };
    }

    return { registerTab, forgetTab, noteRateLimit, isCooledDown, acquireSlot, releaseSlot, noteTurn, snapshot, handle };
  }

  const api = { DEFAULTS, createTabOrchestrator };

  // Expose for worker importScripts(), popup <script>, and Node tests.
  global.TruncadorTabOrchestrator = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
