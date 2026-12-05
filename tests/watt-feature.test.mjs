import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);

function transpile(relativePath, suffix = "") {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  return ts.transpileModule(source + suffix, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const text = node =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(text).join("")
      : node?.props
        ? text(node.props.children)
        : "";
const all = node =>
  Array.isArray(node) ? node.flatMap(all) : node?.props ? [node, ...all(node.props.children)] : [];
const tick = () => new Promise(resolve => setImmediate(resolve));

// ---------------------------------------------------------------------------
// Suite A: device-location-meta.ts
// ---------------------------------------------------------------------------
function loadMetaModule(storageImpl) {
  const exports = {};
  const backing = new Map();
  const localStorage = storageImpl ?? {
    getItem: key => (backing.has(key) ? backing.get(key) : null),
    setItem: (key, value) => { backing.set(key, String(value)); },
    removeItem: key => { backing.delete(key); },
  };
  runInNewContext(transpile("../app/lib/device-location-meta.ts"), {
    exports,
    window: { localStorage },
    JSON,
    Number,
    Error,
  });
  return { mod: exports, backing };
}

test("TC-META-01: saves and loads valid positive integer watt boundary values", () => {
  const { mod } = loadMetaModule();
  for (const w of [1, 750, 1000000]) {
    mod.saveDeviceLocationMeta("u1", "d1", { watt: w });
    const loaded = mod.loadAllDeviceLocationMeta("u1");
    assert.equal(loaded.d1.watt, w);
  }
});

test("TC-META-02: strips invalid watt values (0, negative, float, NaN, Infinity, >1M, string)", () => {
  const { mod } = loadMetaModule();
  for (const bad of [0, -1, -750, 750.5, Number.NaN, Number.POSITIVE_INFINITY, 1000001, "750", null, undefined]) {
    assert.equal(mod.parseValidWatt(bad), undefined);
    mod.saveDeviceLocationMeta("u1", "d1", { unitName: "AC #1", watt: bad });
    const loaded = mod.loadAllDeviceLocationMeta("u1");
    assert.equal(loaded.d1.unitName, "AC #1");
    assert.equal(loaded.d1.watt, undefined);
  }
});

test("TC-META-03 & TC-META-04: retains entry with watt-only and deletes entry when all fields cleared", () => {
  const { mod } = loadMetaModule();
  mod.saveDeviceLocationMeta("u1", "d1", { watt: 900 });
  assert.deepEqual(mod.loadAllDeviceLocationMeta("u1").d1, { watt: 900 });
  mod.saveDeviceLocationMeta("u1", "d1", { watt: undefined });
  assert.equal(mod.loadAllDeviceLocationMeta("u1").d1, undefined);
});

test("TC-META-05: preserves unitName/roomLocation when updating or clearing watt", () => {
  const { mod } = loadMetaModule();
  mod.saveDeviceLocationMeta("u1", "d1", { unitName: "Lab AC", roomLocation: "Room 302", watt: 750 });
  mod.saveDeviceLocationMeta("u1", "d1", { unitName: "Lab AC", roomLocation: "Room 302", watt: 1200 });
  assert.deepEqual(mod.loadAllDeviceLocationMeta("u1").d1, { unitName: "Lab AC", roomLocation: "Room 302", watt: 1200 });
  mod.saveDeviceLocationMeta("u1", "d1", { unitName: "Lab AC", roomLocation: "Room 302", watt: undefined });
  assert.deepEqual(mod.loadAllDeviceLocationMeta("u1").d1, { unitName: "Lab AC", roomLocation: "Room 302" });
});

test("TC-META-06 & TC-META-07: handles corrupted JSON and storage write failure gracefully", () => {
  const { mod: badJsonMod } = loadMetaModule({
    getItem: () => "{corrupted",
    setItem: () => {},
  });
  assert.deepEqual(Object.keys(badJsonMod.loadAllDeviceLocationMeta("u1")), []);

  const { mod: quotaMod } = loadMetaModule({
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError"); },
  });
  assert.throws(() => quotaMod.saveDeviceLocationMeta("u1", "d1", { watt: 750 }), /Could not save location details/);
});

// ---------------------------------------------------------------------------
// Suite B: sentrix-store.tsx
// ---------------------------------------------------------------------------
function setupStore({ handler, localMeta = {}, supabaseUpdateBehavior = "ok" } = {}) {
  const calls = [];
  const supaUpdates = [];
  const savedLocal = { ...localMeta };
  const session = { user: { id: "alice", email: "alice@example.test", user_metadata: {} }, access_token: "token" };
  const group = { id: "g1", name: "East Wing", mesh_id: "AABBCCDDEEFF", description: null };
  const claim = { id: "claim-1", setup_token: "a".repeat(64), expires_at: new Date(Date.now() + 600000).toISOString() };
  const exports = {};
  const apiRequest = async (path, init = {}) => {
    calls.push({ path, ...init });
    if (handler) {
      const result = await handler(path, init);
      if (result !== undefined) return result;
    }
    if (path === "/groups") return [group];
    if (path.endsWith("/devices") && init.method === "POST") return claim;
    if (path.endsWith("/devices") || path.startsWith("/alerts")) return [];
    throw new Error("Unexpected request " + path);
  };
  const supabase = {
    auth: { onAuthStateChange: () => ({ data: {} }) },
    from: table => {
      if (table === "users") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: "Alice", role: "USER" } }) }) }) };
      }
      if (table === "devices") {
        return {
          update: payload => ({
            eq: (col, val) => {
              supaUpdates.push({ col, val, payload });
              if (supabaseUpdateBehavior === "throwSync") throw new Error("Sync failure");
              if (supabaseUpdateBehavior === "rejectAsync") return Promise.reject(new Error("RLS blocked"));
              return Promise.resolve({ data: null, error: null });
            },
          }),
        };
      }
      throw new Error("Unexpected table " + table);
    },
  };
  runInNewContext(
    transpile("../app/lib/sentrix-store.tsx", "\nexport const testing = { read: () => state, actions };"),
    {
      exports, Error, Date, Map, Set, AbortController, Number, Promise,
      require: name =>
        name === "./sentrix-api"
          ? { apiRequest, authenticatedSession: async () => session }
          : name === "./device-location-meta"
            ? {
                loadAllDeviceLocationMeta: () => savedLocal,
                saveDeviceLocationMeta: (_uid, id, meta) => {
                  const valid = typeof meta.watt === "number" && Number.isInteger(meta.watt) && meta.watt > 0 && meta.watt <= 1000000 ? meta.watt : undefined;
                  savedLocal[id] = { unitName: meta.unitName, roomLocation: meta.roomLocation, locationPhotoUrl: meta.locationPhotoUrl, watt: valid };
                  return savedLocal;
                },
              }
            : name === "./supabase-browser"
              ? { supabase }
              : { createContext: () => ({}) },
    },
  );
  return { api: exports, calls, supaUpdates, read: exports.testing.read, actions: exports.testing.actions };
}

