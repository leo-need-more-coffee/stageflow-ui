/**
 * "Collapse into a block": selected nodes become a subpipeline with the
 * interface worked out from the variables, and the cut keeps what the graph
 * does or is refused.
 *
 * Run: node tests/extract.mjs
 */
import "./_catalog.mjs";
import { extractSubpipeline, inlineSubpipeline, planExtract, renameSubpipeline } from "../src/core/extract.js";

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

const stage = (id, next, args = {}, outputs = {}) => ({
  id, type: "stage", stage: "Echo", arguments: { vars: args }, outputs, next,
});

// start -> load -> think -> answer -> say -> end ; answer reads `facts` from think
const pipeline = () => ({
  entry: "start",
  nodes: [
    { id: "start", type: "entry", variables: { question: "" }, next: "load" },
    stage("load", "think", { q: "question" }, { value: "facts" }),
    stage("think", "answer", { facts: "facts" }, { value: "plan" }),
    stage("answer", "say", { plan: "plan", q: "question" }, { value: "reply" }),
    stage("say", "end", { text: "reply" }),
    { id: "end", type: "terminal", artifacts: ["reply"] },
  ],
  subpipelines: {},
});

const done = extractSubpipeline(pipeline(), null, ["think", "answer"], "respond");
check("the new subpipeline is named as asked", done.key, "respond");
const call = done.pipeline.nodes.find((n) => n.id === done.nodeId);
check("one node calls it, where the edges into the block land", call,
  { id: "respond", type: "subpipeline", subpipeline_id: "respond",
    metadata: call.metadata, inputs: { facts: "facts", question: "question" },
    artifact_outputs: { reply: "reply" }, next: "say" });
check("the edge into the block goes to the call",
  done.pipeline.nodes.find((n) => n.id === "load").next, "respond");
check("the nodes left the main graph",
  done.pipeline.nodes.map((n) => n.id), ["start", "load", "say", "end", "respond"]);
const sub = done.pipeline.subpipelines.respond;
check("the child: an entry, the nodes, a terminal returning the outputs (laid out by the model)",
  sub.nodes.map((n) => [n.id, n.type, n.next ?? null]),
  [["start", "entry", "think"], ["think", "stage", "answer"], ["answer", "stage", "done"],
   ["done", "terminal", null]]);
check("the terminal returns what the outside reads", sub.nodes.at(-1).artifacts, ["reply"]);
check("`plan` stays inside: written and read only there", "plan" in (call.inputs ?? {}), false);
check("the original is not changed", pipeline().nodes.length, 6);

// the main graph's entry itself
const fromEntry = extractSubpipeline(
  { entry: "a", nodes: [stage("a", "b"), stage("b", null)], subpipelines: {} }, null, ["a"], "first");
check("a block at the start of a graph takes over its entry", fromEntry.pipeline.entry, "first");

// names are not reused
const twice = extractSubpipeline(done.pipeline, null, ["load"], "respond");
check("a taken name gets a number", twice.key, "respond_2");

// inside a subpipeline: blocks nest
const nested = extractSubpipeline(done.pipeline, "respond", ["answer"], "inner");
check("collapsing inside a subpipeline adds another one",
  Object.keys(nested.pipeline.subpipelines).sort(), ["inner", "respond"]);
check("and the subpipeline now calls it",
  nested.pipeline.subpipelines.respond.nodes.map((n) => n.type),
  ["entry", "stage", "terminal", "subpipeline"]);

// --------------------------------------------------------- refusals

const graph = pipeline();
// two ways in: a card per way in, the second starting at its node
const jumpy = { ...pipeline(), nodes: [...pipeline().nodes, { id: "jump", type: "condition", condition: "true",
  then: "answer", else: "say" }] };
jumpy.nodes[0].next = "jump";
const twoIn = extractSubpipeline(jumpy, null, ["think", "answer"], "respond");
check("two ways in make two cards", twoIn.nodeIds, ["respond", "respond_answer"]);
const second = twoIn.pipeline.nodes.find((n) => n.id === "respond_answer");
check("the second begins where the graph went in", second.start, "answer");
check("the first has no start: the block's entry leads there",
  "start" in twoIn.pipeline.nodes.find((n) => n.id === "respond"), false);
check("the roads in go to their cards",
  [twoIn.pipeline.nodes.find((n) => n.id === "load").next, twoIn.pipeline.nodes.find((n) => n.id === "jump").then],
  ["respond", "respond_answer"]);
const branching = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", next: "c" },
    { id: "c", type: "condition", condition: "vars.x", then: "a", else: "b" },
    stage("a", null), stage("b", null),
  ],
};
const split = extractSubpipeline({ ...branching, subpipelines: {} }, null, ["c"], "pick");
check("two ways out: a terminal per way, named after where it led",
  split.pipeline.subpipelines.pick.nodes.filter((n) => n.type === "terminal").map((n) => n.id), ["a", "b"]);
check("the condition leads to them",
  split.pipeline.subpipelines.pick.nodes.find((n) => n.id === "c"),
  { id: "c", type: "condition", condition: "vars.x", then: "a", else: "b" });
const callPick = split.pipeline.nodes.find((n) => n.id === "pick");
check("the card's exits take the roads the graph took, no switch",
  [callPick.exits, callPick.next ?? null, split.pipeline.nodes.some((n) => n.type === "switch")],
  [{ a: "a", b: "b" }, null, false]);
