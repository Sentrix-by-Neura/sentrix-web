import type { Alert, Device } from "./sentrix-store";
import type { OperatingReading } from "./sentrix-api";
import { isWithinAlertActiveHours, type AlertSchedule } from "./alert-schedule";

export type BestPracticePrefs = {
  /** Target temperature (°C) at or below which the AC is flagged as set too cold. Default: 20°C. */
  tooColdThreshold: number;
  /** Lower bound of recommended target temperature (°C) for non-inverter ACs. Default: 23°C. */
  idealMin: number;
  /** Upper bound of recommended target temperature (°C) for non-inverter ACs. Default: 25°C. */
  idealMax: number;
};

export const BEST_PRACTICE_STORAGE_PREFIX = "sentrix_best_practice_prefs_v1:";
export const BEST_PRACTICE_EVENT = "sentrix:best-practice-prefs-changed";

export const DEFAULT_BEST_PRACTICE_PREFS: BestPracticePrefs = {
  tooColdThreshold: 20,
  idealMin: 23,
  idealMax: 25,
};

export type RecommendationSeverity = "critical" | "warning" | "tip" | "good";

export interface BestPracticeItem {
  id: string;
  severity: RecommendationSeverity;
  titleKey: string;
  bodyKey: string;
  actionKey: string;
  params?: Record<string, string>;
}

export interface AlertAdvice {
  causeKey: string;
  actionKey: string;
  params?: Record<string, string>;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function sanitizeBestPracticePrefs(raw: unknown): BestPracticePrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_BEST_PRACTICE_PREFS };
  const record = raw as Partial<BestPracticePrefs>;
  const tooColdThreshold = clampInt(record.tooColdThreshold, 16, 24, DEFAULT_BEST_PRACTICE_PREFS.tooColdThreshold);
  const idealMin = clampInt(record.idealMin, Math.max(18, tooColdThreshold + 1), 27, Math.max(tooColdThreshold + 1, DEFAULT_BEST_PRACTICE_PREFS.idealMin));
  const idealMax = clampInt(record.idealMax, Math.max(idealMin, 20), 29, Math.max(idealMin + 1, DEFAULT_BEST_PRACTICE_PREFS.idealMax));
  return { tooColdThreshold, idealMin, idealMax };
}

export function loadBestPracticePrefs(userId: string | null | undefined): BestPracticePrefs {
  if (typeof window === "undefined" || !userId) return { ...DEFAULT_BEST_PRACTICE_PREFS };
  try {
    const raw = window.localStorage.getItem(`${BEST_PRACTICE_STORAGE_PREFIX}${userId}`);
    if (!raw) return { ...DEFAULT_BEST_PRACTICE_PREFS };
    return sanitizeBestPracticePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BEST_PRACTICE_PREFS };
  }
}

