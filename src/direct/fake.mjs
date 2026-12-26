/**
 * An in-memory stand-in for a Gimkit Creative editor page + map server.
 *
 * It implements the bridge the direct driver talks to and applies the server's rules as
 * observed live: a PLACE_DEVICE with a known id updates, a block code only accepts JSON
 * from the client that joined it, JSON the server cannot load is dropped, removing a
 * device removes its block codes and its wires, there is one wire per ordered pair of
 * devices (a second one replaces the first), a wire with a connection name the device
 * does not have is refused, a number option that has a step is rounded to that step, every
 * change costs map memory.
 *
 * Used by the tests, and by `gkc run --rehearse` to apply a script to an empty map
 * offline and show what would exist afterwards.
 */
import { loadCatalog, findDevice, deviceMemory, deviceMax, blockSpec, defaultOptions } from "../catalog.mjs";

/** The stand-in plays an ordinary map maker's account (Gimkit's staff have 90). */
const FAKE_ROLE_LEVEL = 50;
import { walkWorkspace } from "../blockjson.mjs";

export class FakeBridge {
  /**
   * @param {object} [opts]
   * @param {number} [opts.lag]       how many reads pass before a sent message takes effect (0 = at once)
   * @param {number} [opts.maxMemory]
   * @param {string} [opts.mapStyle]  "topDown" | "platformer"
   * @param {object} [opts.camera]
   * @param {{ width: number, height: number }} [opts.world]  the map's size in tiles (a default map is 500 × 500)
   */
  constructor({ lag = 0, maxMemory = null, mapStyle = "topDown", camera = null, authId = "me", world = null } = {}) {
    const cat = loadCatalog();
    this.cat = cat;
    this.lag = lag;
    this.authId = authId;
    this.mapStyle = mapStyle;
    this.maxMemory = maxMemory ?? cat.maxMemory ?? 100000;
    this.world = { width: (world && world.width) || 500, height: (world && world.height) || 500 };
    this.used = 0;
    this.phase = "preGame";
    this.gamePhase = "countdown";
    this.devicesById = new Map();
    this.gridsByDevice = new Map(); // deviceId → Map(gridId → grid)
    this.wiresById = new Map();
    this.tilesByKey = new Map(); // "layer_x_y" → [x, y, layer, terrainId, wall]
    this.pending = []; // [{ due, type, payload }]
    this.reads = 0;
    this.log = []; // every message sent
    this.rejected = []; // { type, reason }
    this.noticeQueue = [];
    this.gridSeq = 0;
    this.cam = camera || { x: 13703, y: 14553, width: 4593, height: 2894, zoom: 0.32656, screenWidth: 1500, screenHeight: 945 };
  }

  async call(method, ...args) {
    if (typeof this[`_${method}`] !== "function") throw new Error(`fake editor: no method ${method}`);
    if (method !== "send") this.tick();
    return this[`_${method}`](...args);
  }

  tick() {
    this.reads += 1;
    const due = this.pending.filter((p) => p.due <= this.reads);
    this.pending = this.pending.filter((p) => p.due > this.reads);
    for (const p of due) this.apply(p.type, p.payload);
  }

  reject(type, reason) {
    this.rejected.push({ type, reason });
    this.noticeQueue.push({ kind: "notification", at: 0, message: { title: "Error", description: reason } });
  }

  countOfType(type) {
    let n = 0;
    for (const d of this.devicesById.values()) if (d.type === type) n += 1;
    return n;
  }