test("TC-STORE-01: claimDevice includes valid positive integer watt in POST body", async () => {
  const { api, calls } = setupStore();
  await api.refreshData();
  await api.claimDevice("g1", { name: "AC Unit 1", macAddress: "24:6F:28:C2:5E:19", watt: 750 });
  assert.deepEqual(JSON.parse(calls.find(c => c.method === "POST").body), {
    name: "AC Unit 1",
    mac: "24:6F:28:C2:5E:19",
    watt: 750,
  });
});

test("TC-STORE-02: claimDevice omits invalid watt values from POST body", async () => {
  for (const bad of [undefined, 0, -50, 750.5, Number.NaN, 1000001]) {
    const { api, calls } = setupStore();
    await api.refreshData();
    await api.claimDevice("g1", { name: "AC Unit 1", macAddress: "24:6F:28:C2:5E:19", watt: bad });
    assert.deepEqual(JSON.parse(calls.find(c => c.method === "POST").body), {
      name: "AC Unit 1",
      mac: "24:6F:28:C2:5E:19",
    });
  }
});

test("TC-STORE-03 & TC-STORE-04: refreshData maps server watt, sanitizes bad values, and prefers valid local watt", async () => {
  const baseDevice = { id: "d1", name: "Sensor", mac_address: "246F28C25E19", group_id: "g1", status: "ACTIVE", last_seen: null };
  // Corrupted local watt (0) falls back to valid server watt (850)
  const s1 = setupStore({
    handler: path => (path.endsWith("/devices") ? [{ ...baseDevice, watt: 850 }] : undefined),
    localMeta: { d1: { watt: 0 } },
  });
  await s1.api.refreshData();
  assert.equal(s1.read().devices[0].watt, 850);

  // Valid local watt (1200) takes precedence over server watt (850)
  const s2 = setupStore({
    handler: path => (path.endsWith("/devices") ? [{ ...baseDevice, watt: 850 }] : undefined),
    localMeta: { d1: { watt: 1200 } },
  });
  await s2.api.refreshData();
  assert.equal(s2.read().devices[0].watt, 1200);

  // Invalid server watt (-10) becomes undefined
  const s3 = setupStore({
    handler: path => (path.endsWith("/devices") ? [{ ...baseDevice, watt: -10 }] : undefined),
  });
  await s3.api.refreshData();
  assert.equal(s3.read().devices[0].watt, undefined);
});

