/**
 * Blocks: cutting nodes of a graph out into a subpipeline ("collapse into a
 * block") and putting them back ("expand the block"). Pure: each takes the
 * pipeline JSON and returns a new one, or an error key with its parameters,
 * for `t()`.
 *
 * Collapsing keeps what the graph does:
 *
 * - ways in: the node the selection is entered at is where the block's entry
 *   leads. Entered at several nodes, the block gets a card per way in, each
 *   with `start` at its node: the same subpipeline, begun where the graph
 *   went before.
 * - ways out: one is the card's `next`. With several, the block ends at a
 *   terminal per way, named after where it led, and the card's `exits` send
 *   each to the same node as before: the card has a port per way out.
 * - no entry or terminal node in the selection (a terminal inside would end
 *   the block, not the run); a block (try, map, parallel) is taken whole,
 *   with its body.
 *
 * The block's interface is worked out from the variables, as one would by
 * hand: it takes in what its nodes read and something outside provides (or
 * nothing in the graph writes: a run variable), and gives back what its nodes
 * write and something outside reads, or that it took in and changed (a block
 * called again in a loop must see what it did the last time). A variable it
 * gives back that the graph also writes elsewhere goes in too: a child's
 * terminal returns every artifact it names, set or not, and one the block did
 * not touch must come back as it was, not empty.
 */
import { kindOf } from "./kinds.js";
import { computeRegions } from "./regions.js";

const targetsOf = (node) => kindOf(node).orderPorts(node).map((p) => p.get?.()).filter(Boolean);
const readsOf = (node) => kindOf(node).dataIns(node).flatMap((p) => (p.refs ?? []).map((r) => r.name));
const writesOf = (node) => kindOf(node).dataOuts(node).map((p) => p.variable?.name).filter(Boolean);

