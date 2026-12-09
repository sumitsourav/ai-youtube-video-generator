// Graph layering for flow scenes: a port of layer_nodes() in
// app/services/coded/scenes.py, so a diagram is arranged the same way by both
// renderers.

/** Assign each node a row: its longest distance from a source, with back edges
 * (cycles, such as a response returning to the client) ignored so they don't
 * push everything downward forever. Returns { layer, back } where `back` is
 * the set of "a|b" keys for edges that close a cycle. */
export function layerNodes(ids, edges) {
  const adj = new Map(ids.map((id) => [id, []]));
  for (const [a, b] of edges) {
    if (adj.has(a) && adj.has(b)) adj.get(a).push(b);
  }

  const state = new Map();
  const back = new Set();
  const visit = (u) => {
    state.set(u, 1);
    for (const v of adj.get(u)) {
      if (state.get(v) === 1) back.add(`${u}|${v}`);
      else if (!state.has(v)) visit(v);
    }
    state.set(u, 2);
  };
  for (const id of ids) if (!state.has(id)) visit(id);

  const layer = Object.fromEntries(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass += 1) {
    let changed = false;
    for (const [a, b] of edges) {
      if (back.has(`${a}|${b}`) || !(a in layer) || !(b in layer)) continue;
      if (layer[b] < layer[a] + 1) { layer[b] = layer[a] + 1; changed = true; }
    }
    if (!changed) break;
  }
  return { layer, back };
}
