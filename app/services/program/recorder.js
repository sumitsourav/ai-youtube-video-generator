// Runs inside QuickJS (no network, no files, no DOM - just this script and the
// model's code). The model's code builds a scene through the small `s` kit
// below; this records what it built and how it moves, sampled over time, as
// plain data the browser plays back. The browser never runs the model's code.
//
// Injected before this file by program_bake.py: __LISTS = {roles, hats, expr,
// arms, modes, times, places}.
(function () {
  'use strict';
  const g = globalThis;
  const L = g.__LISTS;

  // deterministic randomness, so a bake is repeatable
  let seed = 1;
  Math.random = function () {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  g.Date = undefined;

  // small helpers the programs can use
  g.clamp = function (v, lo, hi) { return Math.max(lo === undefined ? 0 : lo, Math.min(hi === undefined ? 1 : hi, v)); };
  g.lerp = function (a, b, k) { return a + (b - a) * k; };
  g.smooth = function (k) { k = g.clamp(k); return k * k * (3 - 2 * k); };
  g.ramp = function (t, from, to) { return g.clamp((t - from) / Math.max(0.001, to - from)); };
  g.wobble = function (t, speed, amount) { return Math.sin(t * (speed || 3)) * (amount === undefined ? 0.1 : amount); };

  const MAX_NODES = 150;
  const HEX = /^#[0-9a-fA-F]{6}$/;

  const SHAPES = {
    box: [['w', 1], ['h', 1], ['d', 1]],
    ball: [['r', 0.5]],
    cyl: [['rt', 0.5], ['rb', 0.5], ['h', 1]],
    cone: [['r', 0.5], ['h', 1]],
    prism: [['w', 1], ['h', 1], ['d', 1]],
  };
  const PROPS = {
    house: [['w', 4.5], ['h', 4], ['d', 4.2], ['wall', '#f2d9b0'], ['roof', '#b5503a']],
    tree: [['h', 4], ['leaf', '#4fae5a'], ['trunk', '#7a5230']],
    pine: [['h', 5], ['leaf', '#2f8a55']],
    fence: [['len', 6], ['color', '#e8d3a8']],
    lamp: [['color', '#ffe08a']],
    rock: [['r', 0.8], ['color', '#9aa0a6']],
    crate: [['s', 1], ['color', '#b98a52']],
    barrel: [['color', '#8a5a30']],
    table: [['w', 3], ['color', '#a8743a']],
    banner: [['color', '#c0353a'], ['w', 1], ['h', 2.4]],
    bush: [['r', 0.9], ['color', '#4a9e50']],
    hay: [],
    signpost: [],
    cloud: [['s', 1]],
    dam: [['w', 16], ['h', 6], ['d', 3], ['color', '#b8b2a4']],
    bridge: [['len', 14], ['h', 3], ['color', '#9a8a7a']],
    tower: [['h', 9], ['color', '#a79d8d']],
    lighthouse: [['h', 10], ['color', '#f4f1ea']],
    rocket: [['h', 6], ['color', '#e8e8f0']],
    computer: [['s', 1], ['color', '#3a3f4a']],
    server: [['h', 2.8], ['color', '#3a3f4a']],
    car: [['color', '#c0353a']],
    boat: [['color', '#c0533a']],
    windmill: [['h', 8], ['color', '#e8e2d0']],
    tent: [['color', '#d9a03c']],
    building: [['w', 4], ['h', 10], ['color', '#8aa0b8']],
    road: [['len', 24], ['color', '#4a4d55']],
    water: [['w', 12], ['d', 8], ['color', '#4aa8e8']],
    mountain: [['h', 12], ['w', 14], ['color', '#8a8f98']],
    flowers: [['n', 10], ['color', '#f27aa8']],
    pipe: [['len', 6], ['color', '#8a8f98']],
    fire: [['s', 1]],
    chip: [['s', 1], ['color', '#2f6a4a']],
  };

  const DEFAULTS = {
    x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
    visible: true, color: null, glow: 0, opacity: 1, expr: 'neutral', arm: null, mode: 'stand',
  };
  const NUMERIC = ['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz', 'glow', 'opacity'];
  const FIELDS = Object.keys(DEFAULTS);
  const CAM_DEFAULT = { x: 0, y: 3, z: 14, tx: 0, ty: 1.5, tz: 0, roll: 0, fov: 36 };

  function fail(msg) { throw new Error(msg); }

  const NAMES = {
    red: '#d94040', green: '#3fa04a', blue: '#3b72d9', white: '#f5f5f5', black: '#222222', gray: '#888888', grey: '#888888',
    yellow: '#f2d035', orange: '#f08a2c', purple: '#8a5ac9', brown: '#7a5230', pink: '#f27aa8', cyan: '#35c8d9',
    silver: '#c0c4cc', gold: '#e0b030', lime: '#8ad935', navy: '#223a7a', teal: '#2a9a9a', maroon: '#7a2030', beige: '#e8d8b0',
  };
  // "#abc", "red" and "#AABBCC" are all fine; anything else is not a colour
  function norm(c) {
    if (typeof c !== 'string') return null;
    c = c.trim().toLowerCase();
    if (NAMES[c]) return NAMES[c];
    if (/^#[0-9a-f]{3}$/.test(c)) return '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    return HEX.test(c) ? c : null;
  }

  // Forgiving about sizes and colours: a model that writes {h: 0} or a
  // misspelt colour still gets a scene (noted in warnings) instead of a failure.
  let softWarnings = [];
  function soft(msg) { if (softWarnings.length < 5) softWarnings.push(msg); }

  function canon(spec, opts, what) {
    opts = opts || {};
    if (typeof opts !== 'object') fail(what + ': options must be an object like {w: 2, h: 3}');
    return spec.map(([name, def]) => {
      let v = opts[name] === undefined || opts[name] === null ? def : opts[name];
      if (typeof def === 'number') {
        if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) v = Number(v);
        if (typeof v !== 'number' || !isFinite(v)) { soft(what + ': "' + name + '" was not a number, using ' + def); return def; }
        if (v < 0.01) { soft(what + ': "' + name + '" raised to 0.01'); return 0.01; }
        if (v > 200) { soft(what + ': "' + name + '" lowered to 200'); return 200; }
        return v;
      }
      const col = norm(v);
      if (!col) { soft(what + ': "' + name + '" is not a colour (' + JSON.stringify(v) + '), using ' + def); return norm(def) || '#888888'; }
      return col;
    });
  }

  class Node {
    constructor(id, kind, sub, args) {
      this.id = id; this.kind = kind; this.sub = sub; this.args = args; this.parent = null; this.children = [];
      Object.assign(this, DEFAULTS);
    }
    at(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    turn(ry) { this.ry = ry; return this; }
    scale(sx, sy, sz) { this.sx = sx; this.sy = sy === undefined ? sx : sy; this.sz = sz === undefined ? sx : sz; return this; }
    tint(color) { this.color = color; return this; }
    add() {
      const list = [];
      for (const a of arguments) { if (Array.isArray(a)) list.push(...a); else list.push(a); }
      for (const c of list) {
        if (!(c instanceof Node)) fail('add(): expected a node made by s.shape, s.prop, s.actor, s.label or s.group');
        if (c === this) fail('add(): a node cannot contain itself');
        c.parent = this.id;
        this.children.push(c);
      }
      return this;
    }
  }

  g.__bake = function (duration, fps) {
    if (typeof g.scene !== 'function') fail('define a function named scene(s) that builds the scene and returns an update(t) function');
    const nodes = [];
    const warnings = softWarnings = [];
    const cam = Object.assign({}, CAM_DEFAULT);
    cam.set = function (x, y, z, tx, ty, tz) { cam.x = x; cam.y = y; cam.z = z; cam.tx = tx; cam.ty = ty; cam.tz = tz; return cam; };
    let place = 'meadow';
    let groundColor = null, skyColors = null, backdropSpec = null;

    // ---- framing: s.cam.shot(target, size, opts) --------------------------------
    // The model says WHAT to look at and how big; the camera distance comes from
    // the subject's real size, so a shot can't be buried inside a wall or lost
    // in empty space. Bounds ignore rotation (good enough for framing).
    const parentOf = (n) => (n.parent ? nodes[Number(n.parent.slice(1))] : null);
    function worldOf(n) {
      let x = n.x, y = n.y, z = n.z, p = parentOf(n);
      while (p) { x = x * p.sx + p.x; y = y * p.sy + p.y; z = z * p.sz + p.z; p = parentOf(p); }
      return [x, y, z];
    }
    function ownSize(n) {
      const a = n.args;
      if (n.kind === 'shape') {
        if (n.sub === 'ball') return [2 * a[0], 2 * a[0], 2 * a[0], 0];
        if (n.sub === 'cyl') { const r = Math.max(a[0], a[1]); return [2 * r, a[2], 2 * r, 0]; }
        if (n.sub === 'cone') return [2 * a[0], a[1], 2 * a[0], 0];
        return [a[0], a[1], a[2], 0];
      }
      if (n.kind === 'actor') return [1.0, 2.3, 0.8, 1.15];
      if (n.kind === 'prop') {
        if (n.sub === 'house') return [a[0], a[1], a[2], a[1] / 2];
        if (n.sub === 'tree' || n.sub === 'pine') return [a[0] * 0.55, a[0], a[0] * 0.55, a[0] / 2];
        if (n.sub === 'fence') return [a[0], 1.1, 0.3, 0.55];
        if (n.sub === 'crate') return [a[0], a[0], a[0], a[0] / 2];
        if (n.sub === 'table') return [a[0], 1.1, a[0] * 0.6, 0.55];
        if (n.sub === 'banner') return [a[1], a[2], 0.2, a[2] / 2];
        if (n.sub === 'rock') return [2 * a[0], 2 * a[0], 2 * a[0], a[0] * 0.8];
        if (n.sub === 'dam') return [a[0], a[1] + 0.6, a[2] * 4.5, (a[1] + 0.6) / 2];
        if (n.sub === 'bridge') return [a[0], a[1] * 1.3 + 1, 3.4, (a[1] * 1.3 + 1) / 2];
        if (n.sub === 'tower') return [a[0] * 0.45, a[0] * 1.2, a[0] * 0.45, a[0] * 0.6];
        if (n.sub === 'lighthouse') return [a[0] * 0.35, a[0] * 1.1, a[0] * 0.35, a[0] * 0.55];
        if (n.sub === 'rocket') return [a[0] * 0.35, a[0], a[0] * 0.35, a[0] / 2];
        if (n.sub === 'computer') return [2.2 * a[0], 2 * a[0], 1.3 * a[0], a[0]];
        if (n.sub === 'server') return [1.1, a[0], 0.95, a[0] / 2];
        if (n.sub === 'car') return [4.2, 1.8, 2, 0.9];
        if (n.sub === 'boat') return [5, 3.2, 1.9, 1.6];
        if (n.sub === 'windmill') return [a[0] * 0.8, a[0] * 1.05, a[0] * 0.5, a[0] * 0.52];
        if (n.sub === 'tent') return [3.2, 2.6, 3, 1.3];
        if (n.sub === 'building') return [a[0], a[1] + 2, a[0], (a[1] + 2) / 2];
        if (n.sub === 'road') return [a[0], 0.1, 5, 0.05];
        if (n.sub === 'water') return [a[0], 0.3, a[1], 0.15];
        if (n.sub === 'mountain') return [a[1], a[0], a[1], a[0] / 2];
        if (n.sub === 'flowers') return [3, 0.6, 3, 0.3];
        if (n.sub === 'pipe') return [a[0], 1.4, 1, 0.7];
        if (n.sub === 'fire') return [1.4 * a[0], 1.9 * a[0], 1.4 * a[0], 0.95 * a[0]];
        if (n.sub === 'chip') return [2.1 * a[0], 0.4 * a[0], 2.1 * a[0], 0.2 * a[0]];
        if (n.sub === 'bush') return [2 * a[0], 1.6 * a[0], 2 * a[0], a[0] * 0.8];
        return [1.4, 1.6, 1.4, 0.8];
      }
      return [1, 1, 0.2, 0];
    }
    function boundsOf(n) {
      if (n.kind === 'group') {
        const kids = n.children.filter((c) => c.visible !== false);
        if (!kids.length) { const w = worldOf(n); return { lo: w.slice(), hi: w.slice() }; }
        const bs = kids.map(boundsOf);
        return { lo: [0, 1, 2].map((i) => Math.min(...bs.map((b) => b.lo[i]))), hi: [0, 1, 2].map((i) => Math.max(...bs.map((b) => b.hi[i]))) };
      }
      const [w, h, d, lift] = ownSize(n);
      const p = worldOf(n), cy = p[1] + lift * Math.abs(n.sy);
      const hx = (w * Math.abs(n.sx)) / 2, hy = (h * Math.abs(n.sy)) / 2, hz = (d * Math.abs(n.sz)) / 2;
      return { lo: [p[0] - hx, cy - hy, p[2] - hz], hi: [p[0] + hx, cy + hy, p[2] + hz] };
    }
    cam.shot = function (target, size, opts) {
      opts = opts || {};
      const list = (Array.isArray(target) ? target : [target]).filter((n) => n instanceof Node);
      if (!list.length) fail('s.cam.shot(target, size): target must be a node made by s.shape, s.prop, s.actor, s.label or s.group');
      // A shot of a big thing with nobody in it is a blank wall: wides and fulls
      // bring the nearest character into frame, for scale and a subject.
      if ((size === 'wide' || size === 'full') && !list.some((n) => n.kind === 'actor')) {
        const b0 = list.map(boundsOf);
        const mx = (Math.min(...b0.map((b) => b.lo[0])) + Math.max(...b0.map((b) => b.hi[0]))) / 2;
        const mz = (Math.min(...b0.map((b) => b.lo[2])) + Math.max(...b0.map((b) => b.hi[2]))) / 2;
        const near = nodes.filter((n) => n.kind === 'actor' && n.visible !== false)
          .map((n) => ({ n: n, d: Math.hypot(worldOf(n)[0] - mx, worldOf(n)[2] - mz) })).sort((p, q) => p.d - q.d).slice(0, 2);
        near.filter((x) => x.d < 22).forEach((x) => list.push(x.n));
      }
      const bs = list.map(boundsOf);
      const lo = [0, 1, 2].map((i) => Math.min(...bs.map((b) => b.lo[i])));
      const hi = [0, 1, 2].map((i) => Math.max(...bs.map((b) => b.hi[i])));
      const w = Math.max(hi[0] - lo[0], hi[2] - lo[2]), h = hi[1] - lo[1];
      const person = list.length === 1 && list[0].kind === 'actor';
      const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
      let fy = (lo[1] + hi[1]) / 2, extH, extW;
      const kind = ['close', 'medium', 'wide', 'full'].indexOf(size) === -1 ? 'medium' : size;
      if (kind === 'close') { if (person) fy = hi[1] - 0.45; extH = person ? 1.5 : Math.min(h, 2.6) * 1.15; extW = Math.min(w, 3) * 1.1; }
      else if (kind === 'medium') { if (person) fy = lo[1] + 1.25; extH = person ? 3.0 : Math.min(h * 1.2, 5.5); extW = Math.min(w, 6) * 1.1; }
      else if (kind === 'wide') { extH = Math.min(Math.max(h * 1.35, 6), 9); extW = Math.min(Math.max(w * 1.25, 7), 13); fy = lo[1] + extH * 0.42; }   // a wide favours the people: a huge object is shown in part, 'full' fits all of it
      else { extH = h * 1.25 + 0.5; extW = w * 1.15 + 0.5; }
      const zoom = typeof opts.zoom === 'number' && opts.zoom > 0.2 ? opts.zoom : 1;
      const dist = Math.max(3.2, Math.min(55, Math.max(extH * 2.8, extW / 0.33) / zoom));
      const az = typeof opts.angle === 'number' ? opts.angle : 0;
      const el = typeof opts.elev === 'number' ? Math.max(-0.2, Math.min(0.9, opts.elev)) : (kind === 'wide' ? 0.2 : 0.08);
      cam.set(cx + dist * Math.sin(az) * Math.cos(el), Math.max(0.7, fy + dist * Math.sin(el)), cz + dist * Math.cos(az) * Math.cos(el), cx, fy, cz);
      if (typeof opts.fov === 'number') cam.fov = opts.fov;
      return cam;
    };

    function make(kind, sub, args) {
      if (nodes.length >= MAX_NODES) fail('too many objects (max ' + MAX_NODES + '): reuse shapes or group them');
      const n = new Node('n' + nodes.length, kind, sub, args);
      nodes.push(n);
      return n;
    }
    const s = {
      duration: duration,
      cam: cam,
      time: 'day',
      place: function (name) {
        if (name !== 'none' && L.places.indexOf(name) === -1) fail('place must be one of: none, ' + L.places.join(', '));
        place = name;
      },
      // The set, built on demand for this beat: a ground colour, a sky, a distant
      // backdrop and props scattered over an area (kept off the stage in front).
      ground: function (color) { const c = norm(color); if (c) groundColor = c; else soft('s.ground: not a colour'); },
      sky: function (top, mid, bottom) {
        const cs = [top, mid || top, bottom || mid || top].map(norm);
        if (cs.every(Boolean)) skyColors = cs; else soft('s.sky: needs 1 to 3 colours');
      },
      backdrop: function (kind, color) {
        if (['mountains', 'skyline', 'forest', 'hills'].indexOf(kind) === -1) { soft('s.backdrop kind must be mountains, skyline, forest or hills'); return; }
        backdropSpec = { kind: kind, color: norm(color) || null };
      },
      scatter: function (kind, count, opts) {
        opts = opts || {};
        if (!PROPS[kind]) fail('s.scatter kind must be a prop: ' + Object.keys(PROPS).join(', '));
        const n = Math.max(1, Math.min(30, count | 0 || 1));
        const area = Array.isArray(opts.area) && opts.area.length === 4 ? opts.area.map(Number) : [-30, 30, -30, -8];
        let seed = (typeof opts.seed === 'number' ? opts.seed : 7) | 0 || 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const propOpts = Object.assign({}, opts); delete propOpts.area; delete propOpts.seed;
        const out = [];
        for (let i = 0; i < n; i += 1) {
          let x = 0, z = 0;
          for (let tries = 0; tries < 6; tries += 1) {
            x = area[0] + rnd() * (area[1] - area[0]); z = area[2] + rnd() * (area[3] - area[2]);
            if (!(Math.abs(x) < 5.5 && z > -4)) break;       // not on the stage where characters stand
          }
          out.push(s.prop(kind, propOpts).at(x, 0, z).turn(rnd() * 6.28));
        }
        return out;
      },
      group: function () { return make('group', '', []); },
      shape: function (kind, opts, color) {
        if (!SHAPES[kind] && PROPS[kind]) { soft('s.shape("' + kind + '") is a prop: use s.prop(); used it as one'); return s.prop(kind, opts && typeof opts === 'object' ? Object.assign({}, opts, color ? { color: color } : {}) : {}); }
        if (!SHAPES[kind]) fail('shape kind must be one of: ' + Object.keys(SHAPES).join(', '));
        const n = make('shape', kind, canon(SHAPES[kind], opts, 's.shape("' + kind + '")'));
        const given = color === undefined ? (opts && opts.color !== undefined ? opts.color : '#cccccc') : color;
        n.color = norm(given);
        if (!n.color) { soft('s.shape: colour ' + JSON.stringify(given) + ' unknown, using gray'); n.color = '#888888'; }
        return n;
      },
      prop: function (kind, opts) {
        if (!PROPS[kind]) fail('prop kind must be one of: ' + Object.keys(PROPS).join(', '));
        return make('prop', kind, canon(PROPS[kind], opts, 's.prop("' + kind + '")'));
      },
      actor: function (def) {
        def = def || {};
        const role = L.roles.indexOf(def.role) === -1 ? 'townsfolk' : def.role;
        const hat = L.hats.indexOf(def.hat) === -1 ? '' : def.hat;
        const color = norm(def.color) || '';
        const look = {};
        ['skin', 'pants', 'boots', 'hatColor', 'hair', 'beard', 'moustache'].forEach((k) => { const c = norm(def[k]); if (c) look[k] = c; });
        if (def.hairdo === 'bun' || def.hairdo === 'braid') look.hairdo = def.hairdo;
        if (['kid', 'adult', 'stout', 'tall'].indexOf(def.build) !== -1) look.build = def.build;
        return make('actor', role, [Math.max(0, Math.min(5, def.variant | 0)), hat, !!def.glasses, color, look]);
      },
      label: function (text, opts) {
        opts = opts || {};
        const t = String(text).slice(0, 40);
        const w = typeof opts.w === 'number' ? Math.max(0.5, Math.min(12, opts.w)) : 3;
        const h = typeof opts.h === 'number' ? Math.max(0.3, Math.min(6, opts.h)) : 1;
        return make('label', '', [t, norm(opts.color) || '#ffffff', norm(opts.bg) || '#1b2236', w, h]);
      },
    };

    const update = g.scene(s);
    if (typeof update !== 'function') fail('scene(s) must return an update(t) function');

    const frames = Math.ceil(duration * fps) + 1;
    const series = nodes.map(() => { const o = {}; FIELDS.forEach((f) => { o[f] = []; }); return o; });
    const camSeries = {}; Object.keys(CAM_DEFAULT).forEach((k) => { camSeries[k] = []; });
    const timeSeries = [];

    const num = (v, what, t) => {
      if (typeof v !== 'number' || !isFinite(v)) fail(what + ' must be a finite number (got ' + v + ' at t=' + t.toFixed(2) + 's)');
      if (Math.abs(v) > 1000) fail(what + ' is out of range (' + v + ' at t=' + t.toFixed(2) + 's)');
      return Math.round(v * 1000) / 1000;
    };

    for (let i = 0; i < frames; i += 1) {
      const t = i / fps;
      update(t);
      nodes.forEach((n, k) => {
        FIELDS.forEach((f) => {
          let v = n[f];
          if (NUMERIC.indexOf(f) !== -1) v = num(v, 'node.' + f, t);
          else if (f === 'visible') v = !!v;
          else if (f === 'color') v = v == null ? null : (norm(v) || fail('node.color must be like "#aabbcc" or a name like "red" (got ' + JSON.stringify(v) + ' at t=' + t.toFixed(2) + 's)'));
          else if (f === 'expr') { if (L.expr.indexOf(v) === -1) { warnings.push('unknown expr ' + v); v = 'neutral'; } }
          else if (f === 'arm') { if (v != null && L.arms.indexOf(v) === -1) { warnings.push('unknown arm ' + v); v = null; } }
          else if (f === 'mode') { if (L.modes.indexOf(v) === -1) v = 'stand'; }
          series[k][f].push(v);
        });
      });
      // A camera the model put too close, too far or under the floor is corrected
      // rather than failed: the point is a usable picture.
      const cv = {};
      Object.keys(CAM_DEFAULT).forEach((k) => { cv[k] = num(cam[k], 's.cam.' + k, t); });
      const dx = cv.x - cv.tx, dy = cv.y - cv.ty, dz = cv.z - cv.tz;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
      const want = Math.max(2.8, Math.min(65, dist));
      if (want !== dist) {
        soft('camera distance ' + dist.toFixed(1) + ' corrected to ' + want.toFixed(1));
        cv.x = cv.tx + (dx / dist) * want; cv.y = cv.ty + (dy / dist) * want; cv.z = cv.tz + (dz / dist) * want;
      }
      if (cv.y < 0.7) cv.y = 0.7;
      Object.keys(CAM_DEFAULT).forEach((k) => { camSeries[k].push(Math.round(cv[k] * 1000) / 1000); });
      timeSeries.push(L.times.indexOf(s.time) === -1 ? 'day' : s.time);
    }

    const same = (a) => { for (let i = 1; i < a.length; i += 1) if (a[i] !== a[0]) return false; return true; };
    const init = {}; const tracks = {};
    nodes.forEach((n, k) => {
      init[n.id] = {}; tracks[n.id] = {};
      FIELDS.forEach((f) => {
        const a = series[k][f];
        if (!same(a)) tracks[n.id][f] = a;
        else if (a[0] !== DEFAULTS[f]) init[n.id][f] = a[0];
      });
    });
    const camOut = {};
    Object.keys(camSeries).forEach((k) => { camOut[k] = same(camSeries[k]) ? camSeries[k][0] : camSeries[k]; });
    const times = [];
    timeSeries.forEach((name, i) => { if (i === 0 || name !== timeSeries[i - 1]) times.push([i, name]); });

    return {
      place: place, fps: fps, frames: frames, duration: duration,
      nodes: nodes.map((n) => ({ id: n.id, kind: n.kind, sub: n.sub, args: n.args, parent: n.parent })),
      init: init, tracks: tracks, cam: camOut, times: times, warnings: warnings.slice(0, 5),
      ground: groundColor, sky: skyColors, backdrop: backdropSpec,
    };
  };
})();
