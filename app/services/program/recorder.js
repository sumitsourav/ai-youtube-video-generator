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
        return make('actor', role, [Math.max(0, Math.min(5, def.variant | 0)), hat, !!def.glasses, color]);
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
      Object.keys(CAM_DEFAULT).forEach((k) => { camSeries[k].push(num(cam[k], 's.cam.' + k, t)); });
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
    };
  };
})();
