"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { AppShell } from "../components/app-shell";
import { HelpPopover } from "../components/help-popover";
import { useSentrix } from "../lib/sentrix-store";
import { T, useLanguage, type Language } from "../lib/language-context";
import {
  BEST_PRACTICE_EVENT,
  DEFAULT_BEST_PRACTICE_PREFS,
  analyzeAlertBestPractice,
  formatTemplate,
  loadBestPracticePrefs,
  type BestPracticePrefs,
} from "../lib/best-practices";

type DateFilter = "all" | "24h" | "7d";
type StatusFilter = "all" | "unresolved" | "resolved";

function formatRelativeTime(isoString: string, language: Language): string {
  const diffMs = Date.now() - new Date(isoString).getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return language === "id" ? "Baru saja" : "Just now";
  if (diffMins < 60) return language === "id" ? `${diffMins} menit lalu` : `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return language === "id" ? `${diffHours} jam lalu` : `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return language === "id" ? `${diffDays} hari lalu` : `${diffDays}d ago`;
}

function formatExactDate(isoString: string, language: Language): string {
  return new Date(isoString).toLocaleString(language === "id" ? "id-ID" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function AlertsContent() {
  const { t, language } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const {
    ready,
    userId,
    alerts,
    devices,
    groups,
    submitAlertFeedback,
    resolveAlert,
  } = useSentrix();

  const [alertSchedule, setAlertSchedule] = useState<{
    enabled: boolean;
    activeStart: string;
    activeEnd: string;
    days: number[];
  }>({ enabled: true, activeStart: "07:00", activeEnd: "21:00", days: [0, 1, 2, 3, 4, 5, 6] });
  const [bestPracticePrefs, setBestPracticePrefs] = useState<BestPracticePrefs>(DEFAULT_BEST_PRACTICE_PREFS);

  useEffect(() => {
    if (typeof window === "undefined" || !userId) return;
    const loadPrefs = () => setBestPracticePrefs(loadBestPracticePrefs(userId));
    const load = () => {
      try {
        const raw = window.localStorage.getItem(`sentrix_alert_schedule_v1:${userId}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<typeof alertSchedule>;
        setAlertSchedule({
          enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
          activeStart: typeof parsed.activeStart === "string" ? parsed.activeStart : "07:00",
          activeEnd: typeof parsed.activeEnd === "string" ? parsed.activeEnd : "21:00",
          days: Array.isArray(parsed.days) && parsed.days.length > 0 ? parsed.days : [0, 1, 2, 3, 4, 5, 6],
        });
      } catch {
        /* Ignore invalid storage data. */
      }
    };
    const raf = window.requestAnimationFrame(() => {
      load();
      loadPrefs();
    });
    window.addEventListener("sentrix:alert-schedule-changed", load);
    window.addEventListener(BEST_PRACTICE_EVENT, loadPrefs);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("sentrix:alert-schedule-changed", load);
      window.removeEventListener(BEST_PRACTICE_EVENT, loadPrefs);
    };
  }, [userId]);

  const inQuietHours = useMemo(() => {
    if (!alertSchedule.enabled) return false;
    const current = new Date(now);
    if (!alertSchedule.days.includes(current.getDay())) return true;
    const toMin = (hhmm: string) => {
      const [h, m] = hhmm.split(":").map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const cur = current.getHours() * 60 + current.getMinutes();
    const start = toMin(alertSchedule.activeStart);
    const end = toMin(alertSchedule.activeEnd);
    if (start === end) return false;
    const active = start < end ? cur >= start && cur < end : cur >= start || cur < end;
    return !active;
  }, [alertSchedule, now]);

  // Top-bar Filter Controls
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unresolved");

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ src: string; title: string; room?: string } | null>(null);



  function showToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((current) => (current === msg ? null : current));
    }, 4000);
  }

  // Filtered Alert List
  const filteredAlerts = useMemo(() => {
    return alerts
      .filter((alert) => {
        // 1. Date Filter
        if (dateFilter === "24h") {
          const age = now - new Date(alert.timestamp).getTime();
          if (age > 24 * 3_600_000) return false;
        } else if (dateFilter === "7d") {
          const age = now - new Date(alert.timestamp).getTime();
          if (age > 7 * 24 * 3_600_000) return false;
        }

        // 2. Group Filter
        if (groupFilter !== "all" && alert.groupId !== groupFilter) {
          return false;
        }

        // 3. Status Filter
        if (statusFilter === "unresolved" && alert.isResolved) {
          return false;
        }
        if (statusFilter === "resolved" && !alert.isResolved) {
          return false;
        }

        return true;
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [alerts, dateFilter, groupFilter, statusFilter, now]);

  const unresolvedCount = alerts.filter((a) => !a.isResolved && !devices.find(d => d.id === a.deviceId)?.archivedAt).length;

  if (!ready) {
    return (
      <AppShell>
        <p className="py-24 text-center font-mono text-xs text-[var(--text-muted)]">
          {t("Loading…")}
        </p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Header Section */}
        <div>
          <Link
            href="/dashboard"
            data-tour="alerts-back-dashboard"
            className="mb-2 inline-flex min-h-10 items-center text-sm font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
          >
            {t("← Back to Dashboard")}
          </Link>
          <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-[-0.045em] text-[var(--text-primary)] sm:text-2xl">
                {t("Alerts")}
              </h1>
              <HelpPopover label={t("Alerts")} title={t("Alerts")}>
                <p>{t("Showing up to the latest 200 alerts. Filters apply to this recent history.")}</p>
              </HelpPopover>
              {unresolvedCount > 0 && (
                <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 font-mono text-[0.625rem] font-semibold text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/20">
                  {unresolvedCount} {t("Unresolved")}
                </span>
              )}
            </div>
          </div>

          <Link
            href="/settings#alert-schedule"
            className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:border-amber-500/50 ${
              inQuietHours
                ? "border-indigo-400/35 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span aria-hidden="true">{alertSchedule.enabled ? (inQuietHours ? "🌙" : "🔔") : "🔔"}</span>
            <span>
              {alertSchedule.enabled
                ? inQuietHours
                  ? t("Quiet hours until {time}").replace("{time}", alertSchedule.activeStart)
                  : `${t("Alerts ON")} ${alertSchedule.activeStart}–${alertSchedule.activeEnd}`
                : t("Alerts ON 24/7")}
            </span>
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {t("Set hours")} →
            </span>
          </Link>
        </div>
        </div>

        {/* Transient Notification Toast */}
        {toastMessage && (
          <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 font-mono text-xs text-amber-500 shadow-lg animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-2">
              <span>🔔</span>
              <span>{toastMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-amber-500/70 hover:text-amber-500 text-sm font-bold"
            >
              ✕
            </button>
          </div>
        )}

        {/* Filter Controls (Top Bar) */}
        <div data-tour="alerts-filters" className="surface-card rounded-2xl border border-[var(--border)] p-4 shadow-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {/* Filter 1: Date */}
            <div>
              <label
                htmlFor="filter-date"
                className="mb-1 block font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
              >
                {t("Time Range")}
              </label>
              <select
                id="filter-date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as DateFilter)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
              >
                <option value="all">{t("All Dates")}</option>
                <option value="24h">{t("Last 24 Hours")}</option>
                <option value="7d">{t("Last 7 Days")}</option>
              </select>
            </div>

            {/* Filter 2: Group */}
            <div>
              <label
                htmlFor="filter-group"
                className="mb-1 block font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
              >
                {t("Facility Group")}
              </label>
              <select
                id="filter-group"
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
              >
                <option value="all">{t("All Groups")} ({groups.length})</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 3: Status */}
            <div>
              <label
                htmlFor="filter-status"
                className="mb-1 block font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
              >
                {t("Resolution Status")}
              </label>
              <select
                id="filter-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
              >
                <option value="unresolved">{t("Unresolved Active Alerts")}</option>
                <option value="resolved">{t("Resolved History")}</option>
                <option value="all">{t("All Statuses")}</option>
              </select>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-3 text-[0.6875rem] text-[var(--text-muted)] font-mono">
            <span>
              {t("Showing")} {filteredAlerts.length} {t("of")} {alerts.length} {t("total alerts")}
            </span>
            {(dateFilter !== "all" || groupFilter !== "all" || statusFilter !== "unresolved") && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter("all");
                  setGroupFilter("all");
                  setStatusFilter("all");
                }}
                className="text-amber-500 hover:underline"
              >
                {t("Reset Filters")}
              </button>
            )}
          </div>
        </div>

        {/* Chronological Alert Feed */}
        {filteredAlerts.length === 0 ? (
          <div className="surface-card rounded-2xl border border-[var(--border)] py-16 text-center shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500 text-xl font-bold">
              ✓
            </div>
            <h3 className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
              {t("No matching alerts")}
            </h3>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredAlerts.map((alert) => {
              const device = devices.find((d) => d.id === alert.deviceId);
              const group = groups.find((g) => g.id === alert.groupId);

              // Calculate deviation dynamically
              const isOverMax = alert.actualValue > alert.expectedMax;
              const deviationAmps = isOverMax
                ? (alert.actualValue - alert.expectedMax).toFixed(1)
                : (alert.expectedMin - alert.actualValue).toFixed(1);
              const deviationText = isOverMax
                ? `${t("Spiked")} +${deviationAmps}A ${t("above expected bounds")} (${alert.actualValue}A ${t("vs max")} ${alert.expectedMax}A)`
                : `${t("Dropped")} -${deviationAmps}A ${t("below expected bounds")} (${alert.actualValue}A ${t("vs min")} ${alert.expectedMin}A)`;

              return (
                <div
                  key={alert.id}
                  data-context-type="alert"
                  data-context-id={alert.id}
                  data-tour-alert={alert.id}
                  className={`surface-card rounded-2xl border transition shadow-sm ${
                    device?.archivedAt || alert.isResolved
                      ? "border-[var(--border)] opacity-85"
                      : "border-amber-500/30 hover:border-amber-500/50"
                  }`}
                >
                  <div className="p-5 sm:p-6">
                    {/* Card Top Row: Status and Timestamps */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${device?.archivedAt ? "bg-neutral-400" : alert.isResolved ? "bg-emerald-500" : "bg-red-500 animate-pulse"}`} />
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[0.625rem] font-semibold ${
                            device?.archivedAt ? "border border-[var(--border)] bg-[var(--surface-hover)] text-[var(--text-secondary)]" : alert.isResolved
                              ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
                              : "bg-red-500/10 text-red-500 border border-red-500/20"
                          }`}
                        >
                          {t(device?.archivedAt ? "Archived" : alert.isResolved ? "✓ Resolved" : "Active Anomaly")}
                        </span>
                      </div>

                      {/* Timestamp */}
                      <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                        <span className="text-[var(--text-primary)] font-medium">
                          {formatRelativeTime(alert.timestamp, language)}
                        </span>
                        <span>·</span>
                        <span>{formatExactDate(alert.timestamp, language)}</span>
                      </div>
                    </div>

                    {/* Card Middle: Location & Deviation Details */}
                    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-center">
                      <div className="lg:col-span-7 space-y-1.5">
                        {/* Links to Group and Device */}
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {group ? (
                            <Link
                              href={`/dashboard/${group.slug}`}
                              className="font-medium text-[var(--text-secondary)] hover:text-amber-500 transition"
                            >
                              📍 {group.name}
                            </Link>
                          ) : (
                            <span className="text-[var(--text-muted)]">{t("Facility Group")}</span>
                          )}
                          <span className="text-[var(--text-muted)]">/</span>
                          {device && group ? (
                            <Link
                              href={`/dashboard/${group.slug}/${device.id}`}
                              className="font-semibold text-[var(--text-primary)] hover:text-amber-500 transition"
                            >
                              ⚡ {device.unitName || device.name}
                            </Link>
                          ) : (
                            <span className="font-semibold text-[var(--text-primary)]">
                              {device?.unitName || device?.name || t("AC Circuit")}
                            </span>
                          )}
                          {device?.unitName && (
                            <span className="text-[var(--text-secondary)]">
                              ({device.name})
                            </span>
                          )}
                          {device && (
                            <span className="rounded bg-[var(--surface-hover)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--text-muted)]">
                              {device.macAddress}
                            </span>
                          )}
                        </div>

                        {(device?.roomLocation || device?.locationPhotoUrl) && (
                          <div className="flex flex-wrap items-center gap-2.5 pt-0.5 text-xs text-[var(--text-secondary)]">
                            {device.roomLocation && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--canvas)] px-2 py-0.5">
                                🏢 {device.roomLocation}
                              </span>
                            )}
                            {device.locationPhotoUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewPhoto({
                                  src: device.locationPhotoUrl!,
                                  title: device.unitName || device.name,
                                  room: device.roomLocation,
                                })}
                                className="inline-flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--canvas)] p-1.5 pr-3 text-xs font-medium text-amber-600 hover:border-amber-500/50 dark:text-amber-400"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={device.locationPhotoUrl}
                                  alt=""
                                  aria-hidden="true"
                                  className="h-14 w-20 rounded object-cover"
                                />
                                {t("View room photo")}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Deviation Description */}
                        <p className="font-mono text-sm font-medium text-[var(--text-primary)]">
                          {deviationText}
                        </p>
                      </div>

                      {/* Current vs Bounds Metric Box */}
                      <div className="lg:col-span-5 flex items-center justify-start lg:justify-end gap-3 rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-3">
                        <div className="text-left">
                          <p className="font-mono text-[0.5625rem] uppercase tracking-wider text-[var(--text-muted)]">
                            {t("Measured Current")}
                          </p>
                          <p className="font-mono text-lg font-bold text-red-500">
                            {alert.actualValue.toFixed(2)} A
                          </p>
                        </div>
                        <div className="h-8 w-px bg-[var(--border)]" />
                        <div className="text-left">
                          <p className="font-mono text-[0.5625rem] uppercase tracking-wider text-[var(--text-muted)]">
                            {t("Expected Safe Range")}
                          </p>
                          <p className="font-mono text-xs font-semibold text-[var(--text-secondary)]">
                            {alert.expectedMin.toFixed(1)} A – {alert.expectedMax.toFixed(1)} A
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Possible Cause & Non-Inverter Best Practice Advice */}
                    {!device?.archivedAt && !alert.isResolved && (() => {
                      const advice = analyzeAlertBestPractice({
                        alert,
                        device,
                        prefs: bestPracticePrefs,
                        schedule: alertSchedule,
                      });
                      return (
                        <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[0.6875rem] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                              {t("Possible cause & best practice")}
                            </span>
                            <Link
                              href="/settings#ac-preferences"
                              className="text-[0.6875rem] font-medium text-[var(--text-muted)] transition hover:text-amber-500"
                            >
                              {t("Temperature rules")} →
                            </Link>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {formatTemplate(t(advice.causeKey), advice.params)}
                          </p>
                          <p className="mt-1.5 text-xs font-medium text-[var(--text-primary)]">
                            <span className="text-amber-600 dark:text-amber-400">{t("Tip")}: </span>
                            {formatTemplate(t(advice.actionKey), advice.params)}
                          </p>
                        </div>
                      );
                    })()}

                    {/* Card Bottom: Human-in-the-Loop Validation & Actions */}
                    {device?.archivedAt ? <p className="mt-5 border-t border-[var(--border)] pt-4 text-sm text-[var(--text-secondary)]">{t("Archived sensor history")}</p> : <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
                      {/* Only 2 Feedback Options: "Valid Issue" and "False Alarm" */}
                      <div className="flex flex-wrap items-center gap-2">
                        {alert.userFeedback === null ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => { void submitAlertFeedback(alert.id, true).catch(() => {}); }}
                              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-emerald-500 hover:border-emerald-500/40 transition"
                            >
                              {t("Valid Issue")}
                            </button>
                            <button
                              type="button"
                              onClick={() => { void submitAlertFeedback(alert.id, false).catch(() => {}); }}
                              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-amber-500 hover:border-amber-500/40 transition"
                            >
                              {t("False Alarm")}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-xs font-semibold ${
                                alert.userFeedback === true
                                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                  : "bg-blue-500/15 text-blue-400 border border-blue-500/30"
                              }`}
                            >
                              {t(alert.userFeedback === true ? "✓ Feedback: Valid Issue" : "✕ Feedback: False Alarm")}
                            </span>
                            <button
                              type="button"
                              onClick={() => { void submitAlertFeedback(alert.id, !alert.userFeedback).catch(() => {}); }}
                              className="font-mono text-[0.625rem] text-[var(--text-muted)] hover:text-amber-500 underline"
                            >
                              {t("Change")}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Action: Mark as Resolved */}
                      <div className="flex items-center gap-2">
                        {!alert.isResolved ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try { await resolveAlert(alert.id); } catch { return; }
                              showToast(t("Alert #{id} marked as resolved.").replace("{id}", alert.id.slice(-4)));
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#20170a] hover:bg-amber-400 transition"
                          >
                            <span>✓</span>
                            <span>{t("Mark as Resolved")}</span>
                          </button>
                        ) : (
                          <span className="font-mono text-xs text-emerald-500">
                            {t("Resolved")}
                          </span>
                        )}
                      </div>
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {previewPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewPhoto.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewPhoto(null);
          }}
        >
          <div className="surface-card w-full max-w-lg space-y-3 rounded-2xl border border-[var(--border)] p-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-[var(--text-primary)]">{previewPhoto.title}</p>
                {previewPhoto.room && (
                  <p className="text-xs text-[var(--text-secondary)]">📍 {previewPhoto.room}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                aria-label={t("Close dialog")}
                className="flex size-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
              >
                ✕
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewPhoto.src}
              alt={previewPhoto.title}
              className="max-h-[70vh] w-full rounded-xl border border-[var(--border)] object-contain"
            />
          </div>
        </div>
      )}
    </AppShell>
  );
}

export default function AlertsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="py-24 text-center font-mono text-xs text-[var(--text-muted)]">
            <T>Loading…</T>
          </p>
        </AppShell>
      }
    >
      <AlertsContent />
    </Suspense>
  );
}
