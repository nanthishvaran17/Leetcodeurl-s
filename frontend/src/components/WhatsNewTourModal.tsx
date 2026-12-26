import React, { useState, useEffect, useCallback, useLayoutEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import api from '../services/api';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { triggerHaptic } from '../utils/haptics';

const FALLBACK_META: AppReleaseMeta =
  typeof __APP_RELEASE_META__ !== 'undefined'
    ? __APP_RELEASE_META__
    : {
        version: '4.9.5',
        date: '2026-12-24',
        title: 'Platform Update',
        revisionId: '4.9.5-default',
        buildStamp: '2026-12-24-v4.9.5',
        highlights: [],
      };

export const APP_RELEASE_VERSION = FALLBACK_META.version;
export const APP_RELEASE_BUILD = 139;
const WHATS_NEW_SEEN_KEY = 'nec_whats_new_seen_version';
const WHATS_NEW_REVISION_KEY = 'nec_whats_new_seen_revision';

interface WhatsNewTourModalProps {
  user?: any;
  isAuthenticated?: boolean;
  isAppLocked?: boolean;
  onNavigateTab?: (tab: string) => void;
}

interface SpotlightStep {
  id: string;
  selector?: string;
  badge?: string;
  title: string;
  description: string;
  highlights?: readonly AppReleaseHighlight[];
  preferredSide: 'bottom' | 'top' | 'right' | 'left';
}

const BASE_SPOTLIGHT_STEPS: SpotlightStep[] = [
  {
    id: 'menu',
    selector: '[data-tour="menu"]',
    title: 'Navigation & Workspaces',
    description: 'Open the menu anytime to reach Dashboard, Weekly Contests, Leaderboard, Reports, and Department tools.',
    preferredSide: 'bottom',
  },
  {
    id: 'search',
    selector: '[data-tour="search"]',
    title: 'Instant Search & Commands',
    description: 'Find any student, filter, or workspace page in seconds using Quick Search or Ctrl+K.',
    preferredSide: 'bottom',
  },
  {
    id: 'notifications',
    selector: '[data-tour="notifications"]',
    title: 'Daily Mentees Intelligence',
    description: 'Tap the bell icon for your 10 AM daily summary, contest alerts, and named student follow-ups.',
    preferredSide: 'bottom',
  },
  {
    id: 'account-settings',
    selector: '[data-tour="account-settings"]',
    title: 'Account & App Settings',
    description: 'Your settings live right here—switch Light/Dark mode, biometrics, WhatsApp format, or replay this tour.',
    preferredSide: 'bottom',
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleElementRect(selector?: string): RectBox | null {
  if (typeof document === 'undefined' || !selector) return null;
  const nodes = Array.from(document.querySelectorAll(selector));
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return {
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      };
    }
  }
  return null;
}

export const WhatsNewTourModal: React.FC<WhatsNewTourModalProps> = ({
  isAuthenticated = false,
  isAppLocked = false,
  onNavigateTab,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState(() =>
    typeof window !== 'undefined' ? { w: window.innerWidth, h: window.innerHeight } : { w: 360, h: 720 }
  );
  const [popHeight, setPopHeight] = useState(180);
  const [liveRelease, setLiveRelease] = useState<{
    version: string;
    date: string;
    title: string;
    revisionId: string;
    highlights: readonly AppReleaseHighlight[];
  }>(() => ({
    version: FALLBACK_META.version,
    date: FALLBACK_META.date,
    title: FALLBACK_META.title,
    revisionId: FALLBACK_META.revisionId,
    highlights: FALLBACK_META.highlights,
  }));
  const popRef = useRef<HTMLDivElement | null>(null);

  // Sync latest release notes from server & auto-show once per unseen update revision
  useEffect(() => {
    if (!isAuthenticated || isAppLocked) return;
    let active = true;
    let openTimer: number | null = null;

    const openModalWithViewport = () => {
      if (typeof window !== 'undefined') {
        setViewport({ w: window.innerWidth, h: window.innerHeight });
      }
      setStepIdx(0);
      setIsOpen(true);
    };

    const scheduleIfUnseen = (revisionId: string) => {
      try {
        const seenRev = localStorage.getItem(WHATS_NEW_REVISION_KEY);
        if (seenRev !== revisionId && active) {
          if (openTimer !== null) window.clearTimeout(openTimer);
          openTimer = window.setTimeout(() => {
            if (!active) return;
            openModalWithViewport();
          }, 420);
        }
      } catch {
        // Ignore storage errors
      }
    };

    // First check build-time revision immediately
    scheduleIfUnseen(FALLBACK_META.revisionId);

    // Then check authoritative backend release notes after dashboard paints so startup API bandwidth stays free
    const remoteTimer = window.setTimeout(() => {
      if (!active) return;
      api
        .get('/public/whats-new', { headers: { 'Cache-Control': 'no-cache' }, timeout: 6000 })
        .then((res) => {
          if (!active || !res?.data?.revision_id) return;
          const remote = {
            version: String(res.data.version || FALLBACK_META.version),
            date: String(res.data.date || FALLBACK_META.date),
            title: String(res.data.title || FALLBACK_META.title),
            revisionId: String(res.data.revision_id),
            highlights: Array.isArray(res.data.highlights) && res.data.highlights.length > 0
              ? res.data.highlights
              : FALLBACK_META.highlights,
          };
          setLiveRelease(remote);
          scheduleIfUnseen(remote.revisionId);
        })
        .catch(() => {
          // Offline / fallback already handled via build-time __APP_RELEASE_META__
        });
    }, 1300);

    return () => {
      active = false;
      window.clearTimeout(remoteTimer);
      if (openTimer !== null) window.clearTimeout(openTimer);
    };
  }, [isAuthenticated, isAppLocked]);

  // Allow manual replay anytime from Account Settings / Command Palette
  useEffect(() => {
    const handleOpenManual = () => {
      if (typeof window !== 'undefined') {
        setViewport({ w: window.innerWidth, h: window.innerHeight });
      }
      setStepIdx(0);
      setIsOpen(true);
    };
    window.addEventListener('open_whats_new_tour', handleOpenManual);
    return () => window.removeEventListener('open_whats_new_tour', handleOpenManual);
  }, []);

  const steps = useMemo<SpotlightStep[]>(() => {
    if (!liveRelease.highlights || liveRelease.highlights.length === 0) {
      return BASE_SPOTLIGHT_STEPS;
    }
    const updateStep: SpotlightStep = {
      id: 'release-updates',
      badge: `Updated • v${liveRelease.version}`,
      title: "What's New in This Update",
      description: liveRelease.date
        ? `Updated on ${liveRelease.date}. Here is what changed in this release:`
        : 'Here is what changed in the latest update:',
      highlights: liveRelease.highlights.slice(0, 3),
      preferredSide: 'bottom',
    };
    return [updateStep, ...BASE_SPOTLIGHT_STEPS];
  }, [liveRelease]);

  const currentStep = steps[stepIdx] || steps[0];

  const syncTargetPosition = useCallback(() => {
    if (!isOpen) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });
    setTargetRect(findVisibleElementRect(currentStep.selector));
    if (popRef.current) {
      setPopHeight(popRef.current.offsetHeight || 180);
    }
  }, [isOpen, currentStep.selector]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    syncTargetPosition();
    const raf = window.requestAnimationFrame(syncTargetPosition);
    window.addEventListener('resize', syncTargetPosition);
    window.addEventListener('scroll', syncTargetPosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncTargetPosition);
      window.removeEventListener('scroll', syncTargetPosition, true);
    };
  }, [isOpen, syncTargetPosition]);

  const finishTour = useCallback(
    (navigateHome: boolean) => {
      try {
        localStorage.setItem(WHATS_NEW_SEEN_KEY, liveRelease.version);
        localStorage.setItem(WHATS_NEW_REVISION_KEY, liveRelease.revisionId);
      } catch {
        // Ignore storage errors
      }
      triggerHaptic('light');
      setIsOpen(false);
      if (navigateHome && onNavigateTab) {
        onNavigateTab('dashboard');
      }
    },
    [liveRelease.version, liveRelease.revisionId, onNavigateTab]
  );

  useEscapeKey(() => finishTour(false), isOpen);

  if (!isOpen || typeof document === 'undefined') return null;

  const pad = 6;
  const popWidth = Math.min(340, Math.max(264, viewport.w - 24));
  const margin = 12;

  let popTop = Math.max(margin, (viewport.h - popHeight) / 2);
  let popLeft = Math.max(margin, (viewport.w - popWidth) / 2);

  if (targetRect) {
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height + pad);
    const spaceAbove = targetRect.top - pad;

    if (spaceBelow >= popHeight + margin || spaceBelow >= spaceAbove) {
      popTop = Math.min(
        viewport.h - popHeight - margin,
        targetRect.top + targetRect.height + pad + 10
      );
    } else {
      popTop = Math.max(
        margin,
        targetRect.top - pad - popHeight - 10
      );
    }

    const centeredLeft = targetRect.left + targetRect.width / 2 - popWidth / 2;
    popLeft = Math.max(margin, Math.min(viewport.w - popWidth - margin, centeredLeft));
  }

  const totalSteps = steps.length;
  const isLastStep = stepIdx >= totalSteps - 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Product Tour Step ${stepIdx + 1} of ${totalSteps}`}
      className="fixed inset-0 z-[100000] pointer-events-auto"
    >
      {/* Clickable Dimmed Catch Layer when no spotlight rect */}
      {!targetRect && (
        <div
          className="fixed inset-0 bg-slate-950/50 dark:bg-black/65 transition-opacity"
          onClick={() => finishTour(false)}
        />
      )}

      {/* Bright Blue Spotlight Cutout Ring around the active UI element */}
      {targetRect && (
        <>
          <div
            className="fixed inset-0 bg-transparent"
            onClick={() => finishTour(false)}
          />
          <div
            aria-hidden="true"
            className="fixed pointer-events-none rounded-xl border-2 border-[#007AFF] transition-all duration-200 ease-out"
            style={{
              top: Math.max(2, targetRect.top - pad),
              left: Math.max(2, targetRect.left - pad),
              width: targetRect.width + pad * 2,
              height: targetRect.height + pad * 2,
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.50), 0 0 0 4px rgba(0, 122, 255, 0.18)',
            }}
          />
        </>
      )}

      {/* Compact Floating Popover Card */}
      <div
        ref={popRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          top: popTop,
          left: popLeft,
          width: popWidth,
          maxWidth: 'calc(100vw - 24px)',
        }}
        className="fixed z-10 rounded-2xl bg-white dark:bg-[#1A1D24] border border-slate-200/90 dark:border-white/[0.12] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7)] p-4 transition-opacity duration-200 ease-out"
      >
        {currentStep.badge && (
          <div className="mb-1.5 inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-[#0066D6] dark:text-blue-300 text-[11px] font-semibold border border-blue-200/80 dark:border-blue-500/25">
            {currentStep.badge}
          </div>
        )}
        <h3 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight leading-snug">
          {currentStep.title}
        </h3>
        <p className="text-[13px] text-slate-600 dark:text-zinc-300 leading-relaxed mt-1.5">
          {currentStep.description}
        </p>

        {currentStep.highlights && currentStep.highlights.length > 0 && (
          <ul className="mt-2.5 space-y-1.5 border-t border-slate-100 dark:border-white/[0.08] pt-2.5">
            {currentStep.highlights.map((item, idx) => (
              <li key={idx} className="text-[12px] leading-snug text-slate-700 dark:text-zinc-200 flex items-start gap-2">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#007AFF] shrink-0" />
                <span className="min-w-0">
                  <strong className="font-semibold text-slate-900 dark:text-white">{item.label}:</strong>{' '}
                  <span className="text-slate-600 dark:text-zinc-300">{item.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 pt-1 flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-400 dark:text-zinc-500 tabular-nums select-none">
            {stepIdx + 1}/{totalSteps}
          </span>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => finishTour(false)}
              className="px-2 py-1 text-xs font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 transition-colors cursor-pointer"
            >
              Skip
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                if (isLastStep) {
                  finishTour(false);
                } else {
                  setStepIdx((prev) => Math.min(totalSteps - 1, prev + 1));
                }
              }}
              className="px-4 py-1.5 rounded-full text-xs font-semibold text-white bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 transition-all cursor-pointer shadow-xs"
            >
              {isLastStep ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default WhatsNewTourModal;
