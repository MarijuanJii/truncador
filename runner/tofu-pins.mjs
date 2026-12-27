/**
 * Truncador — persistent TOFU key pins (runner/tofu-pins.mjs)
 * v0.5.0-dev Pass 1: node-registry pinned each peer's first Ed25519 key in
 * memory only, so a runner restart could launder a key swap. This store makes
 * the pins durable: `~/.config/truncador/known-peers.json` (mode 0600), loaded
 * on boot and mirrored on every pin/unpin. The path is overridable via
 * TRUNCADOR_KNOWN_PEERS_PATH (tests) or an explicit `file` option; with no
 * path configured the store is inert (memory-only, zero disk writes).
 * A corrupt file fails closed to empty pins rather than trusting garbage.
 * Zero runtime npm dependencies.
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const KNOWN_PEERS_FILE_DEFAULT = join(homedir(), ".config", "truncador", "known-peers.json");
export const PINS_ENV_VAR = "TRUNCADOR_KNOWN_PEERS_PATH";
const PUB_HEX_RE = /^[0-9a-f]{88}$/i; // Ed25519 SPKI DER (44 B), same shape as zk-peer-auth

/**
 * Resolve the pins file: TRUNCADOR_KNOWN_PEERS_PATH wins, then an explicit
 * `pinsFile` option, else null (= inert, memory-only store).
 */
export function resolvePinsFile(opts = {}) {
  const fromEnv = String(process.env[PINS_ENV_VAR] || "").trim();
  if (fromEnv) return resolve(fromEnv);
  const explicit = opts && opts.pinsFile;
  return explicit ? resolve(String(explicit)) : null;
}

/**
 * Durable pin store. Only touches disk when `file` is a non-empty string.
 * Returns { get, set, delete, all, file }.
 */
export function createTofuPinStore({ file = null } = {}) {
  const path = file ? resolve(String(file)) : null;
  /** @type {Map<string, string>} id → lowercase 88-hex Ed25519 public key */
  const pins = new Map();

  function load() {
    if (!path) return;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8"));
      for (const [id, key] of Object.entries(raw && raw.pins ? raw.pins : {})) {
        if (typeof id === "string" && id.trim() && typeof key === "string" && PUB_HEX_RE.test(key)) {
          pins.set(id.trim(), key.toLowerCase());
        }
      }
    } catch (err) { /* corrupt/unreadable file → fail closed to empty pins */ }
  }

  function save() {
    if (!path) return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      const obj = { version: 1, pins: Object.fromEntries(pins) };
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, JSON.stringify(obj, null, 2));
      chmodSync(tmp, 0o600); // peer keys are identity material: owner-read only
      renameSync(tmp, path); // atomic swap: never leave a half-written pin file
    } catch (err) { /* disk trouble must not break the registry */ }
  }

  load();

  return {
    file: path,
    /** Pinned key for an id (lowercase hex), or null. */
    get(id) { return pins.get(String(id)) || null; },
    /** Pin `key` (any casing) for `id`; returns the stored lowercase pin. */
    set(id, key) {
      const norm = String(key).toLowerCase();
      pins.set(String(id), norm);
      save();
      return norm;
    },
    /** Drop a pin (operator action after fingerprint verification); true if one existed. */
    delete(id) {
      const had = pins.delete(String(id));
      if (had) save();
      return had;
    },
    /** Snapshot of every pin, for seeding the registry's in-memory Map. */
    all() { return new Map(pins); },
  };
}
