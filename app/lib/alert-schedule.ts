export type AlertSchedule = {
  /** When true, alerts are only active during [activeStart, activeEnd] on selected days (quiet at night). */
  enabled: boolean;
  /** 24-hour HH:MM start time when alerts turn ON (e.g. "07:00"). */
  activeStart: string;
  /** 24-hour HH:MM end time when alerts turn OFF for quiet/sleep hours (e.g. "21:00"). */
  activeEnd: string;
  /** Active weekdays (0 = Sunday .. 6 = Saturday). */
  days: number[];
};

export const ALERT_SCHEDULE_STORAGE_PREFIX = "sentrix_alert_schedule_v1:";
export const ALERT_SCHEDULE_EVENT = "sentrix:alert-schedule-changed";

export const DEFAULT_ALERT_SCHEDULE: AlertSchedule = {
  enabled: true,
  activeStart: "07:00",
  activeEnd: "21:00",
  days: [0, 1, 2, 3, 4, 5, 6],
};

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseMinutes(hhmm: string): number {
  const match = TIME_PATTERN.exec(hhmm);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function sanitizeAlertSchedule(raw: unknown): AlertSchedule {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_ALERT_SCHEDULE };
  const record = raw as Partial<AlertSchedule>;
  const enabled = typeof record.enabled === "boolean" ? record.enabled : DEFAULT_ALERT_SCHEDULE.enabled;
  const activeStart =
    typeof record.activeStart === "string" && TIME_PATTERN.test(record.activeStart)
      ? record.activeStart
      : DEFAULT_ALERT_SCHEDULE.activeStart;
  const activeEnd =
    typeof record.activeEnd === "string" && TIME_PATTERN.test(record.activeEnd)
      ? record.activeEnd
      : DEFAULT_ALERT_SCHEDULE.activeEnd;
  const validDays = Array.isArray(record.days)
    ? [...new Set(record.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : DEFAULT_ALERT_SCHEDULE.days;

  return {
    enabled,
    activeStart,
    activeEnd,
    days: validDays.length > 0 ? validDays : DEFAULT_ALERT_SCHEDULE.days,
  };
}

export function loadAlertSchedule(userId: string | null | undefined): AlertSchedule {
  if (typeof window === "undefined" || !userId) return { ...DEFAULT_ALERT_SCHEDULE };
  try {
    const raw = window.localStorage.getItem(`${ALERT_SCHEDULE_STORAGE_PREFIX}${userId}`);
    if (!raw) return { ...DEFAULT_ALERT_SCHEDULE };
    return sanitizeAlertSchedule(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ALERT_SCHEDULE };
  }
}

export function saveAlertSchedule(userId: string | null | undefined, schedule: AlertSchedule): AlertSchedule {
  const clean = sanitizeAlertSchedule(schedule);
  if (typeof window === "undefined" || !userId) return clean;
  try {
    window.localStorage.setItem(`${ALERT_SCHEDULE_STORAGE_PREFIX}${userId}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(ALERT_SCHEDULE_EVENT, { detail: clean }));
  } catch {
    /* Ignore storage access errors in private browsing. */
  }
  return clean;
}

/** Returns true when alerts should actively notify right now (outside quiet/sleep hours). */
export function isWithinAlertActiveHours(schedule: AlertSchedule, now = new Date()): boolean {
  if (!schedule.enabled) return true;
  if (!schedule.days.includes(now.getDay())) return false;

  const currentMin = now.getHours() * 60 + now.getMinutes();
  const startMin = parseMinutes(schedule.activeStart);
  const endMin = parseMinutes(schedule.activeEnd);

  if (startMin === endMin) return true;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight active window (e.g. 20:00 -> 06:00)
  return currentMin >= startMin || currentMin < endMin;
}

/** Returns timeline bar segments (0..100%) representing active alert hours on a 00:00-24:00 bar. */
export function activeTimelineSegments(schedule: AlertSchedule): Array<{ leftPct: number; widthPct: number }> {
  if (!schedule.enabled) return [{ leftPct: 0, widthPct: 100 }];
  const startMin = parseMinutes(schedule.activeStart);
  const endMin = parseMinutes(schedule.activeEnd);
  if (startMin === endMin) return [{ leftPct: 0, widthPct: 100 }];

  const toPct = (minutes: number) => (minutes / 1440) * 100;
  if (startMin < endMin) {
    return [{ leftPct: toPct(startMin), widthPct: toPct(endMin - startMin) }];
  }
  return [
    { leftPct: 0, widthPct: toPct(endMin) },
    { leftPct: toPct(startMin), widthPct: toPct(1440 - startMin) },
  ];
}
