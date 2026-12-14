import React, { useState, useEffect, useRef, useCallback } from 'react';

interface AnimatedAppSplashScreenProps {
  onComplete?: () => void;
  minDurationMs?: number;
}

/**
 * Trending World-Class Ultra-Clean Light-Theme Launch Screen
 * Pure GPU-composited animations + 0-100% smooth counter without heavy JS animation runtime overhead.
 */
export const AnimatedAppSplashScreen: React.FC<AnimatedAppSplashScreenProps> = ({
  onComplete,
  minDurationMs = 1500
}) => {
  const [statusText, setStatusText] = useState('Connecting to Campus Roster...');
  const [progress, setProgress] = useState(0);
  const [isExiting, setIsExiting] = useState(false);
  const hasExitedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const triggerExit = useCallback(() => {
    if (hasExitedRef.current) return;
    hasExitedRef.current = true;
    setIsExiting(true);

    setTimeout(() => {
      onCompleteRef.current?.();
    }, 380);
  }, []);

  useEffect(() => {
    let rafId = 0;
    const startTime = performance.now();
    const fillDurationMs = 1150;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / fillDurationMs);
      // Cubic ease-out from 0 -> 100
      const eased = 1 - Math.pow(1 - t, 3);
      const nextVal = Math.min(100, Math.round(eased * 100));
      setProgress(nextVal);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    const t1 = setTimeout(() => {
      setStatusText('Syncing Contest Forensics...');
    }, 420);

    const t2 = setTimeout(() => {
      setStatusText('Workspace Ready');
      setProgress(100);
    }, 1050);

    // Ensure the logo completes its full rotation plus a brief settled rest at 100%
    const tExit = setTimeout(() => {
      triggerExit();
    }, Math.max(minDurationMs, 1500));

    // Hard fallback: never allow splash screen to trap user touches
    const hardSafety = setTimeout(() => {
      triggerExit();
    }, 2500);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(tExit);
      clearTimeout(hardSafety);
    };
  }, [minDurationMs, triggerExit]);

  return (
    <div
      className={`fixed inset-0 z-[100099] flex flex-col items-center justify-center bg-gradient-to-b from-[#FFFFFF] via-[#F8FAFC] to-[#F1F5F9] text-slate-900 select-none overflow-hidden transition-all duration-[380ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isExiting ? 'opacity-0 scale-105 pointer-events-none' : 'opacity-100 scale-100 touch-none'
      }`}
    >
      <style>{`
        @keyframes necSplashTileIn {
          from { opacity: 0; transform: translateY(14px) scale(0.88); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes necSplashTextIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes necSplashPillIn {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes necSplashLogoRotate {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes necSplashHaloSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(-360deg); }
        }
      `}</style>

      {/* Subtle Ambient Light Gradients (Clean Pastel Atmosphere) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-36 left-1/2 -translate-x-1/2 w-[600px] h-[340px] bg-gradient-to-b from-sky-400/15 via-blue-500/08 to-transparent rounded-full blur-[90px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[340px] h-[340px] bg-gradient-to-tr from-amber-400/10 via-indigo-400/08 to-transparent rounded-full blur-[80px]" />
        <div
          className="absolute inset-0 opacity-[0.045] pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(circle at 1px 1px, #002B49 1px, transparent 0)',
            backgroundSize: '24px 24px'
          }}
        />
      </div>

      {/* Centerpiece: Clean White Ceramic Jewel Emblem */}
      <div className="relative z-10 flex flex-col items-center justify-center px-4 sm:px-6 text-center w-full max-w-lg">
        {/* Floating Insignia Tile */}
        <div
          style={{ animation: 'necSplashTileIn 0.55s cubic-bezier(0.16, 1, 0.3, 1) backwards' }}
          className="relative mb-6 flex items-center justify-center"
        >
          {/* Outer Golden/Cyan Aura Halo */}
          <div
            style={{ animation: 'necSplashHaloSpin 14s linear infinite' }}
            className="absolute -inset-5 rounded-full bg-gradient-to-tr from-sky-400/30 via-amber-300/35 to-indigo-400/25 blur-xl opacity-80 pointer-events-none"
          />

          {/* White Ceramic Jewel Card */}
          <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-[30px] bg-white border border-slate-200/90 p-3 shadow-[0_20px_45px_rgba(0,43,73,0.12),0_4px_12px_rgba(0,0,0,0.04)] flex items-center justify-center overflow-hidden">
            {/* 45-degree Specular Light Reflection Sweep */}
            <div
              className="absolute inset-0 pointer-events-none opacity-30"
              style={{
                background: 'linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.9) 50%, transparent 65%)',
                animation: 'sheenSweep 3s ease-in-out infinite'
              }}
            />

            <img
              src="/round_logo.png"
              alt="Nandha 25th Silver Jubilee Emblem"
              width={112}
              height={112}
              style={{ animation: 'necSplashLogoRotate 1.35s cubic-bezier(0.22, 1, 0.36, 1) forwards' }}
              className="w-full h-full object-contain relative z-10 drop-shadow-[0_4px_10px_rgba(0,43,73,0.15)] rounded-full"
              onError={(e: any) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = '/nec_25_years_logo.png';
              }}
            />
          </div>
        </div>

        {/* Typography & Identity */}
        <div
          style={{ animation: 'necSplashTextIn 0.5s cubic-bezier(0.16, 1, 0.3, 1) 0.12s backwards' }}
          className="space-y-1.5"
        >
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50/80 border border-sky-200/60 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-[#006A94]" />
            <span className="text-[10.5px] font-bold text-[#006A94] tracking-wider uppercase">
              Nandha Engineering College
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black tracking-tight font-display text-[#002B49] uppercase">
            NANDHA INTELLIGENCE
          </h1>

          <p className="text-xs text-slate-500 font-semibold tracking-wide">
            Competitive Programming Forensics &amp; Roster Platform
          </p>
        </div>

        {/* Integrated Liquid Progress Capsule */}
        <div
          style={{ animation: 'necSplashPillIn 0.35s ease-out 0.18s backwards' }}
          className="mt-8 flex items-center justify-center"
        >
          <div className="relative overflow-hidden pl-3.5 pr-2.5 py-1.5 rounded-full bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-[0_4px_20px_rgba(0,43,73,0.07),0_1px_3px_rgba(0,0,0,0.04)] flex items-center space-x-3 min-w-[230px]">
            {/* Smooth Liquid Glass Gradient Fill inside the pill */}
            <div
              className="absolute inset-y-0 left-0 bg-gradient-to-r from-sky-400/15 via-[#006A94]/12 to-teal-400/15 border-r border-sky-400/30 transition-[width] duration-150 ease-out"
              style={{ width: `${progress}%` }}
            />

            {/* Left: Micro animated indicator */}
            <div className="relative z-10 flex items-center space-x-2.5 flex-1 min-w-0">
              {progress < 100 ? (
                <div className="w-3.5 h-3.5 rounded-full border-[2px] border-sky-200 border-t-[#006A94] animate-spin shrink-0" />
              ) : (
                <div className="w-3.5 h-3.5 rounded-full bg-emerald-500 flex items-center justify-center shrink-0 shadow-xs">
                  <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
              <span className="text-[11px] font-semibold text-slate-700 tracking-tight truncate">
                {statusText}
              </span>
            </div>

            {/* Right: Percentage Counter Badge (0% -> 100%) */}
            <span
              className="relative z-10 text-[10px] font-mono font-bold text-sky-800 bg-sky-50 px-2 py-0.5 rounded-full border border-sky-200/60 shadow-2xs shrink-0 text-center"
              style={{ minWidth: '3.4ch', fontVariantNumeric: 'tabular-nums' }}
            >
              {progress}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
