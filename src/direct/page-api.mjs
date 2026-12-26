/**
 * The small script the direct driver installs in the Gimkit editor page.
 *
 * It finds the editor's own state (the MobX store bundle React hands to the editor UI)
 * and exposes thin, synchronous, JSON-returning helpers on `window.__gkc`: read the
 * world (devices, block codes, wires), read the schema, and send a message on the
 * editor's room connection — the same call the editor UI makes when you click.
 *
 * Everything that needs waiting or judgement happens in Node (src/direct/editor.mjs):
 * a hidden browser tab throttles page timers, Node's do not.
 */

/** Bump when the in-page API changes so an already-open page gets the new one. */
export const PAGE_API_VERSION = 11;

export const PAGE_API_SOURCE = `(() => {
  const VERSION = ${PAGE_API_VERSION};
  if (window.__gkc && window.__gkc.v === VERSION) return true;

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // Maps/observable maps → plain objects, depth-limited (device states are observable maps).
  const plain = (v, depth) => {
    depth = depth || 0;
    if (v == null || typeof v !== "object") return v;
    if (depth > 5) return null;
    if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
    if (typeof v.forEach === "function" && typeof v.entries === "function" && typeof v.get === "function") {
      const o = {};
      v.forEach((x, k) => { o[k] = plain(x, depth + 1); });
      return o;
    }
    const o = {};
    for (const k of Object.keys(v)) { try { o[k] = plain(v[k], depth + 1); } catch (e) {} }
    return o;
  };

  let cached = null;
  const findStores = () => {
    if (cached && cached.network && cached.network.room) return cached;
    const rootEl = document.querySelector("#root");
    if (!rootEl) return null;
    const key = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer"));
    if (!key) return null;
    const start = (rootEl[key] && rootEl[key].stateNode && rootEl[key].stateNode.current) || rootEl[key];
    const stack = [start];
    let n = 0;
    while (stack.length && n < 60000) {
      const x = stack.pop();
      if (!x) continue;
      n += 1;
      const v = x.memoizedProps && x.memoizedProps.value;
      if (v && typeof v === "object" && v.worldOptions && v.world && v.network && v.me && v.session) { cached = v; return v; }
      if (x.sibling) stack.push(x.sibling);
      if (x.child) stack.push(x.child);
    }
    return null;
  };

  const need = () => {
    const s = findStores();
    if (!s) throw new Error("not a Gimkit Creative editor page (editor state not found)");
    if (!s.network || !s.network.room) throw new Error("the editor is not connected to its map room yet");
    return s;
  };

  const notices = [];
  let hookedRoom = null;
  const hookNotices = (room) => {
    if (hookedRoom === room || !room || typeof room.onMessage !== "function") return;
    hookedRoom = room;
    const push = (kind) => (m) => { try { notices.push({ kind, at: Date.now(), message: clone(m) }); if (notices.length > 200) notices.shift(); } catch (e) {} };
    try { room.onMessage("NOTIFICATION", push("notification")); } catch (e) {}
    try { room.onMessage("NON_DISMISS_MESSAGE", push("message")); } catch (e) {}
  };

  // Gimkit's editor page has a flaw (seen live): after the server removes a wire, the page can
  // put that wire back into its own list the next time any device is placed. The server does
  // not have it, cannot remove it, and the page counts memory for it. So this keeps its own
  // record of what the server said it removed, and wires() leaves those "ghosts" out.
  const world = { room: null, removedWires: new Set(), initialSeen: 0, changes: 0, lastChangeAt: 0 };
  const hookWorld = (room) => {
    if (world.room === room || !room || typeof room.onMessage !== "function") return;
    world.room = room;
    world.removedWires = new Set();
    try {
      room.onMessage("WORLD_CHANGES", (m) => {
        try {
          world.changes += 1;
          world.lastChangeAt = Date.now();
          if (!m) return;
          if ((m.wires && m.wires.initial) || (m.devices && m.devices.initial)) { world.removedWires.clear(); world.initialSeen += 1; }
          const w = m.wires;
          if (!w) return;
          (w.removedWires || []).forEach((id) => world.removedWires.add(id));
          (w.addedWires || []).forEach((x) => world.removedWires.delete(x && x.id));
        } catch (e) {}
      });
    } catch (e) {}
  };
  const wireList = (s, withGhosts) => {
    const out = [];
    const devices = s.world.devices.devices;
    s.world.wires.wires.forEach((w, key) => {
      const id = w.id || key;
      const ghost = world.removedWires.has(id) || !devices.has(w.startDevice) || !devices.has(w.endDevice);
      if (ghost && !withGhosts) return;
      const o = { id, startDevice: w.startDevice, endDevice: w.endDevice, startConnection: w.startConnection, endConnection: w.endConnection };
      if (ghost) o.ghost = true;
      out.push(o);
    });
    return out;
  };

  const recorder = { on: false, sent: [], orig: null, room: null };

  const deviceOut = (s, d) => {
    let depth; let layerId;
    try {
      const live = s.phaser.scene.worldManager.devices.getDeviceById(d.id);
      if (live && live.layers) { depth = live.layers.getOptionsDepth(); layerId = live.layers.getOptionsLayer(); }
    } catch (e) {}
    return {
      id: d.id,
      type: d.deviceOption && d.deviceOption.id,
      name: d.name || "",
      x: d.x,
      y: d.y,
      depth,
      layerId,
      options: clone(d.options) || {},
      hooks: d.hooks === undefined ? undefined : clone(d.hooks),
    };
  };

  const api = {
    v: VERSION,

    status() {
      const s = findStores();
      if (!s) return { ready: false, reason: "no-editor" };
      const net = s.network || {};
      if (!net.room) return { ready: false, reason: "not-connected" };
      hookNotices(net.room);
      hookWorld(net.room);
      const loading = s.loading || {};
      const session = s.session || {};
      const perms = session.globalPermissions || {};
      // Gimkit closes an editing server after some hours: the page stays up but nothing sent reaches it.
      const conn = net.room.connection;
      const open = !(conn && conn.isOpen === false);
      const connection = open && !net.failedToReconnect ? "open" : net.attemptingToReconnect && !net.failedToReconnect ? "reconnecting" : "lost";
      let ghosts = 0;
      try { ghosts = wireList(s, true).filter((w) => w.ghost).length; } catch (e) {}
      return {
        connection,
        ready: !!(net.hasJoinedRoom !== false && loading.loadedInitialDevices !== false && loading.completedInitialLoad !== false),
        reason: null,
        phase: session.phase,
        gamePhase: session.gameSession && session.gameSession.phase,
        mapStyle: session.mapStyle,
        version: session.version,
        isOwner: !!session.amIGameOwner,
        roleLevel: s.me && s.me.roleLevel,
        authId: net.authId,
        permissions: { adding: !!perms.adding, removing: !!perms.removing, editing: !!perms.editing, manageCodeGrids: !!perms.manageCodeGrids },
        // The page adds up memory itself and counts its ghost wires; take those off again.
        memory: { used: s.memorySystem && s.memorySystem.usedMemoryCost - ghosts * ((s.memorySystem.costs && s.memorySystem.costs.wire) || 0), max: s.memorySystem && s.memorySystem.maxUsedMemory },
        counts: { devices: s.world.devices.devices.size, wires: s.world.wires.wires.size - ghosts, tiles: s.world.terrain && s.world.terrain.tiles ? s.world.terrain.tiles.size : 0 },
        ghostWires: ghosts,
        // How many world updates the server has sent this page, and how long ago the last one came.
        worldChanges: world.changes,
        worldQuietMs: world.lastChangeAt ? Date.now() - world.lastChangeAt : null,
        world: { width: s.world.width, height: s.world.height },
        offline: !!net.isOffline || connection !== "open",
      };
    },

    camera() {
      const s = need();
      const cam = s.phaser.scene.cameras.main;
      const v = cam.worldView;
      return { x: v.x, y: v.y, width: v.width, height: v.height, zoom: cam.zoom, screenWidth: window.innerWidth, screenHeight: window.innerHeight };
    },

    devices() {
      const s = need();
      const out = [];
      s.world.devices.devices.forEach((d) => { if (!d.isPreview) out.push(deviceOut(s, d)); });
      return out;
    },

    device(id) {
      const s = need();
      const d = s.world.devices.devices.get(id);
      return d && !d.isPreview ? deviceOut(s, d) : null;
    },

    grids(deviceId) {
      const s = need();
      const out = [];
      const add = (g, devId) => g.items.forEach((it, gridId) => out.push({ deviceId: devId, gridId, triggerType: it.triggerType, triggerValue: it.triggerValue || "", json: it.json || "", owner: it.owner || null, visitors: clone(it.visitors) || [] }));
      if (deviceId) { const g = s.world.devices.codeGrids.get(deviceId); if (g) add(g, deviceId); }
      else s.world.devices.codeGrids.forEach(add);
      return out;
    },

    /** The map's wires. With { ghosts: true } also the page's ghost wires, marked ghost: true. */
    wires(opts) {
      const s = need();
      hookWorld(s.network.room);
      return wireList(s, !!(opts && opts.ghosts));
    },

    /**
     * Ask the server for the whole map again (the editor does this itself after a reconnect).
     * The page then rebuilds its lists from the answer, which drops ghost wires. Resolves true
     * once the answer has arrived, false after 10 s without one.
     */
    resync() {
      const s = need();
      hookWorld(s.network.room);
      const seen = world.initialSeen;
      s.network.room.send("REQUEST_INITIAL_WORLD");
      return new Promise((resolve) => {
        const t0 = Date.now();
        const tick = () => {
          if (world.initialSeen > seen) resolve(true);
          else if (Date.now() - t0 > 10000) resolve(false);
          else setTimeout(tick, 50);
        };
        tick();
      });
    },

    states(deviceId) {
      const s = need();
      if (deviceId) return plain(s.world.devices.states.get(deviceId)) || null;
      const out = {};
      s.world.devices.states.forEach((st, id) => { out[id] = plain(st); });
      return out;
    },

    /**
     * Terrain tiles as compact rows [x, y, layer, terrainId, wall(0/1)]. Pass a box
     * { x1, y1, x2, y2 } (tile coordinates, inclusive) to list only that part of the map.
     */
    terrain(box) {
      const s = need();
      const out = [];
      s.world.terrain.tiles.forEach((t) => {
        if (box && (t.x < box.x1 || t.x > box.x2 || t.y < box.y1 || t.y > box.y2)) return;
        out.push([t.x, t.y, t.depth, t.terrain, t.collides ? 1 : 0]);
      });
      return out;
    },

    /** Where this account's own character stands (world pixels), or null when it has none. */
    player() {
      const s = need();
      const id = s.network.authId;
      try {
        const ch = s.phaser.scene.characterManager.characters.get(id);
        if (ch && ch.body) return { id, x: ch.body.x, y: ch.body.y };
      } catch (e) {}
      return null;
    },

    mapOptions() {
      const s = need();
      const raw = s.world.mapOptionsJSON;
      try { return typeof raw === "string" ? JSON.parse(raw) : clone(raw); } catch (e) { return null; }
    },

    send(type, payload) {
      const s = need();
      if (payload === undefined) s.network.room.send(type);
      else s.network.room.send(type, payload);
      return true;
    },

    /**
     * Tell the editing server that this tab is leaving for good (the connection's own
     * "consented" leave). Measured: the server then saves the map as it is and stops within
     * a few seconds. A tab that just navigates away or is closed leaves the server running
     * with nobody connected; it saves its own, by then old, state minutes later and can
     * overwrite newer saves (docs/PROTOCOL.md, section 9).
     */
    async leave() {
      const s = findStores();
      const room = s && s.network && s.network.room;
      if (!room || typeof room.leave !== "function") return { left: false, reason: "not-connected" };
      if (room.connection && room.connection.isOpen === false) return { left: false, reason: "connection-lost" };
      let code = null;
      try {
        code = await Promise.race([room.leave(true), new Promise((r) => setTimeout(() => r("no-answer"), 3000))]);
      } catch (e) {
        return { left: false, reason: String((e && e.message) || e) };
      }
      cached = null;
      return { left: true, code };
    },

    notices() {
      return notices.splice(0, notices.length);
    },

    /** Record every message the editor sends (what "gkc sniff" prints). */
    record(on) {
      const s = need();
      const room = s.network.room;
      if (on && !recorder.on) {
        recorder.room = room;
        recorder.orig = room.send;
        recorder.sent = [];
        room.send = function (type, payload) {
          try { if (type !== "INPUT" && type !== "MAP_PING") recorder.sent.push({ at: Date.now(), type, payload: clone(payload) }); } catch (e) {}
          return recorder.orig.apply(this, arguments);
        };
        recorder.on = true;
      } else if (!on && recorder.on) {
        if (recorder.room && recorder.room.send !== recorder.orig) {
          // "send" lives on the prototype: removing our own property restores it.
          delete recorder.room.send;
          if (typeof recorder.room.send !== "function") recorder.room.send = recorder.orig;
        }
        recorder.on = false;
      }
      return recorder.on;
    },

    recorded() {
      return recorder.sent.splice(0, recorder.sent.length);
    },

    /** Gimkit's own editor schema, for rebuilding the SDK catalog. */
    /** The editor's own tables. Props are sent by the server only on request, so this asks for them first. */
    async catalogRaw() {
      const s = need();
      const wo = s.worldOptions;
      const mem = s.memorySystem || {};
      if (!(wo.propsOptions && wo.propsOptions.length)) {
        try { s.network.room.send("REQUEST_ALL_PROPS"); } catch (e) {}
        const t0 = Date.now();
        while (!(wo.propsOptions && wo.propsOptions.length) && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 100));
      }
      const styles = (p) => {
        const a = p.available;
        if (!a) return undefined;
        const on = Object.keys(a).filter((k) => a[k]);
        return on.length === Object.keys(a).length ? undefined : on;
      };
      return clone({
        deviceOptions: wo.deviceOptions,
        codeGrids: { blockCategories: wo.codeGrids && wo.codeGrids.blockCategories, customBlocks: wo.codeGrids && wo.codeGrids.customBlocks },
        itemOptions: (wo.itemOptions || []).map((i) => ({ id: i.id, name: i.name, editorName: i.editorName, type: i.type })),
        terrainOptions: (wo.terrainOptions || []).map((t) => ({ id: t.id, name: t.name, blockedMapStyles: t.blockedMapStyles })),
        skinOptions: (wo.skinOptions || []).map((k) => ({ id: k.id, name: k.name })),
        propsOptions: (wo.propsOptions || []).map((k) => ({ id: k.id, name: k.name, styles: styles(k), role: k.minimumRoleLevel || undefined })),
        memory: { limits: mem.limits, costs: mem.costs, maxUsedMemory: mem.maxUsedMemory },
      });
    },
  };

  window.__gkc = api;
  return true;
})()`;

/** Calls the in-page API from Node, installing it on first use and after navigations. */
export class PageBridge {
  constructor(page) {
    this.page = page;
  }

  async call(method, ...args) {
    const run = () =>
      this.page.evaluate(
        async ([m, a, v]) => {
          const g = window.__gkc;
          if (!g || g.v !== v) return { missing: true };
          try {
            // await: some methods (resync, catalogRaw) answer with a promise
            return { value: await g[m](...a) };
          } catch (e) {
            return { error: String((e && e.message) || e) };
          }
        },
        [method, args, PAGE_API_VERSION],
      );
    let r = await run();
    if (r && r.missing) {
      await this.page.evaluate(PAGE_API_SOURCE);
      r = await run();
    }
    if (!r || r.missing) throw new Error("could not install the SDK helper in the editor page");
    if (r.error) throw new Error(r.error);
    return r.value;
  }
}
