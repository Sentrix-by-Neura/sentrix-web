"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useSentrix, hasRecentContact, type Alert, type Device, type Group } from "../lib/sentrix-store";
import { useConfirm } from "../components/confirm-modal";
import { HelpPopover } from "../components/help-popover";
import { useLanguage } from "../lib/language-context";
import {
  DEFAULT_BEST_PRACTICE_PREFS,
  analyzeAlertBestPractice,
  formatTemplate,
  loadBestPracticePrefs,
} from "../lib/best-practices";

type AnomalyWindow = "24h" | "7d";

const WINDOW_MS: Record<AnomalyWindow, number> = {
  "24h": 24 * 3_600_000,
  "7d": 7 * 24 * 3_600_000,
};

/** Alerts in the current window vs. the window before it. Reads the clock: client only. */
function anomalyStats(alerts: Alert[], window: AnomalyWindow) {
  const now = Date.now();
  const span = WINDOW_MS[window];
  let current = 0;
  let previous = 0;
  for (const alert of alerts) {
    const age = now - new Date(alert.timestamp).getTime();
    if (age < span) current++;
    else if (age < 2 * span) previous++;
  }
  return { current, previous };
}

const pad = (n: number) => n.toString().padStart(2, "0");
const ESTIMATED_DAILY_AC_HOURS = 8;
const ESTIMATED_TARIFF_IDR_PER_KWH = 1700;

