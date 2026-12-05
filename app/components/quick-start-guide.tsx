"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { useLanguage } from "../lib/language-context";
import { useTheme } from "../lib/theme-context";
import {
  DEMO_ALERT_ID,
  DEMO_DEVICE_ID,
  DEMO_GROUP_ID,
  DEMO_GROUP_SLUG,
  useSentrix,
} from "../lib/sentrix-store";

const STORAGE_KEY_PREFIX = "sentrix_quick_guide_seen_v2:";
const SETTINGS_STORAGE_KEY_PREFIX = "sentrix_settings_guide_seen_v1:";

function seenStorageKey(userId: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId ?? "anon"}`;
}

function settingsSeenStorageKey(userId: string | null): string {
  return `${SETTINGS_STORAGE_KEY_PREFIX}${userId ?? "anon"}`;
}
const SPOT_PADDING = 8;
const ARROW_SIZE = 36;
const ARROW_GAP = 48;
const VIEWPORT_MARGIN = 12;

type TargetSelector = {
  attr:
    | "data-tour"
    | "data-tour-group-open"
    | "data-tour-group-delete"
    | "data-tour-device-open"
    | "data-tour-alert";
  value: string;
};

type PreferredPlacement = "bottom" | "top" | "left" | "right";
type StepMode = "explain" | "action";

interface TourStep {
  id: string;
  route: string;
  target: TargetSelector;
  mode: StepMode;
  advanceOnRoute?: string;
  advanceOnDemoDeleted?: boolean;
  section: string;
  title: string;
  body: string;
  placement: PreferredPlacement;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type TourKind = "main" | "settings";

interface TutorialContextValue {
  open: boolean;
  startTour: () => void;
  startSettingsTour: () => void;
  closeTour: () => void;
}

const TutorialContext = createContext<TutorialContextValue>({
  open: false,
  startTour: () => {},
  startSettingsTour: () => {},
  closeTour: () => {},
});

const SETTINGS_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "settings-alert-schedule",
    route: "/settings",
    target: { attr: "data-tour", value: "settings-alert-schedule" },
    mode: "explain",
    section: "Settings",
    title: "Alert Active Hours",
    body: "Set what hours Sentrix can send alerts so your sleep is never disturbed. By default, alerts stay ON from 07:00 to 21:00 and stay quiet overnight while still saving anomalies to your history.",
    placement: "bottom",
  },
  {
    id: "settings-ac-thresholds",
    route: "/settings",
    target: { attr: "data-tour", value: "settings-ac-thresholds" },
    mode: "explain",
    section: "Settings",
    title: "AC Best Practice Thresholds",
    body: "Customize when Sentrix warns that a non-inverter AC is set too cold (default ≤ 20°C) and adjust your recommended energy-saving target range (default 23–25°C).",
    placement: "top",
  },
  {
    id: "settings-appearance",
    route: "/settings",
    target: { attr: "data-tour", value: "settings-appearance" },
    mode: "explain",
    section: "Settings",
    title: "Profile & Appearance",
    body: "Switch between Light and Dark mode here or update your profile name above. You can replay this Settings guide anytime using Quick Guide in the top bar.",
    placement: "top",
  },
];

const DEMO_GROUP_ROUTE = `/dashboard/${DEMO_GROUP_SLUG}`;
const DEMO_SENSOR_ROUTE = `${DEMO_GROUP_ROUTE}/${DEMO_DEVICE_ID}`;

const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "dashboard-daily-summary",
    route: "/dashboard",
    target: { attr: "data-tour", value: "daily-summary" },
    mode: "explain",
    section: "Dashboard",
    title: "Quick Daily Summary",
    body: "Want just the bottom line? Check your AC Health Score, today's electrical anomalies, estimated monthly electricity savings, AI protection status, and next action here — without technical jargon.",
    placement: "bottom",
  },
  {
    id: "dashboard-overview",
    route: "/dashboard",
    target: { attr: "data-tour", value: "overview-metrics" },
    mode: "explain",
    section: "Dashboard",
    title: "Global Health Overview",
    body: "Track how many AC sensors have Recent contact (online) vs Awaiting contact (offline), and compare Recent anomalies across the last 24 hours or 7 days.",
    placement: "bottom",
  },
  {
    id: "dashboard-add-group",
    route: "/dashboard",
    target: { attr: "data-tour", value: "add-group" },
    mode: "explain",
    section: "Dashboard",
    title: "Create a Location Group",
    body: "Use + Add Group to organize your AC units by floor, wing, or room so every sensor is easy to locate.",
    placement: "bottom",
  },
  {
    id: "dashboard-open-group",
    route: "/dashboard",
    target: { attr: "data-tour-group-open", value: DEMO_GROUP_SLUG },
    mode: "action",
    advanceOnRoute: DEMO_GROUP_ROUTE,
    section: "Dashboard",
    title: "Open the Demo Group",
    body: "We prepared a Demo Group with a sample AC sensor and live data so you can explore safely. Click Demo · 3rd Floor Office to step inside.",
    placement: "bottom",
  },
  {
    id: "group-add-device",
    route: DEMO_GROUP_ROUTE,
    target: { attr: "data-tour", value: "add-device" },
    mode: "explain",
    section: "Group",
    title: "Connect a Sentrix Sensor",
    body: "When installing real hardware, click + Add Device to pair your ESP32 sensor over Bluetooth and assign it to this location group.",
    placement: "bottom",
  },
  {
    id: "group-open-sensor",
    route: DEMO_GROUP_ROUTE,
    target: { attr: "data-tour-device-open", value: DEMO_DEVICE_ID },
    mode: "action",
    advanceOnRoute: DEMO_SENSOR_ROUTE,
    section: "Group",
    title: "Open the Demo AC Sensor",
    body: "Each card shows the AC name, room, rated wattage, and live status (Monitoring active, Calibrating, or Unavailable). Click Demo Split AC #1 to inspect its data.",
    placement: "bottom",
  },
  {
    id: "sensor-metrics",
    route: DEMO_SENSOR_ROUTE,
    target: { attr: "data-tour", value: "sensor-metrics" },
    mode: "explain",
    section: "Sensor",
    title: "How to Read Live Telemetry",
    body: "RMS Current (A) shows real-time electrical draw, Discharge Air Temperature shows cooling output, Target Temperature is your setpoint, and AC Status shows whether the unit is ON or OFF.",
    placement: "bottom",
  },
  {
    id: "sensor-chart",
    route: DEMO_SENSOR_ROUTE,
    target: { attr: "data-tour", value: "sensor-chart" },
    mode: "explain",
    section: "Sensor",
    title: "How to Read the Current Chart",
    body: "The shaded Safe range is the AC's normal 7-day baseline, and the line is measured current. A red anomaly dot marks a spike or drop outside normal bounds (like the 8.65 A spike here). Switch 1h / 24h / 7d or use + / − to zoom.",
    placement: "top",
  },
  {
    id: "sensor-actions",
    route: DEMO_SENSOR_ROUTE,
    target: { attr: "data-tour", value: "sensor-header-actions" },
    mode: "explain",
    section: "Sensor",
    title: "Label AC Unit & Export Data",
    body: "Click Edit AC & Room to set the unit name, room location, wattage, or a room photo for technicians — or export the full telemetry log as CSV.",
    placement: "bottom",
  },
  {
    id: "header-alerts",
    route: DEMO_SENSOR_ROUTE,
    target: { attr: "data-tour", value: "alerts-link" },
    mode: "action",
    advanceOnRoute: "/alerts",
    section: "Alerts",
    title: "Open the Alerts Center",
    body: "The red badge counts unresolved anomalies from your AC units. Click the highlighted Alerts bell to inspect the spike from our demo AC.",
    placement: "bottom",
  },
  {
    id: "alerts-filters",
    route: "/alerts",
    target: { attr: "data-tour", value: "alerts-filters" },
    mode: "explain",
    section: "Alerts",
    title: "Filter Anomaly History",
    body: "Narrow alerts by Time Range, Facility Group, or Resolution Status so you can quickly focus on active issues.",
    placement: "bottom",
  },
  {
    id: "alerts-card",
    route: "/alerts",
    target: { attr: "data-tour-alert", value: DEMO_ALERT_ID },
    mode: "explain",
    section: "Alerts",
    title: "Review & Resolve an Alert",
    body: "Each card shows how far current deviated from expected bounds (8.65 A vs max 5.80 A). Mark it as Valid Issue or False Alarm to improve accuracy, then click Mark as Resolved once checked.",
    placement: "top",
  },
  {
    id: "alerts-back",
    route: "/alerts",
    target: { attr: "data-tour", value: "alerts-back-dashboard" },
    mode: "action",
    advanceOnRoute: "/dashboard",
    section: "Alerts",
    title: "Return to Dashboard",
    body: "Almost done! Click ← Back to Dashboard to return to the overview and clean up the sample demo data.",
    placement: "bottom",
  },
  {
    id: "dashboard-delete-demo",
    route: "/dashboard",
    target: { attr: "data-tour-group-delete", value: DEMO_GROUP_ID },
    mode: "action",
    advanceOnDemoDeleted: true,
    section: "Dashboard",
    title: "Final Step: Delete Demo Group",
    body: "Click the highlighted Delete icon on the Demo Group and confirm to remove all sample data. You can replay this tutorial anytime from Quick Guide.",
    placement: "bottom",
  },
];

function normalizePath(path: string): string {
  const cleaned = path.replace(/\/+$/, "") || "/";
  try {
    return decodeURIComponent(cleaned);
  } catch {
    return cleaned;
  }
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function findTargetElement(target: TargetSelector): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const candidates = document.querySelectorAll<HTMLElement>(`[${target.attr}]`);
  for (const el of candidates) {
    if (el.getAttribute(target.attr) !== target.value) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return el;
  }
  return null;
}

function OrangePointerArrow({
  direction,
  style,
}: {
  direction: "up" | "down" | "left" | "right";
  style: { top: number; left: number };
}) {
  const rotation =
    direction === "up"
      ? 0
      : direction === "right"
        ? 90
        : direction === "down"
          ? 180
          : 270;
  const animClass =
    direction === "up"
      ? "tour-arrow-up"
      : direction === "down"
        ? "tour-arrow-down"
        : direction === "left"
          ? "tour-arrow-left"
          : "tour-arrow-right";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-[74] transition-all duration-300 ease-out"
      style={{ top: style.top, left: style.left, width: ARROW_SIZE, height: ARROW_SIZE }}
    >
      <svg
        viewBox="0 0 36 36"
        className={`h-9 w-9 text-amber-500 drop-shadow-[0_4px_12px_rgba(245,158,11,0.55)] ${animClass}`}
        fill="none"
      >
        <g transform={`rotate(${rotation} 18 18)`}>
          <path
            d="M18 31V8"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M9 16L18 6.5L27 16"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>
  );
}

function SpotlightTourOverlay({
  steps,
  stepIndex,
  hasDemoGroup,
  onNext,
  onPrev,
  onSkip,
  onComplete,
}: {
  steps: readonly TourStep[];
  stepIndex: number;
  hasDemoGroup: boolean;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
  onComplete: () => void;
}) {
  const { t } = useLanguage();
  const { isDark } = useTheme();
  const pathname = usePathname();
  const current = steps[stepIndex];
  const tooltipRef = useRef<HTMLDivElement>(null);
  const scrolledStepRef = useRef<string | null>(null);
  const [measured, setMeasured] = useState<{ stepId: string; rect: SpotlightRect } | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  });
  const [tooltipHeight, setTooltipHeight] = useState(225);

  const normalizedPath = normalizePath(pathname);
  const onTargetRoute = current ? normalizedPath === normalizePath(current.route) : false;
  const activeRect =
    current && onTargetRoute && measured?.stepId === current.id ? measured.rect : null;

  // Auto-advance when the user clicks the real navigation element on an action step.
  useEffect(() => {
    if (!current || current.mode !== "action" || !current.advanceOnRoute) return;
    if (normalizedPath === normalizePath(current.advanceOnRoute)) {
      const raf = window.requestAnimationFrame(() => onNext());
      return () => window.cancelAnimationFrame(raf);
    }
  }, [current, normalizedPath, onNext]);

  // Auto-finish when the user confirms deleting the Demo Group on the final step.
  useEffect(() => {
    if (!current?.advanceOnDemoDeleted) return;
    if (!hasDemoGroup) {
      const raf = window.requestAnimationFrame(() => onComplete());
      return () => window.cancelAnimationFrame(raf);
    }
  }, [current, hasDemoGroup, onComplete]);

  useEffect(() => {
    if (!current || !onTargetRoute) return;
    let cancelled = false;
    let observedEl: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const timers: number[] = [];

    const measure = () => {
      if (cancelled) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });

      const el = findTargetElement(current.target);
      if (!el) return;

      if (observedEl !== el) {
        resizeObserver?.disconnect();
        observedEl = el;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => measure());
          resizeObserver.observe(el);
        }
      }

      if (scrolledStepRef.current !== current.id) {
        const raw = el.getBoundingClientRect();
        const needsScroll = raw.top < 78 || raw.bottom > vh - 78;
        scrolledStepRef.current = current.id;
        if (needsScroll) {
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          timers.push(window.setTimeout(measure, 160));
          timers.push(window.setTimeout(measure, 380));
          timers.push(window.setTimeout(measure, 650));
        }
      }

      const rect = el.getBoundingClientRect();
      const left = clamp(rect.left - SPOT_PADDING, 6, vw - 12);
      const top = clamp(rect.top - SPOT_PADDING, 6, vh - 12);
      const right = clamp(rect.right + SPOT_PADDING, left + 24, vw - 6);
      const bottom = clamp(rect.bottom + SPOT_PADDING, top + 24, vh - 6);

      setMeasured({
        stepId: current.id,
        rect: {
          top,
          left,
          width: right - left,
          height: bottom - top,
        },
      });
    };

    const raf = window.requestAnimationFrame(measure);
    timers.push(window.setTimeout(measure, 120));
    timers.push(window.setTimeout(measure, 350));
    timers.push(window.setTimeout(measure, 800));

    const mutationObserver = new MutationObserver(() => measure());
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "data-tour",
        "data-tour-group-open",
        "data-tour-group-delete",
        "data-tour-device-open",
        "data-tour-alert",
      ],
    });

    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      timers.forEach((id) => window.clearTimeout(id));
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [current, onTargetRoute]);

  useLayoutEffect(() => {
    const node = tooltipRef.current;
    if (!node) return;
    const updateHeight = () => {
      const nextHeight = Math.round(node.getBoundingClientRect().height);
      if (nextHeight > 0) setTooltipHeight(nextHeight);
    };
    const raf = window.requestAnimationFrame(updateHeight);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateHeight) : null;
    ro?.observe(node);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [stepIndex, activeRect]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Allow ConfirmModal (alertdialog) to handle its own Escape/Enter keys.
      if (document.querySelector('[role="alertdialog"]')) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onSkip();
      } else if (current?.mode === "explain" && event.key === "ArrowRight") {
        event.preventDefault();
        onNext();
      } else if (event.key === "ArrowLeft" && stepIndex > 0) {
        event.preventDefault();
        onPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [current, onNext, onPrev, onSkip, stepIndex]);

  const layout = useMemo(() => {
    const vw = viewport.width;
    const vh = viewport.height;
    const cardWidth = Math.min(376, vw - VIEWPORT_MARGIN * 2);

    if (!activeRect || !current) {
      return {
        cardStyle: {
          top: clamp(Math.round((vh - tooltipHeight) / 2), VIEWPORT_MARGIN, vh - tooltipHeight - VIEWPORT_MARGIN),
          left: Math.round((vw - cardWidth) / 2),
          width: cardWidth,
        },
        arrow: null as null | { direction: "up" | "down" | "left" | "right"; top: number; left: number },
      };
    }

    const spotBottom = activeRect.top + activeRect.height;
    const spotRight = activeRect.left + activeRect.width;
    const spotCenterX = activeRect.left + activeRect.width / 2;
    const spotCenterY = activeRect.top + activeRect.height / 2;

    const spaceBelow = vh - spotBottom - VIEWPORT_MARGIN;
    const spaceAbove = activeRect.top - VIEWPORT_MARGIN;
    const spaceRight = vw - spotRight - VIEWPORT_MARGIN;
    const spaceLeft = activeRect.left - VIEWPORT_MARGIN;

    const neededV = tooltipHeight + ARROW_GAP;
    const neededH = cardWidth + ARROW_GAP;

    const tryOrder: PreferredPlacement[] = [
      current.placement,
      "bottom",
      "top",
      "right",
      "left",
    ];

    let chosen: PreferredPlacement | "docked" = "docked";
    for (const candidate of tryOrder) {
      if (candidate === "bottom" && spaceBelow >= neededV) {
        chosen = "bottom";
        break;
      }
      if (candidate === "top" && spaceAbove >= neededV) {
        chosen = "top";
        break;
      }
      if (candidate === "right" && spaceRight >= neededH) {
        chosen = "right";
        break;
      }
      if (candidate === "left" && spaceLeft >= neededH) {
        chosen = "left";
        break;
      }
    }

    if (chosen === "bottom") {
      const left = clamp(
        Math.round(spotCenterX - cardWidth / 2),
        VIEWPORT_MARGIN,
        vw - cardWidth - VIEWPORT_MARGIN
      );
      const top = Math.round(spotBottom + ARROW_GAP);
      const arrowLeft = clamp(
        Math.round(spotCenterX - ARROW_SIZE / 2),
        left + 16,
        left + cardWidth - ARROW_SIZE - 16
      );
      return {
        cardStyle: { top, left, width: cardWidth },
        arrow: {
          direction: "up" as const,
          top: Math.round(spotBottom + 6),
          left: arrowLeft,
        },
      };
    }

    if (chosen === "top") {
      const left = clamp(
        Math.round(spotCenterX - cardWidth / 2),
        VIEWPORT_MARGIN,
        vw - cardWidth - VIEWPORT_MARGIN
      );
      const top = Math.round(activeRect.top - ARROW_GAP - tooltipHeight);
      const arrowLeft = clamp(
        Math.round(spotCenterX - ARROW_SIZE / 2),
        left + 16,
        left + cardWidth - ARROW_SIZE - 16
      );
      return {
        cardStyle: { top, left, width: cardWidth },
        arrow: {
          direction: "down" as const,
          top: Math.round(activeRect.top - ARROW_SIZE - 6),
          left: arrowLeft,
        },
      };
    }

    if (chosen === "right") {
      const left = Math.round(spotRight + ARROW_GAP);
      const top = clamp(
        Math.round(spotCenterY - tooltipHeight / 2),
        VIEWPORT_MARGIN,
        vh - tooltipHeight - VIEWPORT_MARGIN
      );
      const arrowTop = clamp(
        Math.round(spotCenterY - ARROW_SIZE / 2),
        top + 16,
        top + tooltipHeight - ARROW_SIZE - 16
      );
      return {
        cardStyle: { top, left, width: cardWidth },
        arrow: {
          direction: "left" as const,
          top: arrowTop,
          left: Math.round(spotRight + 6),
        },
      };
    }

    if (chosen === "left") {
      const left = Math.round(activeRect.left - ARROW_GAP - cardWidth);
      const top = clamp(
        Math.round(spotCenterY - tooltipHeight / 2),
        VIEWPORT_MARGIN,
        vh - tooltipHeight - VIEWPORT_MARGIN
      );
      const arrowTop = clamp(
        Math.round(spotCenterY - ARROW_SIZE / 2),
        top + 16,
        top + tooltipHeight - ARROW_SIZE - 16
      );
      return {
        cardStyle: { top, left, width: cardWidth },
        arrow: {
          direction: "right" as const,
          top: arrowTop,
          left: Math.round(activeRect.left - ARROW_SIZE - 6),
        },
      };
    }

    const left = Math.round((vw - cardWidth) / 2);
    const dockBottom = spaceBelow >= spaceAbove;
    const top = dockBottom
      ? Math.max(VIEWPORT_MARGIN, vh - tooltipHeight - VIEWPORT_MARGIN)
      : VIEWPORT_MARGIN;
    const arrowLeft = clamp(
      Math.round(spotCenterX - ARROW_SIZE / 2),
      left + 16,
      left + cardWidth - ARROW_SIZE - 16
    );
    return {
      cardStyle: { top, left, width: cardWidth },
      arrow: {
        direction: dockBottom ? ("up" as const) : ("down" as const),
        top: dockBottom ? Math.max(VIEWPORT_MARGIN, top - ARROW_SIZE - 4) : top + tooltipHeight + 4,
        left: arrowLeft,
      },
    };
  }, [activeRect, current, tooltipHeight, viewport]);

  if (!current || typeof document === "undefined") return null;

  const badge = `${String(stepIndex + 1).padStart(2, "0")} / ${String(steps.length).padStart(2, "0")}`;
  const isActionStep = current.mode === "action";

  const blockOutside = (event: ReactMouseEvent | ReactTouchEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const spotBottom = activeRect ? activeRect.top + activeRect.height : 0;
  const spotRight = activeRect ? activeRect.left + activeRect.width : 0;

  return createPortal(
    <div
      data-theme={isDark ? "dark" : "light"}
      className={`pointer-events-none fixed inset-0 z-[70] ${isDark ? "dark" : "light"}`}
    >
      {/* Visual dark semi-transparent screen with crisp SVG spotlight cutout */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[70] h-full w-full"
        preserveAspectRatio="none"
      >
        <defs>
          <mask id="sentrix-spotlight-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {activeRect && (
              <rect
                x={activeRect.left}
                y={activeRect.top}
                width={activeRect.width}
                height={activeRect.height}
                rx={12}
                ry={12}
                fill="black"
                className="transition-all duration-300 ease-out"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(0, 0, 0, 0.74)"
          mask="url(#sentrix-spotlight-mask)"
        />
      </svg>

      {/* Strict click-blocking shields: blocks ALL clicks outside the allowed spotlight area */}
      {!activeRect || !isActionStep ? (
        <div
          aria-hidden="true"
          onClick={blockOutside}
          onMouseDown={blockOutside}
          onTouchStart={blockOutside}
          onContextMenu={blockOutside}
          className="pointer-events-auto fixed inset-0 z-[71] cursor-not-allowed select-none"
        />
      ) : (
        <>
          {/* Top shield */}
          <div
            aria-hidden="true"
            onClick={blockOutside}
            onMouseDown={blockOutside}
            onTouchStart={blockOutside}
            onContextMenu={blockOutside}
            className="pointer-events-auto fixed left-0 right-0 top-0 z-[71] cursor-not-allowed select-none"
            style={{ height: Math.max(0, activeRect.top) }}
          />
          {/* Bottom shield */}
          <div
            aria-hidden="true"
            onClick={blockOutside}
            onMouseDown={blockOutside}
            onTouchStart={blockOutside}
            onContextMenu={blockOutside}
            className="pointer-events-auto fixed bottom-0 left-0 right-0 z-[71] cursor-not-allowed select-none"
            style={{ top: Math.max(0, spotBottom) }}
          />
          {/* Left shield */}
          <div
            aria-hidden="true"
            onClick={blockOutside}
            onMouseDown={blockOutside}
            onTouchStart={blockOutside}
            onContextMenu={blockOutside}
            className="pointer-events-auto fixed left-0 z-[71] cursor-not-allowed select-none"
            style={{
              top: Math.max(0, activeRect.top),
              height: Math.max(0, activeRect.height),
              width: Math.max(0, activeRect.left),
            }}
          />
          {/* Right shield */}
          <div
            aria-hidden="true"
            onClick={blockOutside}
            onMouseDown={blockOutside}
            onTouchStart={blockOutside}
            onContextMenu={blockOutside}
            className="pointer-events-auto fixed right-0 z-[71] cursor-not-allowed select-none"
            style={{
              top: Math.max(0, activeRect.top),
              height: Math.max(0, activeRect.height),
              left: Math.max(0, spotRight),
            }}
          />
        </>
      )}

      {/* Visual orange pulsing highlight ring around the spotlight cutout (never blocks clicks inside action steps) */}
      {activeRect && (
        <div
          aria-hidden="true"
          className="tour-spotlight-ring pointer-events-none fixed z-[72] rounded-xl transition-all duration-300 ease-out"
          style={{
            top: activeRect.top,
            left: activeRect.left,
            width: activeRect.width,
            height: activeRect.height,
          }}
        />
      )}

      {/* Animated brand-orange pointer arrow */}
      {layout.arrow && (
        <OrangePointerArrow
          direction={layout.arrow.direction}
          style={{ top: layout.arrow.top, left: layout.arrow.left }}
        />
      )}

      {/* Description & controls card */}
      <div
        ref={tooltipRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sentrix-tour-title"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        style={{
          top: layout.cardStyle.top,
          left: layout.cardStyle.left,
          width: layout.cardStyle.width,
        }}
        className="surface-card pointer-events-auto fixed z-[75] rounded-2xl border border-amber-500/45 p-4 text-[var(--text-primary)] shadow-[0_24px_60px_rgba(0,0,0,0.55)] transition-all duration-300 ease-out sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-600 dark:text-amber-400">
              {badge}
            </span>
            <span className="font-mono text-[0.6875rem] uppercase tracking-wider text-[var(--text-muted)]">
              {t(current.section)}
            </span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label={t("Close guide")}
            className="flex size-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        </div>

        <h2
          id="sentrix-tour-title"
          className="mt-3 text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-lg"
        >
          {t(current.title)}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
          {t(current.body)}
        </p>

        {!activeRect && (
          <p className="mt-2.5 font-mono text-xs text-amber-500">
            {t("Navigating to section…")}
          </p>
        )}

        <div className="mt-4 flex items-center gap-1" aria-hidden="true">
          {steps.map((item, idx) => (
            <span
              key={item.id}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                idx <= stepIndex ? "bg-amber-500" : "bg-[var(--border)]"
              }`}
            />
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="min-h-9 rounded-lg px-2.5 py-1.5 text-sm text-[var(--text-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            {t("Skip")}
          </button>
          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={onPrev}
                className="min-h-9 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                {t("Back")}
              </button>
            )}
            {!isActionStep && (
              <button
                type="button"
                onClick={onNext}
                className="min-h-9 rounded-lg bg-amber-500 px-4 py-1.5 text-sm font-semibold text-[#20170a] transition hover:bg-amber-400"
              >
                {stepIndex === steps.length - 1 ? t("Got it") : t("Next")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function TutorialProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { userId, groups, enableDemoWorkspace, disableDemoWorkspace } = useSentrix();
  const [open, setOpen] = useState(false);
  const [activeTour, setActiveTour] = useState<TourKind>("main");
  const [stepIndex, setStepIndex] = useState(0);

  const hasDemoGroup = groups.some((group) => group.id === DEMO_GROUP_ID);
  const activeSteps = activeTour === "settings" ? SETTINGS_TOUR_STEPS : TOUR_STEPS;

  const finishTour = useCallback((removeTempDemo: boolean) => {
    setOpen(false);
    try {
      const key =
        activeTour === "settings"
          ? settingsSeenStorageKey(userId)
          : seenStorageKey(userId);
      window.localStorage.setItem(key, "1");
    } catch {
      // Ignore storage access errors in private browsing.
    }
    if (activeTour === "main" && removeTempDemo) {
      disableDemoWorkspace(false);
    }
  }, [activeTour, disableDemoWorkspace, userId]);

  const closeTour = useCallback(() => {
    finishTour(true);
  }, [finishTour]);

  const completeTour = useCallback(() => {
    finishTour(false);
  }, [finishTour]);

  const startTour = useCallback(() => {
    enableDemoWorkspace();
    setActiveTour("main");
    setStepIndex(0);
    setOpen(true);
    const firstRoute = TOUR_STEPS[0].route;
    const currentPath = typeof window !== "undefined" ? window.location.pathname : "";
    if (normalizePath(currentPath) !== normalizePath(firstRoute)) {
      router.push(firstRoute);
    }
  }, [enableDemoWorkspace, router]);

  const startSettingsTour = useCallback(() => {
    setActiveTour("settings");
    setStepIndex(0);
    setOpen(true);
    const currentPath = typeof window !== "undefined" ? window.location.pathname : "";
    if (normalizePath(currentPath) !== "/settings") {
      router.push("/settings");
    }
  }, [router]);

  const goToStep = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0) return;
      if (nextIndex >= activeSteps.length) {
        completeTour();
        return;
      }
      const nextStep = activeSteps[nextIndex];
      setStepIndex(nextIndex);
      const currentPath = typeof window !== "undefined" ? window.location.pathname : "";
      if (nextStep && normalizePath(currentPath) !== normalizePath(nextStep.route)) {
        router.push(nextStep.route);
      }
    },
    [activeSteps, completeTour, router]
  );

  const handleNext = useCallback(() => {
    goToStep(stepIndex + 1);
  }, [goToStep, stepIndex]);

  const handlePrev = useCallback(() => {
    goToStep(stepIndex - 1);
  }, [goToStep, stepIndex]);

  const value = useMemo(
    () => ({ open, startTour, startSettingsTour, closeTour }),
    [open, startTour, startSettingsTour, closeTour]
  );

  return (
    <TutorialContext.Provider value={value}>
      {children}
      {open && (
        <Suspense fallback={null}>
          <SpotlightTourOverlay
            steps={activeSteps}
            stepIndex={stepIndex}
            hasDemoGroup={hasDemoGroup}
            onNext={handleNext}
            onPrev={handlePrev}
            onSkip={closeTour}
            onComplete={completeTour}
          />
        </Suspense>
      )}
    </TutorialContext.Provider>
  );
}

