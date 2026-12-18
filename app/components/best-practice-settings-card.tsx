"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "../lib/language-context";
import { useSentrix } from "../lib/sentrix-store";
import {
  BEST_PRACTICE_EVENT,
  DEFAULT_BEST_PRACTICE_PREFS,
  loadBestPracticePrefs,
  saveBestPracticePrefs,
  type BestPracticePrefs,
} from "../lib/best-practices";

const TOO_COLD_OPTIONS = [16, 17, 18, 19, 20, 21, 22, 23];
const IDEAL_MIN_OPTIONS = [20, 21, 22, 23, 24, 25, 26];
const IDEAL_MAX_OPTIONS = [22, 23, 24, 25, 26, 27, 28];

export function BestPracticeSettingsCard() {
  const { t } = useLanguage();
  const { userId } = useSentrix();
  const [prefs, setPrefs] = useState<BestPracticePrefs>(DEFAULT_BEST_PRACTICE_PREFS);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      setPrefs(loadBestPracticePrefs(userId));
    });
    const onChange = () => setPrefs(loadBestPracticePrefs(userId));
    window.addEventListener(BEST_PRACTICE_EVENT, onChange);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener(BEST_PRACTICE_EVENT, onChange);
    };
  }, [userId]);

  function update(next: BestPracticePrefs) {
    const clean = saveBestPracticePrefs(userId, next);
    setPrefs(clean);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  }

  const isDefault =
    prefs.tooColdThreshold === DEFAULT_BEST_PRACTICE_PREFS.tooColdThreshold &&
    prefs.idealMin === DEFAULT_BEST_PRACTICE_PREFS.idealMin &&
    prefs.idealMax === DEFAULT_BEST_PRACTICE_PREFS.idealMax;

  // Map 16°C..29°C to 0..100% for the visual temperature spectrum bar
  const toPct = (deg: number) => Math.max(0, Math.min(100, ((deg - 16) / 13) * 100));
  const coldWidthPct = toPct(prefs.tooColdThreshold);
  const idealLeftPct = toPct(prefs.idealMin);
  const idealWidthPct = Math.max(6, toPct(prefs.idealMax) - idealLeftPct);

  return (
    <section
      id="ac-preferences"
      data-tour="settings-ac-thresholds"
      aria-labelledby="ac-preferences-heading"
      className="surface-card space-y-5 rounded-xl border border-[var(--border)] p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="ac-preferences-heading" className="text-lg font-semibold sm:text-base">
              {t("AC Best Practice Thresholds")}
            </h2>
            <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold text-amber-700 dark:text-amber-400">
              {t("Non-Inverter AC")}
            </span>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            {t("Customize when Sentrix warns that an AC is set too cold and what target temperature range it recommends.")}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {savedNotice && (
            <span role="status" className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              ✓ {t("Saved")}
            </span>
          )}
          {!isDefault && (
            <button
              type="button"
              onClick={() => update(DEFAULT_BEST_PRACTICE_PREFS)}
              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              {t("Reset defaults")}
            </button>
          )}
        </div>
      </div>

      {/* Visual temperature spectrum bar */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/70 p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-sky-500" />
            {t("Too cold (heavy compressor load)")}:{" "}
            <span className="font-mono font-semibold">≤ {prefs.tooColdThreshold}°C</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-emerald-500" />
            {t("Recommended zone")}:{" "}
            <span className="font-mono font-semibold">
              {prefs.idealMin}–{prefs.idealMax}°C
            </span>
          </span>
        </div>

        <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-[var(--border)]/70">
          <div
            className="absolute bottom-0 left-0 top-0 rounded-l-full bg-gradient-to-r from-sky-500 to-amber-500/85 transition-all duration-300"
            style={{ width: `${coldWidthPct}%` }}
          />
          <div
            className="absolute bottom-0 top-0 rounded-full bg-emerald-500 transition-all duration-300"
            style={{ left: `${idealLeftPct}%`, width: `${idealWidthPct}%` }}
          />
        </div>

        <div className="mt-1.5 flex justify-between font-mono text-[0.625rem] text-[var(--text-muted)]">
          <span>16°C</span>
          <span>20°C</span>
          <span>24°C</span>
          <span>29°C</span>
        </div>
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
            {t("Warn when target ≤")}
          </span>
          <select
            value={prefs.tooColdThreshold}
            onChange={(e) => {
              const nextCold = Number(e.target.value);
              const nextMin = Math.max(prefs.idealMin, nextCold + 1);
              const nextMax = Math.max(prefs.idealMax, nextMin + 1);
              update({ tooColdThreshold: nextCold, idealMin: nextMin, idealMax: nextMax });
            }}
            className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
          >
            {TOO_COLD_OPTIONS.map((deg) => (
              <option key={deg} value={deg}>
                {deg}°C {deg === DEFAULT_BEST_PRACTICE_PREFS.tooColdThreshold ? `(${t("Default")})` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
            {t("Recommended min")}
          </span>
          <select
            value={prefs.idealMin}
            onChange={(e) => {
              const nextMin = Number(e.target.value);
              const nextMax = Math.max(prefs.idealMax, nextMin);
              update({ ...prefs, idealMin: nextMin, idealMax: nextMax });
            }}
            className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
          >
            {IDEAL_MIN_OPTIONS.filter((deg) => deg > prefs.tooColdThreshold).map((deg) => (
              <option key={deg} value={deg}>
                {deg}°C {deg === DEFAULT_BEST_PRACTICE_PREFS.idealMin ? `(${t("Default")})` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
            {t("Recommended max")}
          </span>
          <select
            value={prefs.idealMax}
            onChange={(e) => update({ ...prefs, idealMax: Number(e.target.value) })}
            className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none"
          >
            {IDEAL_MAX_OPTIONS.filter((deg) => deg >= prefs.idealMin).map((deg) => (
              <option key={deg} value={deg}>
                {deg}°C {deg === DEFAULT_BEST_PRACTICE_PREFS.idealMax ? `(${t("Default")})` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="rounded-lg border border-[var(--border)] bg-[var(--canvas)]/50 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        {t("Designed for non-inverter ACs: setting target temperatures too cold prevents the compressor from cycling off, raising power spikes and energy bills.")}
      </p>
    </section>
  );
}