function HealthScoreRing({
  score,
  tone,
}: {
  score: number | null;
  tone: "good" | "attention" | "warning" | "empty";
}) {
  const { t } = useLanguage();
  const radius = 30;
  const circumference = 2 * Math.PI * radius;
  const safeScore = score === null ? 0 : Math.max(0, Math.min(100, score));
  const strokeDashoffset = circumference - (safeScore / 100) * circumference;

  const strokeClass =
    tone === "good"
      ? "text-emerald-500"
      : tone === "attention"
        ? "text-red-500"
        : tone === "warning"
          ? "text-amber-500"
          : "text-[var(--border)]";

  return (
    <div
      className="relative flex size-20 shrink-0 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--canvas)]/80"
      aria-label={
        score === null
          ? t("AC health score unavailable")
          : t("AC health score {score} percent").replace("{score}", String(safeScore))
      }
    >
      <svg viewBox="0 0 76 76" className="size-[68px] -rotate-90" aria-hidden="true">
        <circle
          cx="38"
          cy="38"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          className="text-[var(--border)]"
        />
        <circle
          cx="38"
          cy="38"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className={`transition-all duration-500 ease-out ${strokeClass}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono text-base font-bold leading-none tracking-tight text-[var(--text-primary)]">
          {score === null ? "—" : `${safeScore}%`}
        </span>
        <span className="mt-0.5 font-mono text-[0.5625rem] uppercase tracking-wider text-[var(--text-muted)]">
          {t("Health")}
        </span>
      </div>
    </div>
  );
}

function DailySummaryCard({
  groups,
  devices,
  alerts,
  onlineCount,
  unresolvedAlerts,
}: {
  groups: Group[];
  devices: Device[];
  alerts: Alert[];
  onlineCount: number;
  unresolvedAlerts: Alert[];
}) {
  const { t, language } = useLanguage();
  const { userId } = useSentrix();
  const bestPracticePrefs = loadBestPracticePrefs(userId ?? null);
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTodayMs = startOfToday.getTime();
  const startOfMonthMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  const todayAlerts = alerts.filter((a) => new Date(a.timestamp).getTime() >= startOfTodayMs);
  const todayCount = todayAlerts.length;
  const todayUnresolved = todayAlerts.filter((a) => !a.isResolved).length;
  const todayResolved = todayCount - todayUnresolved;

  const monthAlerts = alerts.filter((a) => new Date(a.timestamp).getTime() >= startOfMonthMs);
  const monthResolvedSpikes = monthAlerts.filter((a) => a.isResolved && a.actualValue > a.expectedMax).length;
  const activeSpikes = unresolvedAlerts.filter((a) => a.actualValue > a.expectedMax).length;

  const anomalyPool = todayAlerts.length > 0 ? todayAlerts : unresolvedAlerts;
  const spikeCount = anomalyPool.filter((a) => a.actualValue > a.expectedMax).length;
  const dropCount = anomalyPool.filter((a) => a.actualValue < a.expectedMin).length;

  const onlineDevices = devices.filter(hasRecentContact);
  const offlineDevices = devices.filter((d) => !hasRecentContact(d));
  const offlineCount = offlineDevices.length;
  const activeMonitoringCount = onlineDevices.filter((d) => d.status === "ACTIVE").length;
  const calibratingCount = onlineDevices.filter((d) => d.status === "CALIBRATING").length;
  const feedbackReviewedCount = alerts.filter((a) => a.userFeedback !== null).length;

  const affectedDeviceIds = new Set(unresolvedAlerts.map((a) => a.deviceId));
  const affectedCount = affectedDeviceIds.size;

  const latestUnresolved = [...unresolvedAlerts].sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0] ?? null;
  const topIssueDevice = latestUnresolved ? devices.find((d) => d.id === latestUnresolved.deviceId) ?? null : null;
  const topIssueGroup = topIssueDevice ? groups.find((g) => g.id === topIssueDevice.groupId) ?? null : null;
  const topIssueAdvice = latestUnresolved
    ? analyzeAlertBestPractice({
        alert: latestUnresolved,
        device: topIssueDevice ?? undefined,
        prefs: bestPracticePrefs ?? DEFAULT_BEST_PRACTICE_PREFS,
      })
    : null;
  const firstOfflineDevice = offlineDevices[0] ?? null;
  const firstOfflineGroup = firstOfflineDevice ? groups.find((g) => g.id === firstOfflineDevice.groupId) ?? null : null;

  // Overall AC Health Score (0-100%)
  const healthScore =
    devices.length === 0
      ? null
      : Math.max(
          15,
          Math.min(
            100,
            Math.round(
              100 -
                (offlineCount / devices.length) * 35 -
                Math.min(affectedCount, devices.length) * 22 -
                Math.max(0, unresolvedAlerts.length - affectedCount) * 5
            )
          )
        );

  // Transparent estimated electricity savings this month (%)
  const onlineRatio = devices.length > 0 ? onlineCount / devices.length : 0;
  const baseSavingsPct = devices.length > 0 ? Math.round(onlineRatio * 8) : 0;
  const resolvedBonusPct = Math.min(10, monthResolvedSpikes * 3);
  const activeSpikePenaltyPct = Math.min(4, activeSpikes * 2);
  const estimatedSavingsPct =
    devices.length === 0
      ? 0
      : Math.max(activeMonitoringCount > 0 ? 3 : 0, Math.min(18, baseSavingsPct + resolvedBonusPct - activeSpikePenaltyPct));
  const potentialExtraPct = activeSpikes > 0 ? Math.min(6, activeSpikes * 3) : 0;

  const totalMonitoredWatt = devices.reduce((sum, d) => sum + (typeof d.watt === "number" && d.watt > 0 ? d.watt : 0), 0);
  const monthlyKwhBaseline = (totalMonitoredWatt / 1000) * ESTIMATED_DAILY_AC_HOURS * 30;
  const estimatedSavedKwh = Math.round(monthlyKwhBaseline * (estimatedSavingsPct / 100));
  const estimatedSavedIdr = Math.round((estimatedSavedKwh * ESTIMATED_TARIFF_IDR_PER_KWH) / 1000) * 1000;
  const formattedIdr = estimatedSavedIdr.toLocaleString(language === "id" ? "id-ID" : "en-US");

  // AI Condition Status
  type AiMode = "active" | "learning" | "standby";
  const aiMode: AiMode =
    activeMonitoringCount > 0
      ? "active"
      : calibratingCount > 0
        ? "learning"
        : "standby";

  type Tone = "good" | "attention" | "warning" | "empty";
  let tone: Tone = "good";
  let statusBadge = t("All Good");
  let headline = t("All AC units are running normally");
  let leadText =
    todayResolved > 0
      ? t("All electrical anomalies today have already been checked and resolved.")
      : t("No unusual electrical activity detected today. No action needed.");

  if (devices.length === 0) {
    tone = "empty";
    statusBadge = t("Getting Started");
    headline = t("No AC units are being monitored yet");
    leadText = t("Create a location group and connect your first sensor to receive simple daily health updates.");
  } else if (unresolvedAlerts.length > 0) {
    tone = "attention";
    statusBadge = t("Needs Attention");
    headline =
      affectedCount === 1
        ? t("1 AC unit needs a check")
        : t("{count} AC units need a check").replace("{count}", String(affectedCount));
    leadText =
      todayCount > 0
        ? t("Sentrix spotted unusual electricity usage today that may point to a dirty filter, icing, or heavy AC load.")
        : t("There are still unresolved electrical anomalies waiting to be checked by your team.");
  } else if (offlineCount > 0) {
    tone = "warning";
    statusBadge = t("Check Connection");
    headline =
      offlineCount === 1
        ? t("1 AC sensor is not sending updates")
        : t("{count} AC sensors are not sending updates").replace("{count}", String(offlineCount));
    leadText = t("No electrical anomalies detected today, but please check power or Wi-Fi on offline units.");
  }

  const toneStyles: Record<Tone, { border: string; glow: string; badge: string; dot: string }> = {
    good: {
      border: "border-emerald-500/30",
      glow: "from-emerald-500/[0.06] via-transparent to-transparent",
      badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      dot: "bg-emerald-500",
    },
    attention: {
      border: "border-amber-500/45",
      glow: "from-amber-500/[0.08] via-transparent to-transparent",
      badge: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
      dot: "bg-red-500 animate-pulse",
    },
    warning: {
      border: "border-amber-500/35",
      glow: "from-amber-500/[0.06] via-transparent to-transparent",
      badge: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
      dot: "bg-amber-500",
    },
    empty: {
      border: "border-[var(--border)]",
      glow: "from-amber-500/[0.04] via-transparent to-transparent",
      badge: "border-[var(--border)] bg-[var(--canvas)] text-[var(--text-secondary)]",
      dot: "bg-[var(--text-muted)]",
    },
  };

  let anomalyExplanation = t("No unusual power spikes or drops today.");
  if (todayCount > 0) {
    if (spikeCount > 0 && dropCount > 0) {
      anomalyExplanation = t("Power both spiked higher and dropped lower than normal.");
    } else if (spikeCount > 0) {
      anomalyExplanation = t("Electricity usage spiked higher than usual — could be dirty filters or heavy load.");
    } else if (dropCount > 0) {
      anomalyExplanation = t("Electricity usage dropped lower than usual — check AC power or cooling.");
    } else {
      anomalyExplanation = t("Unusual electrical behavior was recorded today.");
    }
  } else if (unresolvedAlerts.length > 0) {
    anomalyExplanation = t("{count} unresolved anomaly from earlier still needs review.").replace(
      "{count}",
      String(unresolvedAlerts.length)
    );
  }

  const style = toneStyles[tone];

  return (
    <section
      data-tour="daily-summary"
      aria-label={t("Today's Summary")}
      className={`surface-card relative mb-5 overflow-hidden rounded-2xl border bg-gradient-to-br p-5 shadow-sm sm:p-6 ${style.border} ${style.glow}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <HealthScoreRing score={healthScore} tone={tone} />
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow">{t("Today's Summary")}</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold ${style.badge}`}
              >
                <span aria-hidden="true" className={`size-1.5 rounded-full ${style.dot}`} />
                {statusBadge}
              </span>
            </div>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl">
              {headline}
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
              {leadText}
            </p>
          </div>
        </div>

        {unresolvedAlerts.length > 0 && (
          <Link
            href="/alerts"
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#20170a] shadow-sm shadow-amber-500/20 transition hover:bg-amber-400"
          >
            {t("Review Alerts")}
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Electrical anomalies today */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/75 p-3.5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            {t("Electrical anomalies today")}
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-semibold leading-none tracking-tight ${
                todayCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {todayCount}
            </span>
            {todayUnresolved > 0 && (
              <span className="rounded-md bg-red-500/10 px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold text-red-600 dark:text-red-400">
                {t("{count} unchecked").replace("{count}", String(todayUnresolved))}
              </span>
            )}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            {anomalyExplanation}
          </p>
        </div>

        {/* 2. Estimated monthly electricity savings */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/75 p-3.5">
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {t("Est. savings this month")}
              </p>
              <HelpPopover
                label={t("How savings are estimated")}
                title={t("How savings are estimated")}
              >
                <p>
                  {t("Estimated from healthy AC monitoring uptime, resolved power spikes this month, and your AC's rated wattage (~8 hrs/day at ~Rp 1,700/kWh). Actual bills vary by usage.")}
                </p>
              </HelpPopover>
            </div>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[0.5625rem] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              {t("Est.")}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold leading-none tracking-tight text-emerald-600 dark:text-emerald-400">
              {devices.length === 0 ? "0%" : `~${estimatedSavingsPct}%`}
            </span>
            {totalMonitoredWatt > 0 && estimatedSavedKwh > 0 && (
              <span className="font-mono text-[0.6875rem] font-medium text-[var(--text-secondary)]">
                ~{estimatedSavedKwh} kWh · ~Rp {formattedIdr}
              </span>
            )}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]" aria-hidden="true">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-500"
              style={{ width: `${Math.min(100, Math.round((estimatedSavingsPct / 18) * 100))}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {devices.length === 0
              ? t("Connect an AC sensor to track monthly electricity efficiency.")
              : potentialExtraPct > 0
                ? t("Fix active alerts to unlock ~{pct}% more estimated savings.").replace("{pct}", String(potentialExtraPct))
                : totalMonitoredWatt === 0
                  ? t("Add AC wattage in sensor settings to see estimated Rp & kWh.")
                  : t("From keeping your AC running efficiently without waste.")}
          </p>
        </div>

        {/* 3. AI Guardian Condition Status */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/75 p-3.5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            {t("AI guardian status")}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${
                aiMode === "active"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : aiMode === "learning"
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${
                  aiMode === "active"
                    ? "bg-emerald-500 animate-pulse"
                    : aiMode === "learning"
                      ? "bg-amber-500 animate-pulse"
                      : "bg-[var(--text-muted)]"
                }`}
              />
              {aiMode === "active"
                ? t("AI Active")
                : aiMode === "learning"
                  ? t("AI Learning")
                  : t("AI Standby")}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            {aiMode === "active"
              ? calibratingCount > 0
                ? t("Guarding {active} AC 24/7 · {calibrating} still learning 7-day pattern.")
                    .replace("{active}", String(activeMonitoringCount))
                    .replace("{calibrating}", String(calibratingCount))
                : t("Watching {online} of {total} AC units 24/7 for abnormal spikes or drops.")
                    .replace("{online}", String(onlineCount))
                    .replace("{total}", String(devices.length))
              : aiMode === "learning"
                ? t("Learning normal 7-day electricity habits for {count} AC unit(s).").replace("{count}", String(calibratingCount))
                : t("Waiting for an online AC sensor to begin automatic AI checks.")}
          </p>
          {feedbackReviewedCount > 0 && (
            <p className="mt-1 font-mono text-[0.6875rem] text-amber-600 dark:text-amber-400">
              {t("Trained with {count} alert review(s)").replace("{count}", String(feedbackReviewedCount))}
            </p>
          )}
        </div>

        {/* 4. Plain next action */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/75 p-3.5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            {t("What to do next")}
          </p>
          {topIssueDevice ? (
            <>
              <p className="mt-2 text-sm font-semibold text-[var(--text-primary)] line-clamp-1">
                {topIssueDevice.unitName || topIssueDevice.name}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                {topIssueAdvice
                  ? formatTemplate(t(topIssueAdvice.actionKey), topIssueAdvice.params)
                  : topIssueDevice.roomLocation
                    ? `${topIssueDevice.roomLocation} — ${t("Have a technician inspect this unit.")}`
                    : t("Have a technician inspect this AC unit.")}
              </p>
              {topIssueGroup && (
                <Link
                  href={`/dashboard/${topIssueGroup.slug}/${topIssueDevice.id}`}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:text-amber-500 dark:text-amber-400"
                >
                  {t("Open AC unit")}
                  <span aria-hidden="true">→</span>
                </Link>
              )}
            </>
          ) : firstOfflineDevice ? (
            <>
              <p className="mt-2 text-sm font-semibold text-[var(--text-primary)] line-clamp-1">
                {firstOfflineDevice.unitName || firstOfflineDevice.name}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                {t("Check that this sensor has power and your Wi-Fi router is online.")}
              </p>
              {firstOfflineGroup && (
                <Link
                  href={`/dashboard/${firstOfflineGroup.slug}/${firstOfflineDevice.id}`}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:text-amber-500 dark:text-amber-400"
                >
                  {t("Check sensor")}
                  <span aria-hidden="true">→</span>
                </Link>
              )}
            </>
          ) : devices.length === 0 ? (
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              {t("Click + Add Group above to create your first room or floor.")}
            </p>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              {t("Everything looks healthy right now — no technician visit needed.")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const { createGroup } = useSentrix();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const name = String(formData.get("name") ?? "").trim();
    if (!name || pending) return;
    setPending(true); setError("");
    try { await createGroup(name); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not create group."); }
    finally { setPending(false); }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="surface-card w-full max-w-sm rounded-2xl border border-[var(--border)] p-5 shadow-2xl sm:p-6"
      >
        <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">{t("Add Group")}</h2>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
            {t("Group Name")}
          </span>
          <input
            maxLength={100}
            id="group-name"
            name="name"
            autoFocus
            required
            placeholder={t("e.g. Server Room AC")}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-amber-500"
          />
        </label>
        {error && <p role="alert" className="mt-3 text-sm text-red-500">{t(error)}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
          >
            {t("Cancel")}
          </button>
          <button
            disabled={pending}
            id="create-group-submit"
            type="submit"
            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#20170a] hover:bg-amber-400 transition"
          >
            {t("Add Group")}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function DashboardPage() {
  const { t } = useLanguage();
  const { ready, groups, devices, alerts, deleteGroup } = useSentrix();
  const [anomalyWindow, setAnomalyWindow] = useState<AnomalyWindow>("24h");
  const [showCreate, setShowCreate] = useState(false);
  const confirm = useConfirm();

  if (!ready) {
    return (
      <p className="py-24 text-center font-mono text-xs text-[var(--text-muted)]">
        {t("Loading workspace…")}
      </p>
    );
  }

  const currentDevices = devices.filter(d => !d.archivedAt);
  const currentIds = new Set(currentDevices.map(d => d.id));
  const currentAlerts = alerts.filter(a => currentIds.has(a.deviceId));
  const online = currentDevices.filter(hasRecentContact).length;
  const offline = currentDevices.length - online;
  const unresolved = currentAlerts.filter((a) => !a.isResolved);
  const { current, previous } = anomalyStats(currentAlerts, anomalyWindow);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 md:mb-8">
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.045em] sm:text-2xl">{t("Global Overview")}</h1>
        </div>
        <button
          id="create-group-button"
          type="button"
          data-tour="add-group"
          onClick={() => setShowCreate(true)}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-amber-500 px-4 text-xs font-semibold text-[#20170a] shadow-sm shadow-amber-500/20 transition hover:bg-amber-400"
        >
          <span aria-hidden="true" className="text-base leading-none">+</span>
          {t("Add Group")}
        </button>
      </div>

      <DailySummaryCard
        groups={groups}
        devices={currentDevices}
        alerts={currentAlerts}
        onlineCount={online}
        unresolvedAlerts={unresolved}
      />

      <section data-tour="overview-metrics" className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2" aria-label={t("Global health overview")}>
        <article className="surface-card rounded-xl border border-[var(--border)] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-1.5">
            <h2 className="eyebrow">{t("Device contact")}</h2>
            <HelpPopover label={t("Device contact")} title={t("Device contact")}>
              <dl className="space-y-1.5">
                <div>
                  <dt className="inline font-medium text-emerald-600 dark:text-emerald-400">{t("Recent contact")}: </dt>
                  <dd className="inline">{t("online and sending readings.")}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-[var(--text-primary)]">{t("Awaiting contact")}: </dt>
                  <dd className="inline">{t("no recent signal — check power or Wi-Fi.")}</dd>
                </div>
              </dl>
            </HelpPopover>
          </div>
          <p className="mt-2 font-mono text-2xl leading-none tracking-[-0.06em] sm:text-[1.75rem]">
            <span className="text-emerald-600 dark:text-emerald-400">{pad(online)}</span>
            <span className="ml-1.5 text-sm tracking-normal text-[var(--text-secondary)] sm:text-xs">{t("Recent contact")}</span>
            <span className="mx-2 text-[var(--text-muted)]">/</span>
            <span className={offline ? "text-red-500" : ""}>{pad(offline)}</span>
            <span className="ml-1.5 text-sm tracking-normal text-[var(--text-secondary)] sm:text-xs">{t("Awaiting contact")}</span>
          </p>
          <p className="mt-2 font-mono text-xs text-[var(--text-muted)]">
            {currentDevices.length} {t("sensors registered")}
          </p>
        </article>

        <article className="surface-card rounded-xl border border-[var(--border)] px-5 py-4 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="eyebrow">{t("Recent anomalies")}</h2>
            <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--canvas)] p-0.5">
              {(["24h", "7d"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setAnomalyWindow(option)}
                  aria-pressed={anomalyWindow === option}
                  className={`rounded px-2 py-0.5 font-mono text-[0.625rem] transition ${
                    anomalyWindow === option
                      ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-sm"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t(option)}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-2 flex items-baseline gap-2 font-mono text-[1.75rem] leading-none tracking-[-0.06em]">
            {pad(current)}
            {current !== previous && (
              <span
                className={`text-base ${current > previous ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}
                aria-label={t(current > previous ? "Trending up" : "Trending down")}
              >
                {current > previous ? "↑" : "↓"}
              </span>
            )}
          </p>
          <p className="mt-2 font-mono text-[0.625rem] text-[var(--text-muted)]">
            {t("vs")} {previous} {t("in the previous")} {t(anomalyWindow)}
          </p>
        </article>
      </section>

      <section data-tour="groups-section" className="mt-8 md:mt-10" aria-label={t("Groups")}>
        <div className="mb-4 flex items-center gap-2.5">
          <h2 className="eyebrow">{t("Groups")}</h2>
          <span className="rounded-md border border-[var(--border)] px-1.5 py-0.5 font-mono text-[0.5625rem] text-[var(--text-muted)]">
            {pad(groups.length)}
          </span>
        </div>
        {groups.length === 0 ? (
          <div className="surface-card rounded-xl border border-[var(--border)] px-5 py-12 text-center text-sm text-[var(--text-muted)]">
            {t('No groups yet. Click “+ Add Group” to create one.')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {groups.map((group) => {
              const groupDevices = currentDevices.filter((d) => d.groupId === group.id);
              const activeCount = groupDevices.filter((d) => d.status === "ACTIVE" && hasRecentContact(d)).length;
              const alertCount = unresolved.filter((a) => a.groupId === group.id).length;

              const isDemoGroup = group.id === "demo-group-sentrix";

              return (
                <div
                  key={group.id}
                  data-context-type="group"
                  data-context-id={group.id}
                  data-tour-group={group.slug}
                  className={`surface-card group relative flex min-h-[150px] flex-col rounded-xl border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-500/50 hover:shadow-lg ${
                    alertCount ? "border-red-500/30" : "border-[var(--border)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/dashboard/${group.slug}`}
                      data-tour-group-open={group.slug}
                      className="inline-flex min-w-0 items-center gap-2 rounded-md text-sm font-semibold tracking-[-0.02em] text-[var(--text-primary)] hover:text-amber-500 transition"
                    >
                      <span className="line-clamp-1">{group.name}</span>
                      {isDemoGroup && (
                        <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                          {t("Demo")}
                        </span>
                      )}
                    </Link>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-tour-group-delete={group.id}
                        title={`${t("Delete")} ${group.name}`}
                        aria-label={`${t("Delete")} ${group.name}`}
                        onClick={async (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const ok = await confirm({
                            title: isDemoGroup ? "Delete Demo Group" : "Delete Group",
                            message: isDemoGroup
                              ? t('Remove "{name}" and all of its sample demo sensor and alert data?').replace("{name}", group.name)
                              : t('Are you sure you want to delete "{name}" ? The group must be empty before it can be deleted.').replace("{name}", group.name),
                            confirmText: isDemoGroup ? "Delete Demo Group" : "Delete Group",
                            type: "danger",
                          });
                          if (ok) {
                            try { await deleteGroup(group.id); } catch { /* Error is shown by AppShell. */ }
                          }
                        }}
                        className="rounded p-1 text-[var(--text-muted)] opacity-60 hover:opacity-100 hover:bg-red-500/10 hover:text-red-500 transition"
                      >
                        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 6h18m-2 0v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6m3 0V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  <Link href={`/dashboard/${group.slug}`} className="mt-auto block pt-3">
                    <div className="flex items-end justify-between border-t border-[var(--border)] pt-3">
                      <div>
                        <p className="eyebrow">{t("Active sensors")}</p>
                        <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                          {pad(activeCount)} / {pad(groupDevices.length)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="eyebrow">{t("Active alerts")}</p>
                        <p
                          className={`mt-1 inline-flex items-center gap-1.5 font-mono text-xs ${
                            alertCount ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${alertCount ? "bg-red-500" : "bg-emerald-500"}`} />
                          {pad(alertCount)}
                        </p>
                      </div>
                    </div>
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {showCreate && <CreateGroupModal onClose={() => setShowCreate(false)} />}
    </>
  );
}