test("TC-STORE-05 & TC-STORE-06: updateDeviceLocation updates store, syncs Supabase, and survives Supabase errors", async () => {
  const baseDevice = { id: "d1", name: "Sensor", mac_address: "246F28C25E19", group_id: "g1", status: "ACTIVE", last_seen: null };
  const sOk = setupStore({ handler: path => (path.endsWith("/devices") ? [baseDevice] : undefined) });
  await sOk.api.refreshData();
  sOk.actions.updateDeviceLocation("d1", { unitName: "Split AC", watt: 950 });
  assert.equal(sOk.read().devices[0].watt, 950);
  assert.deepEqual(JSON.parse(JSON.stringify(sOk.supaUpdates[0])), { col: "id", val: "d1", payload: { watt: 950 } });

  // Clearing watt sends null to Supabase
  sOk.actions.updateDeviceLocation("d1", { unitName: "Split AC", watt: undefined });
  assert.equal(sOk.read().devices[0].watt, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(sOk.supaUpdates[1])), { col: "id", val: "d1", payload: { watt: null } });

  // Sync throw & async rejection do not break local state
  for (const behavior of ["throwSync", "rejectAsync"]) {
    const sErr = setupStore({
      handler: path => (path.endsWith("/devices") ? [baseDevice] : undefined),
      supabaseUpdateBehavior: behavior,
    });
    await sErr.api.refreshData();
    sErr.actions.updateDeviceLocation("d1", { watt: 750 });
    await tick();
    assert.equal(sErr.read().devices[0].watt, 750);
  }
});

// ---------------------------------------------------------------------------
// Suite C: ble-onboarding-modal.tsx (Add Sensor Form)
// ---------------------------------------------------------------------------
function setupBleModal({ existingDevices = [], hardwareQueue } = {}) {
  const cells = [], effects = [], exports = {}, claims = [], locationUpdates = [], timers = new Set();
  let cursor = 0, tree, status = "pending";
  const devices = [...existingDevices];
  const hwList = hardwareQueue ?? [{ name: "Sensor", macAddress: "24:6F:28:C2:5E:19", device: { gatt: { disconnect() {} } } }];
  let hwIdx = 0;
  const hooks = {
    ...require("react"),
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) {
      const index = cursor++;
      const previous = cells[index];
      if (!previous || deps?.some((d, i) => d !== previous.deps[i])) {
        const entry = { deps };
        cells[index] = entry;
        effects.push(() => { previous?.cleanup?.(); entry.cleanup = fn(); });
      }
    },
  };
  runInNewContext(transpile("../app/dashboard/[groupName]/ble-onboarding-modal.tsx"), {
    exports, queueMicrotask, Date, Error, Number, AbortController,
    setInterval: fn => { timers.add(fn); return fn; },
    clearInterval: fn => timers.delete(fn),
    require: name => {
      if (name.endsWith("language-context")) return { useLanguage: () => ({ t: s => s, language: "en" }) };
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return require(name);
      if (name.endsWith("sentrix-store")) return {
        useSentrix: () => ({
          userId: "operator",
          devices,
          refreshData() {},
          updateDeviceLocation: (id, meta) => { locationUpdates.push({ id, meta }); },
          claimDevice: async (_, payload) => {
            claims.push(payload);
            return { id: "claim", setup_token: "a".repeat(64), expires_at: new Date(Date.now() + 600000).toISOString() };
          },
          getDeviceClaim: async () => ({
            id: "claim",
            status,
            ...(status === "confirmed" ? { device: { id: "claimed-1" } } : {}),
          }),
        }),
        useTelemetry: () => ({ points: [] }),
      };
      if (name.endsWith("sentrix-bluetooth")) return {
        scanSentrixHardware: async () => hwList[Math.min(hwIdx++, hwList.length - 1)],
        authenticateSentrixHardware: async () => {},
        scanSentrixWifi: async () => ["Office"],
        validateSentrixNetwork() {},
        provisionSentrixHardware: async () => {},
      };
      throw new Error("Unexpected import " + name);
    },
  });
  const props = { group: { id: "group", name: "Server room", meshId: "AABBCCDDEEFF" }, onClose() {} };
  const render = () => { cursor = 0; tree = exports.BleOnboardingModal(props); effects.splice(0).forEach(fn => fn()); return tree; };
  const find = pred => { const found = all(tree).find(pred); assert.ok(found, "Expected UI control"); return found; };
  const button = label => find(n => n.type === "button" && (n.props["aria-label"] ?? text(n)) === label);
  const input = label =>
    all(find(n => n.type === "label" && text(n).startsWith(label))).find(n => n.type === "input") ??
    find(n => n.type === "input" && n.props.id === find(p => p.type === "label" && text(p) === label).props.htmlFor);
  const change = (label, value) => { input(label).props.onChange({ target: { value } }); render(); };
  const submit = async () => { await find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); render(); };
  render();
  return {
    render, find, button, input, change, submit, claims, locationUpdates,
    get tree() { return tree; },
    async poll(nextStatus) { status = nextStatus; await tick(); for (const t of [...timers]) await t(); await tick(); render(); },
  };
}