export function QuickStartGuide({ autoOpen = false }: { autoOpen?: boolean }) {
  const { t } = useLanguage();
  const { userId, groups } = useSentrix();
  const { open, startTour, startSettingsTour } = useContext(TutorialContext);
  const autoCheckedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!autoOpen || !userId || open || typeof window === "undefined") return;
    const isSettingsPage = normalizePath(window.location.pathname) === "/settings";
    const scopeKey = `${userId}:${isSettingsPage ? "settings" : "main"}`;
    if (autoCheckedKeyRef.current === scopeKey) return;

    if (isSettingsPage) {
      try {
        if (!window.localStorage.getItem(settingsSeenStorageKey(userId))) {
          const timer = window.setTimeout(() => {
            autoCheckedKeyRef.current = scopeKey;
            startSettingsTour();
          }, 300);
          return () => window.clearTimeout(timer);
        }
        autoCheckedKeyRef.current = scopeKey;
      } catch {
        // Ignore storage access errors in private browsing.
      }
      return;
    }

    const hasRealGroups = groups.some((group) => group.id !== DEMO_GROUP_ID);
    if (hasRealGroups) {
      autoCheckedKeyRef.current = scopeKey;
      return;
    }
    try {
      if (!window.localStorage.getItem(seenStorageKey(userId))) {
        const timer = window.setTimeout(() => {
          autoCheckedKeyRef.current = scopeKey;
          startTour();
        }, 300);
        return () => window.clearTimeout(timer);
      }
      autoCheckedKeyRef.current = scopeKey;
    } catch {
      // Ignore storage access errors in private browsing.
    }
  }, [autoOpen, groups, open, startSettingsTour, startTour, userId]);

  const handleTriggerClick = () => {
    const isSettingsPage =
      typeof window !== "undefined" && normalizePath(window.location.pathname) === "/settings";
    if (isSettingsPage) {
      startSettingsTour();
    } else {
      startTour();
    }
  };

  return (
    <button
      type="button"
      data-tour="quick-guide-trigger"
      onClick={handleTriggerClick}
      aria-label={t("Quick Guide")}
      title={t("Quick Guide")}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
    >
      <span aria-hidden="true" className="font-mono text-xs font-bold text-amber-500">?</span>
      <span className="hidden sm:inline">{t("Quick Guide")}</span>
    </button>
  );
}
