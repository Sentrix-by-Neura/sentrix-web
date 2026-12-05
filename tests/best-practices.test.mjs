import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function loadTs(relativePath, mocks = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    Date,
    Math,
    Number,
    Object,
    Array,
    Set,
    require: (name) => {
      if (mocks[name]) return mocks[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

const alertSchedule = loadTs("../app/lib/alert-schedule.ts");
const bp = loadTs("../app/lib/best-practices.ts", { "./alert-schedule": alertSchedule });
const translations = loadTs("../app/lib/translations.ts");

const baseDevice = {
  id: "d1",
  groupId: "g1",
  name: "ESP32-01",
  macAddress: "AA:BB:CC:DD:EE:FF",
  status: "ACTIVE",
  calibrationStartedAt: "",
  calibrationEndsAt: "",
  lastSeen: new Date().toISOString(),
  archivedAt: null,
  mqttConnected: true,
  watt: 1200,
};

const spikeAlert = {
  id: "a1",
  deviceId: "d1",
  groupId: "g1",
  timestamp: new Date(2026, 11, 4, 13, 0, 0).toISOString(),
  actualValue: 8.65,
  expectedMin: 3.2,
  expectedMax: 5.8,
  severity: "CRITICAL",
  isResolved: false,
  userFeedback: null,
};

test("flags AC set too cold (<= default 20C) on non-inverter AC and respects custom threshold", () => {
  const reading = {
    timestamp: new Date().toISOString(),
    rms_current: 6.2,
    current_temperature: 15.0,
    target_temperature: 18,
    remote_power_on: true,
    remote_power_observed_at: null,
    load_active: true,
  };
  const items = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading,
    alerts: [spikeAlert],
    prefs: bp.DEFAULT_BEST_PRACTICE_PREFS,
  });
  const tooCold = items.find((i) => i.id === "too-cold-setpoint");
  assert.ok(tooCold);
  assert.equal(tooCold.severity, "critical");
  assert.equal(tooCold.params.target, "18");

  // Raising threshold tolerance below 18 (e.g. 17C) stops flagging 18C as too cold
  const customItems = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading,
    alerts: [spikeAlert],
    prefs: { tooColdThreshold: 17, idealMin: 22, idealMax: 24 },
  });
  assert.equal(customItems.some((i) => i.id === "too-cold-setpoint"), false);
});

test("detects warm discharge air with high draw and freezing discharge air icing risk", () => {
  const warmItems = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading: {
      timestamp: new Date().toISOString(),
      rms_current: 5.1,
      current_temperature: 22.5,
      target_temperature: 24,
      remote_power_on: true,
      remote_power_observed_at: null,
      load_active: true,
    },
    alerts: [spikeAlert],
  });
  assert.ok(warmItems.some((i) => i.id === "poor-cooling-high-draw"));

  const icingItems = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading: {
      timestamp: new Date().toISOString(),
      rms_current: 6.0,
      current_temperature: 8.5,
      target_temperature: 18,
      remote_power_on: true,
      remote_power_observed_at: null,
      load_active: true,
    },
    alerts: [spikeAlert],
  });
  assert.ok(icingItems.some((i) => i.id === "coil-icing-risk"));
});

test("detects compressor drop and healthy non-inverter optimal range", () => {
  const dropItems = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading: null,
    alerts: [{ ...spikeAlert, actualValue: 0.4, expectedMin: 3.2, expectedMax: 5.8 }],
  });
  assert.ok(dropItems.some((i) => i.id === "compressor-drop"));

  const healthyItems = bp.analyzeSensorBestPractices({
    device: baseDevice,
    reading: {
      timestamp: new Date().toISOString(),
      rms_current: 4.5,
      current_temperature: 14.5,
      target_temperature: 24,
      remote_power_on: true,
      remote_power_observed_at: null,
      load_active: true,
    },
    alerts: [],
  });
  assert.equal(healthyItems.length, 1);
  assert.equal(healthyItems[0].id, "healthy-best-practice");
  assert.equal(healthyItems[0].severity, "good");
});

test("detects quiet-hours anomaly and sanitizes invalid threshold prefs", () => {
  const nightAlert = {
    ...spikeAlert,
    timestamp: new Date(2026, 11, 4, 23, 30, 0).toISOString(),
  };
  const advice = bp.analyzeAlertBestPractice({
    alert: nightAlert,
    device: { ...baseDevice, watt: undefined },
    schedule: alertSchedule.DEFAULT_ALERT_SCHEDULE,
  });
  assert.match(advice.causeKey, /quiet hours/i);

  const sanitized = bp.sanitizeBestPracticePrefs({ tooColdThreshold: 10, idealMin: 15, idealMax: 12 });
  assert.equal(sanitized.tooColdThreshold, 16);
  assert.ok(sanitized.idealMin > sanitized.tooColdThreshold);
  assert.ok(sanitized.idealMax >= sanitized.idealMin);
});

test("every dynamic best-practice key has a nonempty Indonesian translation", () => {
  const samples = [
    ...bp.EXTERNAL_CHECKLIST_KEYS,
    ...bp.analyzeSensorBestPractices({
      device: baseDevice,
      reading: {
        timestamp: new Date().toISOString(),
        rms_current: 7.0,
        current_temperature: 9.0,
        target_temperature: 18,
        remote_power_on: true,
        remote_power_observed_at: null,
        load_active: true,
      },
      alerts: [spikeAlert, { ...spikeAlert, id: "a2", actualValue: 0.5 }, { ...spikeAlert, id: "a3" }],
      schedule: alertSchedule.DEFAULT_ALERT_SCHEDULE,
    }).flatMap((item) => [item.titleKey, item.bodyKey, item.actionKey]),
  ];
  for (const key of samples) {
    assert.equal(typeof translations.indonesian[key], "string", `Missing ID translation: ${key}`);
    assert.ok(translations.indonesian[key].trim().length > 0, `Empty ID translation: ${key}`);
  }
});