  // ---------------------------------------------------------------- bridge methods
  _status() {
    return {
      ready: true,
      reason: null,
      phase: this.phase,
      gamePhase: this.gamePhase,
      mapStyle: this.mapStyle,
      version: "saved",
      isOwner: true,
      roleLevel: 50,
      authId: this.authId,
      permissions: { adding: false, removing: false, editing: false, manageCodeGrids: false },
      memory: { used: this.used, max: this.maxMemory },
      counts: { devices: this.devicesById.size, wires: this.wiresById.size, tiles: this.tilesByKey.size },
      world: { ...this.world },
      offline: false,
      connection: "open",
      ghostWires: 0,
      worldChanges: this.worldChanges || 0,
      worldQuietMs: 100000,
    };
  }
  _camera() {
    return { ...this.cam };
  }
  _devices() {
    return [...this.devicesById.values()].map((d) => JSON.parse(JSON.stringify(d)));
  }
  _device(id) {
    const d = this.devicesById.get(id);
    return d ? JSON.parse(JSON.stringify(d)) : null;
  }
  _grids(deviceId) {
    const out = [];
    for (const [devId, grids] of this.gridsByDevice) {
      if (deviceId && devId !== deviceId) continue;
      for (const g of grids.values()) out.push({ deviceId: devId, ...JSON.parse(JSON.stringify(g)) });
    }
    return out;
  }
  _wires() {
    return [...this.wiresById.values()].map((w) => ({ ...w }));
  }
  _resync() {
    return true;
  }
  /** The stand-in has no server to say goodbye to; it only notes that it was asked. */
  _leave() {
    this.left = true;
    return { left: true, code: 1000 };
  }
  _states() {
    return {};
  }
  _terrain(box) {
    return [...this.tilesByKey.values()].filter((t) => !box || (t[0] >= box.x1 && t[0] <= box.x2 && t[1] >= box.y1 && t[1] <= box.y2)).map((t) => [...t]);
  }
  /** Measured live: the player starts on a Spawn Pad, or in the middle of the map when there is none. */
  _player() {
    const pad = [...this.devicesById.values()].find((d) => d.type === "characterSpawnPad");
    if (pad) return { id: this.authId, x: pad.x, y: pad.y };
    return { id: this.authId, x: this.world.width * 32, y: this.world.height * 32 };
  }
  _mapOptions() {
    const d = [...this.devicesById.values()].find((x) => x.type === "mapOptions");
    return d ? { ...d.options } : {};
  }
  _notices() {
    return this.noticeQueue.splice(0, this.noticeQueue.length);
  }
  _catalogRaw() {
    throw new Error("the fake editor has no live schema");
  }
  _send(type, payload) {
    this.log.push({ type, payload: payload === undefined ? undefined : JSON.parse(JSON.stringify(payload)) });
    if (this.lag > 0) this.pending.push({ due: this.reads + this.lag, type, payload });
    else this.apply(type, payload);
    return true;
  }

