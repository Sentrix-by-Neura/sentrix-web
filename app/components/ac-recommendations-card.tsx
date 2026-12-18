"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLanguage } from "../lib/language-context";
import { useSentrix, type Alert, type Device } from "../lib/sentrix-store";
import type { OperatingReading } from "../lib/sentrix-api";
import {
  ALERT_SCHEDULE_EVENT,
  DEFAULT_ALERT_SCHEDULE,
  loadAlertSchedule,
  type AlertSchedule,
} from "../lib/alert-schedule";
import {
  BEST_PRACTICE_EVENT,
  DEFAULT_BEST_PRACTICE_PREFS,
  EXTERNAL_CHECKLIST_KEYS,
  analyzeSensorBestPractices,
  formatTemplate,
  loadBestPracticePrefs,
  type BestPracticePrefs,
  type RecommendationSeverity,
} from "../lib/best-practices";

const SEVERITY_STYLE: Record<
  RecommendationSeverity,
  { border: string; badge: string; dot: string; labelKey: string }
> = {
  critical: {
    border: "border-red-500/35 bg-red-500/[0.04]",
    badge: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
    dot: "bg-red-500",
    labelKey: "Action Needed",
  },
  warning: {
    border: "border-amber-500/35 bg-amber-500/[0.05]",
    badge: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    dot: "bg-amber-500",
    labelKey: "Check Recommended",
  },
  tip: {
    border: "border-indigo-400/35 bg-indigo-500/[0.05]",
    badge: "border-indigo-400/35 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300",
    dot: "bg-indigo-400",
    labelKey: "Tip",
  },
  good: {
    border: "border-emerald-500/30 bg-emerald-500/[0.04]",
    badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    dot: "bg-emerald-500",
    labelKey: "Optimal",
  },
};

export function AcRecommendationsCard({
  device,
  reading,
  alerts,
}: {
  device: Device;
  reading: OperatingReading | null;
  alerts: Alert[];
}) {
  const { t } = useLanguage();
  const { userId } = useSentrix();
  const [prefs, setPrefs] = useState<BestPracticePrefs>(DEFAULT_BEST_PRACTICE_PREFS);
  const [schedule, setSchedule] = useState<AlertSchedule>(DEFAULT_ALERT_SCHEDULE);

  useEffect(() => {
    const loadAll = () => {
      setPrefs(loadBestPracticePrefs(userId));
      setSchedule(loadAlertSchedule(userId));
    };
    const raf = window.requestAnimationFrame(loadAll);
    window.addEventListener(BEST_PRACTICE_EVENT, loadAll);
    window.addEventListener(ALERT_SCHEDULE_EVENT, loadAll);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener(BEST_PRACTICE_EVENT, loadAll);
      window.removeEventListener(ALERT_SCHEDULE_EVENT, loadAll);
    };
  }, [userId]);

  const recommendations = useMemo(
    () => analyzeSensorBestPractices({ device, reading, alerts, prefs, schedule }),
    [alerts, device, prefs, reading, schedule]
  );

  const hasIssue = recommendations.some(
    (item) => item.severity === "critical" || item.severity === "warning"
  );

  return (
    <section
      aria-label={t("Best Practice & Quick Diagnosis")}
      className="surface-card rounded-2xl border border-[var(--border)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
            {t("Best Practice & Quick Diagnosis")}
          </h2>
          <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[0.625rem] font-semibold text-amber-700 dark:text-amber-400">
            {t("Non-Inverter AC")}
          </span>
        </div>
        <Link
          href="/settings#ac-preferences"
          className="text-xs font-medium text-amber-600 transition hover:text-amber-500 dark:text-amber-400"
        >
          {t("Adjust temperature rules")} →
        </Link>
      </div>

      <div className="mt-4 space-y-3">
        {recommendations.map((item) => {
          const style = SEVERITY_STYLE[item.severity];
          return (
            <div
              key={item.id}
              className={`rounded-xl border p-3.5 sm:p-4 ${style.border}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[0.625rem] font-semibold ${style.badge}`}
                >
                  <span aria-hidden="true" className={`size-1.5 rounded-full ${style.dot}`} />
                  {t(style.labelKey)}
                </span>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  {formatTemplate(t(item.titleKey), item.params)}
                </h3>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {formatTemplate(t(item.bodyKey), item.params)}
              </p>
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                <span className="text-amber-600 dark:text-amber-400">{t("Recommended action")}: </span>
                {formatTemplate(t(item.actionKey), item.params)}
              </p>
            </div>
          );
        })}
      </div>

      {hasIssue && (
        <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--canvas)]/60 p-3.5">
          <p className="font-mono text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t("Also check manually (not measured by sensor)")}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[var(--text-secondary)]">
            {EXTERNAL_CHECKLIST_KEYS.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