function uniqueKey(taken, base) {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

/** Point every order port of `node` that leads to a key of `map` at its value. */
function retarget(node, map) {
  for (const port of kindOf(node).orderPorts(node)) {
    const target = port.get?.();
    if (target && map.has(target)) port.set?.(map.get(target));
  }
}

/** Every graph of a pipeline: [key, graph], the main one with key null. */
export function graphsOf(pipeline) {
  return [[null, pipeline], ...Object.entries(pipeline.subpipelines ?? {})];
}

// ------------------------------------------------------------ collapsing

/**
 * The variables a block must be given: those some node of it reads where,
 * on some road from a way in, nothing in the block has written them yet.
 * Such a value came from before the block — or, in a loop, from the block's
 * own previous call, which a fresh child frame would have forgotten. A
 * variable written on every road before it is read is the block's own.
 *
 * Forward "surely written" analysis: what is written on every road from a
 * way in to a node, the meet over its predecessors inside the block.
 */
function readBeforeWritten(nodes, entries) {
  const ids = new Set(nodes.map((n) => n.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const writes = new Map(nodes.map((n) => [n.id, new Set(writesOf(n))]));
  const ALL = null; // "everything", before a node is reached
  const meet = (sets) => {
    let out = ALL;
    for (const set of sets) {
      if (set === ALL) continue;
      out = out === ALL ? new Set(set) : new Set([...out].filter((v) => set.has(v)));
    }
    return out;
  };

  // the bodies of blocks: what is written by the time a block goes on to its
  // `next` depends on the kind of block
  const regions = computeRegions({ nodes, entry: "" }, null);
  const regionsOf = new Map();
  for (const region of regions) {
    if (!regionsOf.has(region.ownerId)) regionsOf.set(region.ownerId, []);
    regionsOf.get(region.ownerId).push(region);
  }
  // incoming roads: from a node, or out of a block (`exit` of its owner)
  const preds = new Map(nodes.map((n) => [n.id, []]));
  for (const n of nodes) {
    for (const to of targetsOf(n)) {
      if (!ids.has(to)) continue;
      preds.get(to).push(regionsOf.has(n.id) && to === n.next ? { exit: n.id } : { node: n.id });
    }
  }

  const before = new Map(nodes.map((n) => [n.id, entries.includes(n.id) ? new Set() : ALL]));
  const after = (id) => (before.get(id) === ALL ? ALL : new Set([...before.get(id), ...writes.get(id)]));
  const ends = (region) => [...region.members].filter((m) =>
    !targetsOf(byId.get(m) ?? { type: "terminal" }).some((t) => region.members.has(t)));
  const exitOf = (ownerId) => {
    const own = after(ownerId);
    if (own === ALL) return ALL;
    const owner = byId.get(ownerId);
    if (owner.type === "map") return own; // the body runs in frames of its own
    const endSets = regionsOf.get(ownerId).flatMap((r) => ends(r).map(after));
    if (owner.type === "parallel") {
      // every branch has run to its end: what any of them wrote is written
      if (endSets.some((set) => set === ALL)) return ALL;
      return new Set([...own, ...endSets.flatMap((set) => [...set])]);
    }
    // try: the body, or one of the handlers, ran to its end
    const out = meet(endSets);
    return out === ALL ? ALL : new Set([...own, ...out]);
  };

  for (let changed = true; changed;) {
    changed = false;
    for (const n of nodes) {
      if (entries.includes(n.id)) continue;
      const m = meet(preds.get(n.id).map((p) => (p.exit ? exitOf(p.exit) : after(p.node))));
      const was = before.get(n.id);
      if (m !== ALL && (was === ALL || was.size !== m.size || [...was].some((v) => !m.has(v)))) {
        before.set(n.id, m);
        changed = true;
      }
    }
  }
  const takes = new Set();
  for (const n of nodes) {
    const known = before.get(n.id);
    if (known === ALL) continue; // never reached from a way in
    for (const v of readsOf(n)) if (!known.has(v)) takes.add(v);
  }
  return takes;
}

/** What collapsing `ids` would do, without doing it: {plan} or {error, params}. */
export function planExtract(graph, ids) {
  const present = new Set(graph.nodes.map((n) => n.id));
  const picked = new Set(ids.filter((id) => present.has(id)));
  if (!picked.size) return { error: "extract.empty", params: {} };

  // a block goes whole; a part of one without its owner cannot be cut out
  for (const region of computeRegions(graph, null)) {
    if (picked.has(region.ownerId)) for (const id of region.members) picked.add(id);
  }
  for (const region of computeRegions(graph, null)) {
    if (picked.has(region.ownerId)) continue;
    const stray = [...region.members].find((id) => picked.has(id));
    if (stray) return { error: "extract.partOfBlock", params: { node: stray, block: region.ownerId } };
  }

  const nodes = graph.nodes.filter((n) => picked.has(n.id));
  const outside = graph.nodes.filter((n) => !picked.has(n.id));
  const bad = nodes.find((n) => n.type === "entry" || n.type === "terminal");
  if (bad) return { error: bad.type === "entry" ? "extract.hasEntry" : "extract.hasTerminal", params: { node: bad.id } };

  // the ways in, in the order of the graph's nodes
  const into = new Set(outside.flatMap(targetsOf).filter((id) => picked.has(id)));
  if (graph.entry && picked.has(graph.entry)) into.add(graph.entry);
  if (!into.size) {
    // nothing leads in yet: the nodes nothing inside leads to
    const inner = new Set(nodes.flatMap(targetsOf));
    for (const n of nodes) if (!inner.has(n.id)) into.add(n.id);
  }
  if (!into.size) into.add(nodes[0].id); // a closed loop: begin anywhere
  const entries = nodes.map((n) => n.id).filter((id) => into.has(id));

  // the ways out, in the order the nodes name them
  const exits = [...new Set(nodes.flatMap(targetsOf).filter((id) => !picked.has(id)))];

  // the interface, from the variables
  const writtenOutside = new Set(outside.flatMap(writesOf));
  const writtenInside = new Set(nodes.flatMap(writesOf));
  const readOutside = new Set(outside.flatMap(readsOf));
  const takes = readBeforeWritten(nodes, entries);
  const outputs = [...writtenInside].filter((v) => readOutside.has(v) || takes.has(v)).sort();
  const inputs = [...new Set([...takes, ...outputs.filter((v) => writtenOutside.has(v))])].sort();

  return { plan: { ids: nodes.map((n) => n.id), entries, exits, inputs, outputs } };
}

/**
 * Collapse `ids` of the graph `graphKey` (null for the main one) into a new
 * subpipeline named after `name`. Returns {pipeline, nodeId, nodeIds, key} or
 * {error, params}. `nodeId` is the card for the first way in; `nodeIds` all
 * of them.
 */
export function extractSubpipeline(pipeline, graphKey, ids, name = "block") {
  const result = structuredClone(pipeline);
  result.subpipelines ??= {};
  const graph = graphKey === null ? result : result.subpipelines[graphKey];
  if (!graph) return { error: "extract.noGraph", params: {} };
  const planned = planExtract(graph, ids);
  if (planned.error) return planned;
  const { plan } = planned;
  const picked = new Set(plan.ids);

  const key = uniqueKey(new Set(Object.keys(result.subpipelines)), name);
  const moved = graph.nodes.filter((n) => picked.has(n.id));
  const taken = new Set(moved.map((n) => n.id));
  const startId = uniqueKey(taken, "start");
  taken.add(startId);
  // a terminal per way out: `done` for one, named after where it led for more
  const many = plan.exits.length > 1;
  const ends = new Map();
  for (const exit of plan.exits.length ? plan.exits : [null]) {
    const id = uniqueKey(taken, many ? exit : "done");
    taken.add(id);
    ends.set(exit, id);
  }

  // the child: an entry, the nodes, a terminal where each way out was
  const xs = moved.map((n) => n.metadata?.ui?.x ?? 0);
  const ys = moved.map((n) => n.metadata?.ui?.y ?? 0);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const children = moved.map((n) => {
    const copy = structuredClone(n);
    retarget(copy, new Map([...ends].filter(([exit]) => exit !== null)));
    return copy;
  });
  const terminals = [...ends].map(([, id]) => {
    const end = { id, type: "terminal" };
    if (plan.outputs.length) end.artifacts = [...plan.outputs];
    return end;
  });
  const [first] = plan.entries;
  result.subpipelines[key] = {
    entry: startId,
    // a block is a function: what it takes and gives back is its signature
    params: [...plan.inputs],
    returns: [...plan.outputs],
    nodes: [{ id: startId, type: "entry", next: first }, ...children, ...terminals],
  };

  // the parent: a card per way in, where the block was
  const kept = new Set(graph.nodes.filter((n) => !picked.has(n.id)).map((n) => n.id));
  const cards = plan.entries.map((entry, i) => {
    const id = uniqueKey(kept, i === 0 ? key : `${key}_${entry}`);
    kept.add(id);
    const card = {
      id,
      type: "subpipeline",
      subpipeline_id: key,
      metadata: { ui: { x: left + i * 300, y: top } },
    };
    if (entry !== first) card.start = entry;
    if (plan.inputs.length) card.inputs = Object.fromEntries(plan.inputs.map((v) => [v, v]));
    if (plan.outputs.length) card.artifact_outputs = Object.fromEntries(plan.outputs.map((v) => [v, v]));
    if (many) card.exits = Object.fromEntries([...ends].map(([exit, end]) => [end, exit]));
    else card.next = plan.exits[0] ?? null;
    return card;
  });
  const cardOf = new Map(plan.entries.map((entry, i) => [entry, cards[i].id]));
  graph.nodes = graph.nodes.filter((n) => !picked.has(n.id));
  for (const node of graph.nodes) retarget(node, cardOf);
  if (cardOf.has(graph.entry)) graph.entry = cardOf.get(graph.entry);
  graph.nodes.push(...cards);
  return { pipeline: result, nodeId: cards[0].id, nodeIds: cards.map((c) => c.id), key };
}

// ------------------------------------------------------------- signature

/**
 * A subpipeline seen as a function: {params, returns, defaults, declared}.
 * `params` and `returns` are its own when it declares them; otherwise they
 * are worked out as for a block cut out of a graph: what it reads before
 * writing, and what every terminal of it returns. `defaults` are the
 * parameters its entry gives a value (optional in a call).
 */
export function signatureOf(pipeline, key) {
  const sub = pipeline?.subpipelines?.[key];
  if (!sub) return null;
  const nodes = sub.nodes ?? [];
  const entry = nodes.find((n) => n.type === "entry" && (n.id === sub.entry || !sub.entry));
  const defaults = Object.keys(entry?.variables ?? {}).map((k) => k.replace(/\.\$$/, ""));
  const declared = Array.isArray(sub.params) || Array.isArray(sub.returns);
  let params = Array.isArray(sub.params) ? sub.params : null;
  let returns = Array.isArray(sub.returns) ? sub.returns : null;
  if (!params) {
    const body = nodes.filter((n) => n.type !== "entry");
    const starts = entry?.next ? [entry.next] : body.slice(0, 1).map((n) => n.id);
    params = [...readBeforeWritten(body, starts)].filter((v) => !defaults.includes(v)).sort();
  }
  if (!returns) {
    const ends = nodes.filter((n) => n.type === "terminal").map((n) => n.artifacts ?? []);
    returns = ends.length ? ends.reduce((a, b) => a.filter((v) => b.includes(v))) : [];
  }
  return { params, returns, defaults, declared };
}

// ------------------------------------------------------------- expanding

/** The cards in a graph that call subpipeline `key`. */
function callersIn(graph, key) {
  return (graph.nodes ?? []).filter((n) => n.type === "subpipeline" && n.subpipeline_id === key);
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const renames = (map) => Object.entries(map ?? {}).some(([a, b]) => a !== b);

/**
 * Put a block back: the nodes of the subpipeline that the card `callId`
 * calls take the place of every card calling it in that graph; the
 * subpipeline is removed when nothing calls it any more. Returns
 * {pipeline, ids} (the ids of the nodes put back) or {error, params}.
 *
 * Refused when the graph would no longer do the same: the card renames
 * variables on the way in or out, keeps the result, or the cards calling it
 * there differ in what they pass or where they go.
 */
export function inlineSubpipeline(pipeline, graphKey, callId) {
  const result = structuredClone(pipeline);
  const graph = graphKey === null ? result : result.subpipelines?.[graphKey];
  const call = graph?.nodes?.find((n) => n.id === callId);
  if (!call || call.type !== "subpipeline") return { error: "inline.notBlock", params: { node: callId } };
  const key = call.subpipeline_id;
  const sub = result.subpipelines?.[key];
  if (!sub) return { error: "inline.notBlock", params: { node: callId } };
  if (key === graphKey) return { error: "inline.recursive", params: { id: key } };

  const cards = callersIn(graph, key);
  for (const card of cards) {
    if (renames(card.inputs) || renames(card.artifact_outputs)) return { error: "inline.renames", params: { node: card.id } };
    if (card.result_output) return { error: "inline.result", params: { node: card.id } };
    if (!same(card.exits, call.exits) || (card.next ?? null) !== (call.next ?? null)
        || !same(card.inputs, call.inputs) || !same(card.artifact_outputs, call.artifact_outputs)) {
      return { error: "inline.differ", params: { node: card.id, other: call.id } };
    }
  }

  const entry = (sub.nodes ?? []).find((n) => n.type === "entry" && (n.id === sub.entry || !sub.entry));
  if (entry && Object.keys(entry.variables ?? {}).length) {
    return { error: "inline.variables", params: { id: key } };
  }
  const body = (sub.nodes ?? []).filter((n) => n.type !== "entry" && n.type !== "terminal");
  const terminals = new Set((sub.nodes ?? []).filter((n) => n.type === "terminal").map((n) => n.id));

  // ids: kept where free, renamed where the graph has them already
  const kept = new Set(graph.nodes.filter((n) => !cards.includes(n)).map((n) => n.id));
  const rename = new Map();
  for (const node of body) {
    const id = uniqueKey(kept, node.id);
    kept.add(id);
    rename.set(node.id, id);
  }
  // a road to a terminal goes where the card sent that ending
  for (const end of terminals) rename.set(end, call.exits?.[end] ?? call.next ?? null);

  const anchor = call.metadata?.ui ?? { x: 0, y: 0 };
  const copies = body.map((node) => {
    const copy = structuredClone(node);
    copy.id = rename.get(node.id);
    for (const port of kindOf(copy).orderPorts(copy)) {
      const target = port.get?.();
      if (!target || !rename.has(target)) continue;
      const to = rename.get(target);
      if (to) port.set?.(to);
      else port.removeItem ? port.removeItem() : port.set?.(null);
    }
    const ui = node.metadata?.ui;
    copy.metadata = { ...(copy.metadata ?? {}), ui: { x: anchor.x + (ui?.x ?? 0), y: anchor.y + (ui?.y ?? 0) } };
    return copy;
  });

  // the roads into each card go to where it began
  const startOf = new Map(cards.map((card) => [card.id, rename.get(card.start ?? entry?.next) ?? null]));
  graph.nodes = graph.nodes.filter((n) => !cards.includes(n));
  for (const node of graph.nodes) {
    for (const port of kindOf(node).orderPorts(node)) {
      const target = port.get?.();
      if (!target || !startOf.has(target)) continue;
      const to = startOf.get(target);
      if (to) port.set?.(to);
      else port.removeItem ? port.removeItem() : port.set?.(null);
    }
  }
  if (startOf.has(graph.entry)) graph.entry = startOf.get(graph.entry) ?? "";
  graph.nodes.push(...copies);

  const stillCalled = graphsOf(result).some(([, g]) => callersIn(g, key).length);
  if (!stillCalled) delete result.subpipelines[key];
  return { pipeline: result, ids: copies.map((c) => c.id), removed: !stillCalled };
}

// -------------------------------------------------------------- renaming

/**
 * Rename subpipeline `from` to `to`: the key, every card calling it, and the
 * cards named after the block are renamed with it. Returns {pipeline} or
 * {error, params}.
 */
export function renameSubpipeline(pipeline, from, to) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(to ?? "")) return { error: "extract.badName", params: {} };
  if (from === to) return { pipeline };
  if (!pipeline.subpipelines?.[from]) return { error: "inline.notBlock", params: { node: from } };
  if (pipeline.subpipelines[to]) return { error: "graph.add.taken", params: {} };
  const result = structuredClone(pipeline);
  const subs = {};
  for (const [key, graph] of Object.entries(result.subpipelines)) subs[key === from ? to : key] = graph;
  result.subpipelines = subs;
  for (const [, graph] of graphsOf(result)) {
    for (const card of callersIn(graph, from)) {
      card.subpipeline_id = to;
      // a card named after the block (`act`, or `act_options` for a second
      // way in) is renamed with it
      const id = card.id === from ? to : card.id.startsWith(`${from}_`) ? to + card.id.slice(from.length) : null;
      if (!id || (graph.nodes ?? []).some((n) => n.id === id)) continue;
      const was = card.id;
      card.id = id;
      for (const node of graph.nodes) retarget(node, new Map([[was, id]]));
      if (graph.entry === was) graph.entry = id;
    }
  }
  return { pipeline: result };
}
