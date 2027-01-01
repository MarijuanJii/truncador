/**
 * Truncador — v0.7.0 node-registry model-policy routing tests (tests/v070-registry-policy.test.js)
 *
 * Run with: node --test tests/v070-registry-policy.test.js
 * Covers the D1 routing contract in selectNodeForRole (policy injected via the
 * opts.modelPolicy seam, one fresh registry per scenario over its own nodes file):
 *   - excludedModels skips nodes whose discovered models are ALL banned.
 *   - A node with an empty/unknown models list is NOT excluded ("can't judge").
 *   - strictPin + roleModels routes only to nodes offering the pinned model.
 *   - strictPin pin-miss fails closed (null) instead of silently widening.
 *   - Permissive policy keeps deterministic routing; acquire still reserves slots.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createNodeRegistry } from "../runner/node-registry.mjs";

const PERMISSIVE = () => ({ excludedModels: [], roleModels: {}, strictPin: false });

/** Fresh registry over a private nodes file with a two-GPU fleet (gpu-a banned model, gpu-b good). */
async function fleet(t, modelPolicy, extra = []) {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-reg-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reg = createNodeRegistry({ nodesFile: join(dir, "nodes.json"), pinsFile: join(dir, "pins.json"), modelPolicy });
  const node = (id, models) => reg.upsert({
    id, url: `http://127.0.0.1:9${id.slice(-1)}`, roles: ["workhorse"], status: "online",
    slotsTotal: 2, slotsIdle: 2, models,
  });
  node("gpu-a", ["banned-model"]);
  node("gpu-b", ["good-model"]);
  for (const [id, models] of extra) node(id, models);
  return reg;
}

test("excludedModels skips a node whose discovered models are ALL banned", async (t) => {
  const reg = await fleet(t, { ...PERMISSIVE(), excludedModels: ["banned-model"] });
  const pick = reg.selectNodeForRole("workhorse");
  assert.ok(pick, "a compliant node still routes");
  assert.equal(pick.id, "gpu-b", "the banned-only node is routed around");
});

test("a node with an empty or unknown models list is not excluded (can't judge)", async (t) => {
  const reg = await fleet(t, { ...PERMISSIVE(), excludedModels: ["banned-model"] }, [["gpu-c", []]]);
  const pick = reg.selectNodeForRole("workhorse");
  assert.ok(pick, "empty-models node stays eligible — policy cannot judge it");
  assert.notEqual(pick.id, "gpu-a", "only the all-banned node is skipped");
});

test("strictPin routes only to nodes offering the pinned model", async (t) => {
  const reg = await fleet(t, { ...PERMISSIVE(), strictPin: true, roleModels: { workhorse: "good-model" } });
  const pick = reg.selectNodeForRole("workhorse");
  assert.ok(pick);
  assert.equal(pick.id, "gpu-b", "the pinned model's node wins");
});

test("strictPin pin-miss fails closed with null instead of widening access", async (t) => {
  const reg = await fleet(t, { ...PERMISSIVE(), strictPin: true, roleModels: { workhorse: "missing-model" } });
  assert.equal(reg.selectNodeForRole("workhorse"), null, "no node offers the pin → no route at all");
});

test("permissive policy keeps deterministic routing and acquire reserves a slot", async (t) => {
  const reg = await fleet(t, PERMISSIVE());
  const pick = reg.selectNodeForRole("workhorse");
  assert.equal(pick.id, "gpu-a", "tie on slotsIdle breaks on id — same fleet, same route");
  assert.equal(pick.fallbackReason, null);
  const taken = reg.acquire("workhorse");
  assert.equal(taken.slotsIdle, 1, "acquire reserves one slot");
  assert.equal(reg.get("gpu-a").slotsIdle, 1, "reservation lands on the stored record");
});

test("exclusion + strictPin compose: pin still fails closed when the pinned node is banned", async (t) => {
  const reg = await fleet(t, {
    excludedModels: ["good-model"], strictPin: true, roleModels: { workhorse: "good-model" },
  });
  assert.equal(reg.selectNodeForRole("workhorse"), null, "banning the pinned model's only offer fails closed");
});