export function saveBestPracticePrefs(
  userId: string | null | undefined,
  prefs: BestPracticePrefs
): BestPracticePrefs {
  const clean = sanitizeBestPracticePrefs(prefs);
  if (typeof window === "undefined" || !userId) return clean;
  try {
    window.localStorage.setItem(`${BEST_PRACTICE_STORAGE_PREFIX}${userId}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(BEST_PRACTICE_EVENT, { detail: clean }));
  } catch {
    /* Ignore storage access errors in private browsing. */
  }
  return clean;
}

export function formatTemplate(template: string, params?: Record<string, string>): string {
  if (!params) return template;
  let result = template;
  for (const [key, value] of Object.entries(params)) {
    result = result.replaceAll(`{${key}}`, value);
  }
  return result;
}

/**
 * Generates Non-Inverter AC best-practice diagnostics and recommendations
 * using live discharge-air temperature, continuous target setpoint, RMS current,
 * rated wattage, and recent anomaly history.
 */
export function analyzeSensorBestPractices({
  device,
  reading,
  alerts,
  prefs = DEFAULT_BEST_PRACTICE_PREFS,
  schedule,
  now = new Date(),
}: {
  device: Device;
  reading: OperatingReading | null;
  alerts: Alert[];
  prefs?: BestPracticePrefs;
  schedule?: AlertSchedule;
  now?: Date;
}): BestPracticeItem[] {
  const items: BestPracticeItem[] = [];
  const idealRange = `${prefs.idealMin}–${prefs.idealMax}°C`;
  const unresolved = alerts.filter((a) => !a.isResolved);
  const latestUnresolved = [...unresolved].sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0] ?? null;

  const sevenDaysAgoMs = now.getTime() - 7 * 24 * 3_600_000;
  const recentAlerts7d = alerts.filter((a) => new Date(a.timestamp).getTime() >= sevenDaysAgoMs);

  const hasSpike = unresolved.some((a) => a.actualValue > a.expectedMax);
  const hasDrop = unresolved.some((a) => a.actualValue < a.expectedMin);

  const targetTemp =
    typeof reading?.target_temperature === "number" && Number.isFinite(reading.target_temperature)
      ? reading.target_temperature
      : null;
  const dischargeTemp =
    typeof reading?.current_temperature === "number" && Number.isFinite(reading.current_temperature)
      ? reading.current_temperature
      : null;
  const liveCurrent =
    typeof reading?.rms_current === "number" && Number.isFinite(reading.rms_current)
      ? reading.rms_current
      : null;
  const acOn = reading?.remote_power_on === true;

  // 1. Setpoint too cold (especially critical on Non-Inverter ACs where compressor runs nonstop)
  if (targetTemp !== null && targetTemp <= prefs.tooColdThreshold) {
    items.push({
      id: "too-cold-setpoint",
      severity: hasSpike ? "critical" : "warning",
      titleKey: hasSpike
        ? "AC is set too cold ({target}°C) — likely driving this power spike"
        : "AC target temperature is set quite cold ({target}°C)",
      bodyKey:
        "On a non-inverter AC, setting the temperature at or below {threshold}°C forces the compressor to run continuously without cycling off, increasing power draw and wear.",
      actionKey:
        "Raise the AC target temperature to {ideal} so the compressor can cycle off periodically and save electricity.",
      params: {
        target: targetTemp.toFixed(0),
        threshold: String(prefs.tooColdThreshold),
        ideal: idealRange,
      },
    });
  }

  // 2. Discharge air temperature diagnostics (strictly discharge air, not room temp)
  if (acOn && dischargeTemp !== null) {
    if (dischargeTemp <= 10 && (hasSpike || (targetTemp !== null && targetTemp <= prefs.tooColdThreshold))) {
      items.push({
        id: "coil-icing-risk",
        severity: "critical",
        titleKey: "Very cold discharge air ({discharge}°C) — coil icing risk",
        bodyKey:
          "Discharge air at or below 10°C paired with heavy electrical draw can indicate restricted airflow (dirty filter) or prolonged low setpoint, which can freeze the evaporator coil.",
        actionKey:
          "Turn the AC off for 1–2 hours if you notice frost, clean the indoor filter, and set the temperature to {ideal}.",
        params: {
          discharge: dischargeTemp.toFixed(1),
          ideal: idealRange,
        },
      });
    } else if (dischargeTemp >= 19 && (hasSpike || (liveCurrent !== null && liveCurrent >= 2.5))) {
      items.push({
        id: "poor-cooling-high-draw",
        severity: "critical",
        titleKey: "High electrical draw but discharge air is warm ({discharge}°C)",
        bodyKey:
          "A healthy cooling AC normally blows 10–18°C air at the vent. Warm discharge air alongside high power draw often points to a dirty indoor filter, blocked outdoor condenser, or low refrigerant (freon).",
        actionKey:
          "Clean the indoor filter first, ensure the outdoor unit has clear airflow, and schedule a technician to check refrigerant pressure.",
        params: {
          discharge: dischargeTemp.toFixed(1),
        },
      });
    }
  }

  // 3. Sudden current drop while AC is ON (compressor failure / overload trip on Non-Inverter)
  if (hasDrop) {
    items.push({
      id: "compressor-drop",
      severity: "warning",
      titleKey: "Power dropped below normal — compressor may have tripped",
      bodyKey:
        "On a non-inverter AC, an unexpected current drop while set to cool usually means the compressor failed to start or its thermal protector tripped, leaving only the fan running.",
      actionKey:
        "Check whether the AC is blowing room-temperature air instead of cool air. If so, turn it off and have a technician inspect the capacitor or compressor.",
    });
  }

  // 4. Current exceeds nameplate rated wattage (if watt is configured)
  if (typeof device.watt === "number" && device.watt > 0) {
    const expectedRatedAmps = device.watt / 220;
    const peakAmps = Math.max(liveCurrent ?? 0, latestUnresolved?.actualValue ?? 0);
    if (peakAmps > expectedRatedAmps * 1.2) {
      items.push({
        id: "over-rated-wattage",
        severity: "warning",
        titleKey: "Electrical draw ({actual} A) exceeded rated capacity (~{rated} A)",
        bodyKey:
          "Based on this AC's {watt} W rating, peak draw exceeded normal nameplate current by more than 20%. Heavy mechanical strain or dirty coils can cause sustained over-current.",
        actionKey:
          "Avoid setting extreme low temperatures and schedule preventive servicing (coil wash & amp check).",
        params: {
          actual: peakAmps.toFixed(2),
          rated: expectedRatedAmps.toFixed(1),
          watt: String(device.watt),
        },
      });
    }
  }

  // 5. Repeated anomalies or midday heat peak pattern
  if (recentAlerts7d.length >= 3) {
    const middayCount = recentAlerts7d.filter((a) => {
      const hour = new Date(a.timestamp).getHours();
      return hour >= 11 && hour <= 15;
    }).length;
    items.push({
      id: "repeated-anomalies",
      severity: "warning",
      titleKey:
        middayCount >= 2
          ? "Repeated anomalies during peak midday heat ({count} in 7 days)"
          : "Frequent anomalies detected ({count} in the last 7 days)",
      bodyKey:
        middayCount >= 2
          ? "Spikes clustered between 11:00 and 15:00 suggest high room heat load (open doors/windows, direct sunlight, or undersized AC capacity for the room)."
          : "Recurring electrical anomalies indicate an underlying issue rather than a one-time fluctuation.",
      actionKey:
        "Keep doors and windows tightly closed, draw blinds during midday sun, and plan a technician check-up.",
      params: {
        count: String(recentAlerts7d.length),
      },
    });
  }

  // 6. Overnight / outside quiet hours activity
  if (schedule?.enabled && latestUnresolved) {
    const alertDate = new Date(latestUnresolved.timestamp);
    if (!isWithinAlertActiveHours(schedule, alertDate)) {
      items.push({
        id: "quiet-hours-run",
        severity: "tip",
        titleKey: "Anomaly occurred during quiet hours ({quiet})",
        bodyKey:
          "This AC was drawing unusual power outside your configured active hours — it may have been left ON accidentally overnight.",
        actionKey:
          "Verify whether this room needs overnight cooling or set a reminder/timer to switch the AC off after hours.",
        params: {
          quiet: `${schedule.activeEnd}–${schedule.activeStart}`,
        },
      });
    }
  }

  // 7. Generic spike fallback when there's an unresolved spike without temperature triggers
  if (hasSpike && items.length === 0) {
    items.push({
      id: "general-spike",
      severity: "warning",
      titleKey: "Power spiked above this AC's normal 7-day baseline",
      bodyKey:
        "Higher-than-usual electrical current on a non-inverter AC is most commonly caused by dirty indoor filters, hot/blocked outdoor units, or an unusually warm/open room.",
      actionKey:
        "Check that the target temperature is within {ideal}, keep doors closed, and clean the indoor filter.",
      params: { ideal: idealRange },
    });
  }

  // 8. Healthy state: proactive best practice reassurance
  if (items.length === 0) {
    items.push({
      id: "healthy-best-practice",
      severity: "good",
      titleKey: "Operating within healthy non-inverter guidelines",
      bodyKey:
        targetTemp !== null && targetTemp >= prefs.idealMin && targetTemp <= prefs.idealMax
          ? "Great! Your target temperature ({target}°C) is right inside the recommended {ideal} energy-saving zone with no active anomalies."
          : "No active electrical anomalies detected. Keeping your AC around {ideal} lets a non-inverter compressor cycle off smoothly.",
      actionKey:
        "Clean indoor filters every 2–4 weeks and schedule a full indoor/outdoor coil wash every 2–3 months.",
      params: {
        target: targetTemp !== null ? targetTemp.toFixed(0) : "",
        ideal: idealRange,
      },
    });
  }

  return items;
}

/**
 * Generates a concise cause + recommendation for a single Alert card on /alerts or Dashboard.
 */
export function analyzeAlertBestPractice({
  alert,
  device,
  prefs = DEFAULT_BEST_PRACTICE_PREFS,
  schedule,
}: {
  alert: Alert;
  device?: Device;
  prefs?: BestPracticePrefs;
  schedule?: AlertSchedule;
}): AlertAdvice {
  const idealRange = `${prefs.idealMin}–${prefs.idealMax}°C`;
  const isOverMax = alert.actualValue > alert.expectedMax;
  const alertDate = new Date(alert.timestamp);
  const hour = alertDate.getHours();

  if (!isOverMax) {
    return {
      causeKey:
        "Sudden current drop on a non-inverter AC often means the compressor failed to engage or tripped its overload protector.",
      actionKey:
        "Check if the AC is blowing warm air (fan only). If yes, switch it off and have a technician inspect the capacitor or compressor.",
    };
  }

  if (schedule?.enabled && !isWithinAlertActiveHours(schedule, alertDate)) {
    return {
      causeKey:
        "Power spiked during quiet hours ({quiet}) — the AC may have been left running overnight or set too cold.",
      actionKey:
        "Check if the AC was left ON after hours, and keep the target temperature at {ideal} during regular operation.",
      params: {
        quiet: `${schedule.activeEnd}–${schedule.activeStart}`,
        ideal: idealRange,
      },
    };
  }

  if (typeof device?.watt === "number" && device.watt > 0 && alert.actualValue > (device.watt / 220) * 1.2) {
    return {
      causeKey:
        "Current ({actual} A) exceeded this AC's rated {watt} W capacity — likely heavy compressor strain, dirty coils, or target temperature set ≤ {threshold}°C.",
      actionKey:
        "Raise target temperature to {ideal}, clean the indoor filter, and schedule a technician check if spikes repeat.",
      params: {
        actual: alert.actualValue.toFixed(2),
        watt: String(device.watt),
        threshold: String(prefs.tooColdThreshold),
        ideal: idealRange,
      },
    };
  }

  if (hour >= 11 && hour <= 15) {
    return {
      causeKey:
        "Midday spike on a non-inverter AC is commonly caused by setting the AC too cold (≤ {threshold}°C), open doors/windows, or heavy afternoon sun.",
      actionKey:
        "Set the AC to {ideal}, close doors/curtains during peak heat, and check that the indoor filter is clean.",
      params: {
        threshold: String(prefs.tooColdThreshold),
        ideal: idealRange,
      },
    };
  }

  return {
    causeKey:
      "Higher power draw than normal can happen when the AC is set too cold (≤ {threshold}°C), filters are dirty, or the outdoor unit is obstructed.",
    actionKey:
      "Check the unit's target temperature (recommended {ideal}), clean the indoor filter, and verify outdoor airflow.",
    params: {
      threshold: String(prefs.tooColdThreshold),
      ideal: idealRange,
    },
  };
}

export const EXTERNAL_CHECKLIST_KEYS: readonly string[] = [
  "Doors or windows left open, or sudden crowd/heat in the room",
  "Dusty indoor air filter or blocked outdoor condenser unit",
  "Low refrigerant (freon), aging capacitor, or PLN voltage drop",
];
