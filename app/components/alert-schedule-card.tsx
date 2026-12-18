"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "../lib/language-context";
import { useSentrix } from "../lib/sentrix-store";
import {
  ALERT_SCHEDULE_EVENT,
  DEFAULT_ALERT_SCHEDULE,
  activeTimelineSegments,
  isWithinAlertActiveHours,
  loadAlertSchedule,
  saveAlertSchedule,
  type AlertSchedule,
} from "../lib/alert-schedule";

const PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  hours: string;
  schedule: AlertSchedule;
}> = [
  {
    id: "daytime",
    label: "Daytime (No Night Alerts)",
    hours: "07:00 – 21:00",
    schedule: { enabled: true, activeStart: "07:00", activeEnd: "21:00", days: [0, 1, 2, 3, 4, 5, 6] },
  },
  {
    id: "office",
    label: "Office Hours",
    hours: "08:00 – 18:00",
    schedule: { enabled: true, activeStart: "08:00", activeEnd: "18:00", days: [1, 2, 3, 4, 5] },
  },
  {
    id: "always",
    label: "Always On (24/7)",
    hours: "00:00 – 24:00",
    schedule: { enabled: false, activeStart: "07:00", activeEnd: "21:00", days: [0, 1, 2, 3, 4, 5, 6] },
  },
];

const WEEKDAYS: ReadonlyArray<{ index: number; label: string }> = [
  { index: 1, label: "Mon" },
  { index: 2, label: "Tue" },
  { index: 3, label: "Wed" },
  { index: 4, label: "Thu" },
  { index: 5, label: "Fri" },
  { index: 6, label: "Sat" },
  { index: 0, label: "Sun" },
];