test("TC-ADD-01 & TC-ADD-02: Add Sensor form renders watt field with unit W, strips non-digits, sends watt in claim, and saves on confirm", async () => {
  const f = setupBleModal();
  await f.button("Find sensor").props.onClick(); f.render();
  const wattInput = f.input("AC Rated Power (Watt)");
  assert.equal(wattInput.props.type, "number");
  assert.equal(wattInput.props.required, true);
  assert.equal(wattInput.props.min, 1);
  assert.equal(wattInput.props.max, 1000000);
  assert.equal(wattInput.props.step, 1);
  assert.equal(wattInput.props.placeholder, "e.g. 750");
  assert.ok(all(f.tree).some(n => n.type === "span" && text(n) === "W"));

  f.change("AC Rated Power (Watt)", "750 W");
  assert.equal(f.input("AC Rated Power (Watt)").props.value, "750");
  f.change("Hardware PIN", "849201");
  await f.submit(); // moves to wifi
  await tick(); f.render();
  f.change("Wi-Fi network", "Office");
  await f.submit(); // claims & provisions
  assert.equal(f.claims[0].watt, 750);
  await f.poll("confirmed");
  assert.equal(f.locationUpdates[0].id, "claimed-1");
  assert.equal(f.locationUpdates[0].meta.watt, 750);
});

test("TC-ADD-03: Add Sensor form blocks 0 and >1000000 watt values with error message", async () => {
  for (const invalid of ["0", "1000001"]) {
    const f = setupBleModal();
    await f.button("Find sensor").props.onClick(); f.render();
    f.change("AC Rated Power (Watt)", invalid);
    f.change("Hardware PIN", "849201");
    await f.submit();
    assert.match(text(f.tree), /Enter a positive wattage in Watts \(e\.g\. 750\)\./);
    assert.equal(f.claims.length, 0);
  }
});

test("TC-ADD-04: re-configuring an existing sensor pre-fills watt and preserves local unitName/roomLocation/photo on confirm", async () => {
  const f = setupBleModal({
    existingDevices: [{
      id: "claimed-1",
      groupId: "group",
      name: "Old Sensor",
      macAddress: "24:6F:28:C2:5E:19",
      unitName: "Lab 302 AC",
      roomLocation: "3rd Floor",
      locationPhotoUrl: "data:image/jpeg;base64,abc",
      watt: 1100,
    }],
  });
  await f.button("Find sensor").props.onClick(); f.render();
  assert.equal(f.input("AC Rated Power (Watt)").props.value, "1100");
  f.change("Hardware PIN", "849201");
  await f.submit();
  await tick(); f.render();
  f.change("Wi-Fi network", "Office");
  await f.submit();
  await f.poll("confirmed");
  assert.deepEqual(JSON.parse(JSON.stringify(f.locationUpdates[0].meta)), {
    unitName: "Lab 302 AC",
    roomLocation: "3rd Floor",
    locationPhotoUrl: "data:image/jpeg;base64,abc",
    watt: 1100,
  });
});

// ---------------------------------------------------------------------------
// Suite D: Sensor Detail Page, EditLocationModal, and Group Page
// ---------------------------------------------------------------------------
function loadTranslations() {
  const exports = {};
  runInNewContext(transpile("../app/lib/translations.ts"), { exports });
  return exports.indonesian;
}

