/**
 * A block on a cycle keeps its body, as in the core: the walk from the
 * block's `next` stops at the block instead of going round into the body.
 *
 * Run: node tests/regions_cycle.mjs
 */
import "./_catalog.mjs";
import { kindOf } from "../src/core/kinds.js";
import { computeRegions } from "../src/core/regions.js";

let failed = 0;
let checks = 0;
function check(what, actual, expected) {
  checks++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failed++;
    console.error(`✗ ${what}\n    expected: ${e}\n    actual:   ${a}`);
  }
}

const env = { stages: { get: () => null, loaded: false, names: () => [] } };
const graph = (cyclic, inBody = { id: "copy", type: "stage", stage: "X", next: null }) => ({
  entry: "s",
  nodes: [
    { id: "s", type: "entry", next: "loop" },
    { id: "loop", type: "map", items: "vars.items", body: inBody.id, next: "again" },
    inBody,
    { id: "again", type: "condition", condition: "vars.n < 2", then: cyclic ? "loop" : "end", else: "end" },
    { id: "end", type: "terminal" },
  ],
  subpipelines: {},
});

for (const cyclic of [false, true]) {
  check(`the map's body, cyclic=${cyclic}`,
    computeRegions(graph(cyclic), null).map((r) => [...r.members]), [["copy"]]);
}
const wait = { id: "w", type: "wait", input: "x", next: null };
const g = graph(true, wait);
check("a wait in the body of a map on a cycle is still refused",
  kindOf(wait).validate(wait, g, g, env),
  ["a wait cannot be inside the map node 'loop': the state of a block is not saved"]);

if (failed) {
  console.error(`regions in cycles: ${failed} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`regions in cycles: ${checks} checks, a block on a cycle keeps its body`);