check("both roads taken in, there is no way out", planExtract(branching, ["c", "a", "b"]).plan.exits, []);
check("ids no longer in the graph are nothing to collapse",
  planExtract(graph, ["gone"]).error, "extract.empty");
check("an entry node stays", planExtract(graph, ["start", "load"]).error, "extract.hasEntry");
check("a terminal stays", planExtract(graph, ["say", "end"]).error, "extract.hasTerminal");

const tryGraph = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", next: "t" },
    { id: "t", type: "try", body: "x", next: "end", except: [{ error_equals: ["*"], next: "end" }] },
    stage("x", null),
    { id: "end", type: "terminal" },
  ],
};
check("a part of a block without its owner is refused",
  planExtract(tryGraph, ["x"]), { error: "extract.partOfBlock", params: { node: "x", block: "t" } });
check("the owner brings its body along", planExtract(tryGraph, ["t"]).plan.ids, ["t", "x"]);

// a counter the block takes and changes comes back, for the next time round
const loop = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", variables: { n: 0 }, next: "inc" },
    stage("inc", "again", { n: "n" }, { value: "n" }),
    { id: "again", type: "condition", condition: "true", then: "inc", else: "end" },
    { id: "end", type: "terminal" },
  ],
};
check("what a block takes and changes goes back", planExtract(loop, ["inc"]).plan.outputs, ["n"]);

// a value the block reads before writing it, written later in the same block:
// in a loop it comes from the previous call, so it goes in and back
const carried = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", next: "use" },
    stage("use", "make", { last: "memo" }),
    stage("make", "again", {}, { value: "memo" }),
    { id: "again", type: "condition", condition: "true", then: "use", else: "end" },
    { id: "end", type: "terminal" },
  ],
};
const memo = planExtract(carried, ["use", "make"]).plan;
check("read before written in the block: taken in and given back", [memo.inputs, memo.outputs], [["memo"], ["memo"]]);
const local = planExtract(carried, ["make"]).plan;
check("written and never read before: the block's own", [local.inputs, local.outputs], [[], ["memo"]]);
const ownTemp = planExtract(pipeline(), ["think", "answer"]).plan;
check("a temporary written before every read stays inside", ownTemp.inputs.includes("plan"), false);

// what parallel branches write is written by the time the block goes on
const fan = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", next: "p" },
    { id: "p", type: "parallel", branches: [{ id: "a", entry: "left" }], next: "use" },
    stage("left", null, {}, { value: "found" }),
    stage("use", "end", { what: "found" }),
    { id: "end", type: "terminal" },
  ],
};
check("a value the branches write is the block's own", planExtract(fan, ["p", "use"]).plan.inputs, []);

// an output that the graph also writes elsewhere goes in too
const overwrite = {
  entry: "s",
  nodes: [
    { id: "s", type: "entry", variables: { reply: "" }, next: "c" },
    { id: "c", type: "condition", condition: "vars.x", then: "w", else: "say" },
    stage("w", "say", {}, { value: "reply" }),
    stage("say", null, { text: "reply" }),
  ],
};
const kept = planExtract(overwrite, ["c", "w"]).plan;
check("a value the block may leave alone is passed in and back",
  [kept.inputs, kept.outputs], [["reply", "x"], ["reply"]]);

// ----------------------------------------------------------- expanding

const back = inlineSubpipeline(done.pipeline, null, "respond");
check("expanding puts the nodes back where the card was",
  back.pipeline.nodes.map((n) => [n.id, n.next ?? null]).sort(),
  pipeline().nodes.map((n) => [n.id, n.next ?? null]).sort());
check("and the block no one calls is gone", back.pipeline.subpipelines, {});

const splitBack = inlineSubpipeline(split.pipeline, null, "pick");
check("a block with ways out expands to the same roads",
  splitBack.pipeline.nodes.find((n) => n.id === "c"),
  { ...branching.nodes[1], metadata: splitBack.pipeline.nodes.find((n) => n.id === "c").metadata });

const twoBack = inlineSubpipeline(twoIn.pipeline, null, "respond_answer");
check("a block with two cards expands both at once",
  [twoBack.pipeline.nodes.find((n) => n.id === "load").next, twoBack.pipeline.nodes.find((n) => n.id === "jump").then,
   twoBack.pipeline.nodes.filter((n) => n.type === "subpipeline").length],
  ["think", "answer", 0]);

const renamed = structuredClone(done.pipeline);
renamed.nodes.find((n) => n.id === "respond").inputs = { f: "facts" };
check("a card that renames variables is not expanded",
  inlineSubpipeline(renamed, null, "respond").error, "inline.renames");

// ----------------------------------------------------------- renaming

const moved = renameSubpipeline(twoIn.pipeline, "respond", "reply_block");
check("renaming moves the key", Object.keys(moved.pipeline.subpipelines), ["reply_block"]);
check("every card follows, the one named like it too",
  moved.pipeline.nodes.filter((n) => n.type === "subpipeline").map((n) => [n.id, n.subpipeline_id]),
  [["reply_block", "reply_block"], ["reply_block_answer", "reply_block"]]);
check("and the roads into it", moved.pipeline.nodes.find((n) => n.id === "load").next, "reply_block");
check("a taken name is refused", renameSubpipeline(twoBack.pipeline ?? done.pipeline, "respond", "respond").error ?? "same", "same");
check("a bad name is refused", renameSubpipeline(done.pipeline, "respond", "1x").error, "extract.badName");

if (failed) {
  console.error(`extract: ${failed} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`extract: ${checks} checks, a block is cut out keeping what the graph does`);