function setupDetailPage({ device, language = "en" }) {
  const indonesian = loadTranslations();
  const t = language === "id" ? s => indonesian[s] ?? s : s => s;
  const cells = [], updates = [];
  let cursor = 0, tree;
  const hooks = {
    ...require("react"),
    Suspense: ({ children }) => children,
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }];
    },
  };
  const exports = {};
  const group = { id: "g1", name: "Building B", slug: "building-b-g1", meshId: "AABBCCDDEEFF", description: "" };
  runInNewContext(transpile("../app/dashboard/[groupName]/[sensorId]/page.tsx"), {
    exports, Error, Number, Date, decodeURIComponent,
    require: name => {
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return require(name);
      if (name === "next/link") return { __esModule: true, default: ({ children, ...p }) => ({ type: "a", props: { ...p, children } }) };
      if (name === "next/navigation") return { useParams: () => ({ groupName: group.slug, sensorId: device.id }) };
      if (name.endsWith("sentrix-store")) return {
        useSentrix: () => ({
          ready: true,
          groups: [group],
          devices: [device],
          alerts: [],
          updateDeviceLocation: (id, meta) => { updates.push({ id, meta }); },
          submitAlertFeedback: async () => {},
          resolveAlert: async () => {},
        }),
        useOperatingState: () => ({ reading: null, loading: false, error: null }),
        findGroup: () => group,
        hasRecentContact: () => true,
      };
      if (name.endsWith("device-location-meta")) return { resizeLocationPhoto: async () => "" };
      if (name.endsWith("telemetry-chart")) return { TelemetryChart: () => null };
      if (name.endsWith("operating-metrics")) return { OperatingMetrics: () => null };
      if (name.endsWith("ac-recommendations-card")) return { AcRecommendationsCard: () => null };
      if (name.endsWith("telemetry-export")) return { TelemetryExport: () => null };
      if (name.endsWith("sensor-detail.module.css")) return new Proxy({}, { get: (_, k) => String(k) });
      if (name.endsWith("tokens.css")) return {};
      if (name.endsWith("language-context")) return { useLanguage: () => ({ t, language }), T: ({ children }) => t(children) };
      if (name.endsWith("help-popover")) return { HelpPopover: () => null };
      throw new Error("Unexpected import " + name);
    },
  });
  const expand = node => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function") return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props?.children) } };
  };
  const render = () => { cursor = 0; tree = expand(exports.default()); return tree; };
  render();
  return { render, updates, get tree() { return tree; } };
}

test("TC-DETAIL-01 & TC-DETAIL-02: detail view displays Rated Power in EN/ID when set and hides when unset", () => {
  const base = { id: "d1", groupId: "g1", name: "Sensor 1", macAddress: "AA:BB:CC:DD:EE:FF", status: "ACTIVE", calibrationStartedAt: "", calibrationEndsAt: "", lastSeen: new Date().toISOString(), archivedAt: null, mqttConnected: true };
  const enWithWatt = setupDetailPage({ device: { ...base, watt: 750 }, language: "en" });
  assert.match(text(enWithWatt.tree), /Rated Power: 750 W/);

  const idWithWatt = setupDetailPage({ device: { ...base, watt: 750 }, language: "id" });
  assert.match(text(idWithWatt.tree), /Daya Terukur: 750 W/);

  const withoutWatt = setupDetailPage({ device: { ...base, watt: undefined }, language: "en" });
  assert.doesNotMatch(text(withoutWatt.tree), /Rated Power/);
});