export function AlertScheduleCard() {
  const { t } = useLanguage();
  const { userId } = useSentrix();
  const [schedule, setSchedule] = useState<AlertSchedule>(DEFAULT_ALERT_SCHEDULE);
  const [savedNotice, setSavedNotice] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      setSchedule(loadAlertSchedule(userId));
    });
    const onScheduleChange = () => setSchedule(loadAlertSchedule(userId));
    window.addEventListener(ALERT_SCHEDULE_EVENT, onScheduleChange);
    const clock = window.setInterval(() => setNow(new Date()), 60_000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener(ALERT_SCHEDULE_EVENT, onScheduleChange);
      window.clearInterval(clock);
    };
  }, [userId]);

  function update(next: AlertSchedule) {
    const saved = saveAlertSchedule(userId, next);
    setSchedule(saved);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  }

  function toggleDay(dayIndex: number) {
    const exists = schedule.days.includes(dayIndex);
    if (exists && schedule.days.length === 1) return; // Keep at least 1 active day
    const days = exists
      ? schedule.days.filter((d) => d !== dayIndex)
      : [...schedule.days, dayIndex].sort((a, b) => a - b);
    update({ ...schedule, enabled: true, days });
  }

  const activeNow = isWithinAlertActiveHours(schedule, now);
  const segments = activeTimelineSegments(schedule);
  const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;

  const activePresetId = !schedule.enabled
    ? "always"
    : schedule.activeStart === "07:00" && schedule.activeEnd === "21:00" && schedule.days.length === 7
      ? "daytime"
      : schedule.activeStart === "08:00" &&
          schedule.activeEnd === "18:00" &&
          schedule.days.length === 5 &&
          !schedule.days.includes(0) &&
          !schedule.days.includes(6)
        ? "office"
        : null;

  return (
    <section
      id="alert-schedule"
      data-tour="settings-alert-schedule"
      aria-labelledby="alert-schedule-heading"
      className="surface-card space-y-5 rounded-xl border border-[var(--border)] p-4 sm:p-6"
    >
      {/* Header & Master Sleep Protection Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="alert-schedule-heading" className="text-lg font-semibold sm:text-base">
              {t("Alert Active Hours")}
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold ${
                activeNow
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-indigo-400/35 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300"
              }`}
            >
              <span aria-hidden="true">{activeNow ? "●" : "🌙"}</span>
              {activeNow ? t("Alerts Active Now") : t("Quiet Hours (Sleep Mode)")}
            </span>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            {t("Choose what hours Sentrix can send alerts so nighttime sleep is never disturbed.")}
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5 self-center">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {t("Pause alerts at night")}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={schedule.enabled}
            aria-label={t("Pause alerts at night")}
            onClick={() => update({ ...schedule, enabled: !schedule.enabled })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
              schedule.enabled
                ? "border-amber-500 bg-amber-500"
                : "border-[var(--border)] bg-[var(--canvas)]"
            }`}
          >
            <span
              className={`inline-block size-4 transform rounded-full bg-white shadow transition-transform ${
                schedule.enabled ? "translate-x-5" : "translate-x-1"
              }`}
            />
          </button>
        </label>
      </div>

      {/* Quick Presets */}
      <div className="space-y-2">
        <p className="font-mono text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t("Quick Presets")}
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {PRESETS.map((preset) => {
            const selected = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => update(preset.schedule)}
                className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition ${
                  selected
                    ? "border-amber-500/60 bg-amber-500/10 text-[var(--text-primary)]"
                    : "border-[var(--border)] bg-[var(--canvas)]/60 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="text-xs font-semibold">{t(preset.label)}</span>
                <span className="mt-0.5 font-mono text-[0.6875rem] text-[var(--text-muted)]">
                  {preset.hours}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Visual 24-Hour Day / Night Timeline */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/70 p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-amber-500" />
              {t("Alerts ON")}:{" "}
              <span className="font-mono">
                {schedule.enabled ? `${schedule.activeStart} – ${schedule.activeEnd}` : "00:00 – 24:00"}
              </span>
            </span>
            {schedule.enabled && (
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-indigo-500/45" />
                {t("Sleep / Quiet")}:{" "}
                <span className="font-mono">
                  {schedule.activeEnd} – {schedule.activeStart}
                </span>
              </span>
            )}
          </div>
          {savedNotice && (
            <span role="status" className="font-mono text-[0.6875rem] font-semibold text-emerald-600 dark:text-emerald-400">
              ✓ {t("Saved")}
            </span>
          )}
        </div>

        {/* 24h bar */}
        <div className="relative h-4 w-full overflow-hidden rounded-full bg-indigo-950/50 ring-1 ring-inset ring-[var(--border)]">
          {segments.map((seg, idx) => (
            <div
              key={idx}
              className="absolute bottom-0 top-0 rounded-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-300"
              style={{ left: `${seg.leftPct}%`, width: `${seg.widthPct}%` }}
            />
          ))}
          {/* Live current time marker */}
          <div
            title={t("Current time")}
            className="absolute bottom-0 top-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]"
            style={{ left: `${nowPct}%` }}
          />
        </div>

        <div className="mt-1.5 flex justify-between font-mono text-[0.625rem] text-[var(--text-muted)]">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
      </div>

      {/* Custom Time Range & Days (shown when quiet-hours schedule is enabled) */}
      {schedule.enabled && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                {t("Turn alerts ON from")}
              </span>
              <input
                type="time"
                value={schedule.activeStart}
                onChange={(e) => {
                  if (e.target.value) update({ ...schedule, activeStart: e.target.value });
                }}
                className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                {t("Mute alerts starting at (Quiet hours)")}
              </span>
              <input
                type="time"
                value={schedule.activeEnd}
                onChange={(e) => {
                  if (e.target.value) update({ ...schedule, activeEnd: e.target.value });
                }}
                className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              {t("Active days")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day) => {
                const active = schedule.days.includes(day.index);
                return (
                  <button
                    key={day.index}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(day.index)}
                    className={`min-h-9 min-w-11 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-400"
                        : "border-[var(--border)] bg-[var(--canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t(day.label)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <p className="rounded-lg border border-[var(--border)] bg-[var(--canvas)]/50 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        {schedule.enabled
          ? t("Anomalies detected during quiet hours ({start} – {end}) are still safely saved in your Alerts history, without waking you up.")
              .replace("{start}", schedule.activeEnd)
              .replace("{end}", schedule.activeStart)
          : t("Alerts are active 24/7, including overnight. Turn on Pause alerts at night to protect your sleep.")}
      </p>
    </section>
  );
}