  // ---------------------------------------------------------------- server rules
  apply(type, p = {}) {
    const editing = this.phase === "preGame";
    switch (type) {
      case "PLACE_DEVICE": {
        if (!editing) return this.reject(type, "not editing");
        const spec = findDevice(p.deviceTypeId);
        if (!spec) return this.reject(type, `unknown device type ${p.deviceTypeId}`);
        let options;
        try {
          options = JSON.parse(p.options || "{}");
        } catch {
          return this.reject(type, "options are not JSON");
        }
        // Measured live with a level-50 account: an option key the type does not have → the whole
        // message is dropped; a staff-only device type → dropped; a staff-only option or choice → the
        // rest is stored and that option keeps the value it had.
        const known = new Map(spec.options.map((o) => [o.key, o]));
        if (Object.keys(options).some((k) => !known.has(k))) return this.reject(type, "unknown option key");
        if (spec.role && spec.role > FAKE_ROLE_LEVEL) return this.reject(type, "device type not available to this account");
        if (spec.id === "droppedItem" || spec.id === "placedSticker") return this.reject(type, "not placed from the editor");
        if (spec.id === "prop" && (this.cat.props || []).length) {
          const prop = this.cat.props.find((x) => x.id === options.propId);
          if (!prop) return this.reject(type, "no such prop");
          if (prop.role && prop.role > FAKE_ROLE_LEVEL) return this.reject(type, "prop not available to this account");
        }
        const cur = this.devicesById.get(p.id);
        const had = cur ? cur.options : defaultOptions(spec);
        for (const [k, v] of Object.entries(options)) {
          const o = known.get(k);
          const choice = (o.choices || []).find((c) => c[0] === v);
          const staffOnly = (o.role && o.role > FAKE_ROLE_LEVEL) || (choice && choice[2] && choice[2].role > FAKE_ROLE_LEVEL);
          if (staffOnly && JSON.stringify(v) !== JSON.stringify(had[k])) {
            if (had[k] === undefined) delete options[k];
            else options[k] = had[k];
          }
        }
        // Measured live: a number option that has a step is rounded to that step without any message
        // (step 1: 2.5 → 3, 22.4 → 22, -2.5 → -2; step 0.01: 0.555 → 0.56) and kept as plain floating
        // point (0.6 comes back as 0.6000000000000001). Options without a step keep their decimals.
        for (const [k, v] of Object.entries(options)) {
          const o = known.get(k);
          if (o.type === "numberInput" && o.step && typeof v === "number" && Number.isFinite(v)) options[k] = Math.round(v / o.step) * o.step;
          // Measured live: a number outside the option's limits is moved to the nearest limit, without a
          // message (Max Triggers 0 → 1, 1,000,000,000 → 100; a Ball Capture Zone's 200 → 250).
          const n = options[k];
          if (o.type === "numberInput" && typeof n === "number" && Number.isFinite(n)) {
            if (o.min !== undefined && n < o.min) options[k] = o.min;
            else if (o.max !== undefined && n > o.max) options[k] = o.max;
          }
        }
        if (cur) {
          if (cur.type !== spec.id) return this.reject(type, "device type cannot change");
          Object.assign(cur, { options, x: p.x, y: p.y, name: p.name || "", depth: p.depth, layerId: p.layerId, hooks: p.hooks });
          return undefined;
        }
        const n = this.countOfType(spec.id);
        if (n >= deviceMax(spec)) return this.reject(type, `Max ${spec.name} devices reached`);
        if (spec.styles && !spec.styles.includes(this.mapStyle)) return this.reject(type, "device not available in this map style");
        const cost = n ? deviceMemory(spec).next : deviceMemory(spec).first;
        if (this.used + cost > this.maxMemory) return this.reject(type, "Not enough memory");
        this.used += cost;
        this.devicesById.set(p.id, { id: p.id, type: spec.id, name: p.name || "", x: p.x, y: p.y, depth: p.depth, layerId: p.layerId, options, hooks: p.hooks });
        return undefined;
      }
      case "REMOVE_DEVICE": {
        const cur = this.devicesById.get(p.id);
        if (!editing || !cur) return undefined;
        const spec = findDevice(cur.type);
        this.devicesById.delete(p.id);
        this.used -= this.countOfType(cur.type) ? deviceMemory(spec).next : deviceMemory(spec).first;
        const grids = this.gridsByDevice.get(p.id);
        if (grids) this.used -= grids.size * (this.cat.costs.codeGrid || 0);
        this.gridsByDevice.delete(p.id);
        for (const [id, w] of this.wiresById) {
          if (w.startDevice === p.id || w.endDevice === p.id) {
            this.wiresById.delete(id);
            this.used -= this.cat.costs.wire || 0;
          }
        }
        return undefined;
      }
      case "CREATE_CODE_GRID": {
        const dev = this.devicesById.get(p.deviceId);
        if (!editing || !dev) return this.reject(type, "no such device");
        const spec = findDevice(dev.type);
        const ok = p.triggerType === "channel_radio" ? spec.channelBlocks && !!p.triggerValue : spec.events.some((e) => e.type === p.triggerType);
        if (!ok) return this.reject(type, "device has no such block event");
        const grids = this.gridsByDevice.get(p.deviceId) || new Map();
        if (grids.size >= (this.cat.limits.codeGridsPerDevice || 6)) return this.reject(type, "Max block codes reached");
        const cost = this.cat.costs.codeGrid || 0;
        if (this.used + cost > this.maxMemory) return this.reject(type, "Not enough memory");
        this.used += cost;
        this.gridSeq += 1;
        const gridId = `grid${String(this.gridSeq).padStart(5, "0")}`;
        grids.set(gridId, { gridId, triggerType: p.triggerType, triggerValue: p.triggerValue || "", json: "", owner: null, visitors: [] });
        this.gridsByDevice.set(p.deviceId, grids);
        return undefined;
      }
      case "JOIN_CODE_GRID": {
        const g = this.grid(p);
        if (g && !g.owner) g.owner = this.authId;
        return undefined;
      }
      case "LEAVE_CODE_GRID": {
        const g = this.grid(p);
        if (g && g.owner === this.authId) g.owner = null;
        return undefined;
      }
      case "SET_CODE_GRID_JSON": {
        const g = this.grid(p);
        if (!g) return undefined;
        if (g.owner !== this.authId) return this.reject(type, "not the owner of this block code");
        const problem = this.checkBlockJson(p.json);
        if (problem) return this.reject(type, problem);
        g.json = p.json;
        return undefined;
      }
      case "DELETE_CODE_GRID": {
        const grids = this.gridsByDevice.get(p.deviceId);
        if (editing && grids && grids.delete(p.gridId)) this.used -= this.cat.costs.codeGrid || 0;
        return undefined;
      }
      case "PLACE_WIRE": {
        if (!editing || !this.devicesById.has(p.startDevice) || !this.devicesById.has(p.endDevice)) return this.reject(type, "no such device");
        const outs = (findDevice(this.devicesById.get(p.startDevice).type) || { wires: { out: [] } }).wires.out;
        const ins = (findDevice(this.devicesById.get(p.endDevice).type) || { wires: { in: [] } }).wires.in;
        // A Wire Repeater's side of a wire carries no connection id (measured live); any other device's side must name one it has.
        const repeater = (id) => this.devicesById.get(id).type === "wireRepeater";
        const startOk = repeater(p.startDevice) ? p.startConnection === undefined || p.startConnection === null : outs.some((c) => c.id === p.startConnection);
        const endOk = repeater(p.endDevice) ? p.endConnection === undefined || p.endConnection === null : ins.some((c) => c.id === p.endConnection);
        if (!startOk || !endOk) return this.reject(type, "no such connection");
        const id = `${p.startDevice}-${p.endDevice}`;
        // A new wire costs memory; one that replaces the wire of the same pair costs nothing more.
        // (A wire that does not fit was not tried live — the driver refuses it before sending. Here
        // it is refused like a device or a block code that does not fit, so `used` never passes `max`.)
        if (!this.wiresById.has(id)) {
          const cost = this.cat.costs.wire || 0;
          if (this.used + cost > this.maxMemory) return this.reject(type, "Not enough memory");
          this.used += cost;
        }
        this.wiresById.set(id, { id, startDevice: p.startDevice, endDevice: p.endDevice, startConnection: p.startConnection ?? undefined, endConnection: p.endConnection ?? undefined });
        return undefined;
      }
      case "REMOVE_WIRE":
        if (editing && this.wiresById.delete(p.id)) this.used -= this.cat.costs.wire || 0;
        return undefined;
      // Measured live: layers 1–5 only, inside the map, a known terrain; a cell that already has a
      // tile on that layer keeps it (the message is ignored); a floor tile costs 2 memory, a wall 3.
      case "PLACE_TERRAIN": {
        if (!editing) return this.reject(type, "not editing");
        if (!(p.depth >= 1 && p.depth <= 5) || !(p.x >= 0 && p.x < this.world.width && p.y >= 0 && p.y < this.world.height)) return this.reject(type, "outside the map or its layers");
        if (!(this.cat.terrains || []).some((t) => t.id === p.terrain)) return this.reject(type, "no such terrain");
        const key = `${p.depth}_${p.x}_${p.y}`;
        if (this.tilesByKey.has(key)) return this.reject(type, "that cell already has a tile on this layer");
        this.tilesByKey.set(key, [p.x, p.y, p.depth, p.terrain, p.collides ? 1 : 0]);
        this.used += p.collides ? this.cat.costs.collidingTile || 0 : this.cat.costs.nonCollidingTile || 0;
        return undefined;
      }
      case "REMOVE_TERRAIN": {
        const key = `${p.depth}_${p.x}_${p.y}`;
        const tile = editing && this.tilesByKey.get(key);
        if (tile) {
          this.tilesByKey.delete(key);
          this.used -= tile[4] ? this.cat.costs.collidingTile || 0 : this.cat.costs.nonCollidingTile || 0;
        }
        return undefined;
      }
      case "START_GAME":
        if (editing) {
          this.phase = "game";
          this.gamePhase = "game";
        }
        return undefined;
      case "END_GAME":
        if (this.phase === "game") this.gamePhase = "results";
        return undefined;
      case "RESTORE_MAP_EARLIER":
        this.worldChanges = (this.worldChanges || 0) + 1;
        this.phase = "preGame";
        this.gamePhase = "countdown";
        return undefined;
      default:
        return undefined;
    }
  }

  grid(p) {
    const grids = this.gridsByDevice.get(p.deviceId);
    return grids ? grids.get(p.gridId) : null;
  }

  /** The live server loads the JSON into Blockly and drops saves that fail its connection checks. */
  checkBlockJson(json) {
    let count = 0;
    let problem = null;
    try {
      walkWorkspace(json, (b) => {
        count += 1;
        const spec = blockSpec(b.type);
        if (!spec) {
          problem = problem || `unknown block ${b.type}`;
          return;
        }
        for (const [name, inp] of Object.entries(b.inputs || {})) {
          const child = inp.block;
          const decl = spec.inputs.find((i) => i.name === name);
          if (!child || !decl || !decl.check || decl.kind !== "value") continue;
          const cs = blockSpec(child.type);
          const out = cs && cs.out !== undefined && cs.out !== "any" ? cs.out : null;
          if (cs && cs.out === undefined) problem = problem || `${child.type} is not a value`;
          else if (out && !out.some((c) => decl.check.includes(c))) problem = problem || `${child.type} does not fit ${b.type}.${name}`;
        }
      });
    } catch {
      return "block code is not JSON";
    }
    if (count > (this.cat.limits.blocksPerCodeGrid || 75)) return "too many blocks";
    return problem;
  }
}