test("TC-EDIT-01, TC-EDIT-02, TC-EDIT-03: EditLocationModal pre-fills, updates, clears, and validates watt", () => {
  const base = { id: "d1", groupId: "g1", name: "Sensor 1", unitName: "Lab AC", roomLocation: "3F", watt: 750, macAddress: "AA:BB:CC:DD:EE:FF", status: "ACTIVE", calibrationStartedAt: "", calibrationEndsAt: "", lastSeen: new Date().toISOString(), archivedAt: null, mqttConnected: true };
  const p = setupDetailPage({ device: base, language: "en" });
  // Open Edit modal
  const editBtn = all(p.tree).find(n => n.type === "button" && text(n) === "Edit AC & Room");
  editBtn.props.onClick(); p.render();

  const wattInput = () => all(p.tree).find(n => n.type === "input" && n.props.id === "ac-unit-watt-input");
  assert.equal(wattInput().props.value, "750");

  // TC-EDIT-03: invalid 0 blocks save and keeps modal open
  wattInput().props.onChange({ target: { value: "0" } }); p.render();
  all(p.tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); p.render();
  assert.equal(p.updates.length, 0);
  assert.match(text(p.tree), /Enter a positive wattage in Watts \(e\.g\. 750\)\./);

  // TC-EDIT-03: invalid >1000000 blocks save
  wattInput().props.onChange({ target: { value: "2000000" } }); p.render();
  all(p.tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); p.render();
  assert.equal(p.updates.length, 0);

  // TC-EDIT-01: valid 1200 saves and closes modal
  wattInput().props.onChange({ target: { value: "1200" } }); p.render();
  all(p.tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); p.render();
  assert.equal(p.updates.length, 1);
  assert.equal(p.updates[0].meta.watt, 1200);
  assert.equal(wattInput(), undefined); // modal closed

  // TC-EDIT-02: re-open and clear watt -> saves undefined
  all(p.tree).find(n => n.type === "button" && text(n) === "Edit AC & Room").props.onClick(); p.render();
  wattInput().props.onChange({ target: { value: "" } }); p.render();
  all(p.tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); p.render();
  assert.equal(p.updates.length, 2);
  assert.equal(p.updates[1].meta.watt, undefined);
  assert.equal(p.updates[1].meta.unitName, "Lab AC");
});

test("TC-GROUP-01: Group sensor card renders watt when set and omits when unset", () => {
  const exports = {};
  const group = { id: "g1", name: "Building B", slug: "building-b-g1", meshId: "AABBCCDDEEFF", description: "" };
  const devices = [
    { id: "d1", groupId: "g1", name: "AC 1", macAddress: "AA:BB:CC:DD:EE:01", status: "ACTIVE", lastSeen: new Date().toISOString(), archivedAt: null, mqttConnected: true, watt: 750 },
    { id: "d2", groupId: "g1", name: "AC 2", macAddress: "AA:BB:CC:DD:EE:02", status: "ACTIVE", lastSeen: new Date().toISOString(), archivedAt: null, mqttConnected: true },
  ];
  const hooks = { ...require("react"), Suspense: ({ children }) => children, useState: v => [v, () => {}] };
  runInNewContext(transpile("../app/dashboard/[groupName]/page.tsx"), {
    exports, Date,
    require: name => {
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return require(name);
      if (name === "next/link") return { __esModule: true, default: ({ children, ...p }) => ({ type: "a", props: { ...p, children } }) };
      if (name === "next/navigation") return { useParams: () => ({ groupName: group.slug }) };
      if (name.endsWith("sentrix-store")) return { useSentrix: () => ({ ready: true, groups: [group], devices, deleteDevice: async () => {} }), findGroup: () => group, hasRecentContact: () => true };
      if (name.endsWith("sentrix-bluetooth")) return { scanSentrixHardware: async () => "cancelled" };
      if (name.endsWith("ble-onboarding-modal")) return { BleOnboardingModal: () => null };
      if (name.endsWith("confirm-modal")) return { useConfirm: () => async () => false };
      if (name.endsWith("help-popover")) return { HelpPopover: () => null };
      if (name.endsWith("language-context")) return { useLanguage: () => ({ t: s => s }), T: ({ children }) => children };
      throw new Error("Unexpected import " + name);
    },
  });
  const expand = node => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function") return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props?.children) } };
  };
  const rendered = text(expand(exports.default()));
  assert.match(rendered, /AA:BB:CC:DD:EE:01 · 750 W/);
  assert.match(rendered, /AA:BB:CC:DD:EE:02/);
  assert.doesNotMatch(rendered, /AA:BB:CC:DD:EE:02 ·/);
});

// ---------------------------------------------------------------------------
// Suite E: translations.ts
// ---------------------------------------------------------------------------
test("TC-I18N-01: all new watt strings have non-empty Indonesian translations", () => {
  const indonesian = loadTranslations();
  const keys = [
    "AC Rated Power (Watt)",
    "e.g. 750",
    "Enter a positive wattage in Watts (e.g. 750).",
    "Rated Power",
  ];
  for (const key of keys) {
    assert.equal(typeof indonesian[key], "string");
    assert.ok(indonesian[key].trim().length > 0, `Missing Indonesian translation for ${key}`);
    assert.notEqual(indonesian[key], key, `Indonesian translation should differ from English for ${key}`);
  }
});
