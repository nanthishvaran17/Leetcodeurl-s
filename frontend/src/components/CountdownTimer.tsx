import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface CountdownTimerProps {
  targetSeconds?: number;
  isLive?: boolean;
}

export const MOTIVATIONAL_HOOKS = [
  (name: string) => `One problem a day builds mastery, ${name}!`,
  (name: string) => `Consistency beats intensity, ${name}!`,
  (name: string) => `Keep grinding, every line of code counts, ${name}!`,
  (name: string) => `Master the patterns, conquer the contest, ${name}!`,
  (name: string) => `Small daily code reps build big careers, ${name}!`,
  (name: string) => `Turn tough bugs into deep breakthroughs, ${name}!`,
  (name: string) => `Every accepted submission counts toward greatness, ${name}!`,
  (name: string) => `Debug your limits & elevate your logic, ${name}!`,
  (name: string) => `Algorithms get sharper with daily practice, ${name}!`,
  (name: string) => `Sharpen your skills for Sunday's arena, ${name}!`,
  (name: string) => `Break complex challenges into simple daily wins, ${name}!`,
  (name: string) => `Stay focused, stay persistent, stay relentless, ${name}!`,
  (name: string) => `Clean logic and deep focus write the future, ${name}!`,
  (name: string) => `Your daily streak is your competitive advantage, ${name}!`,
  (name: string) => `Great coders are built one problem at a time, ${name}!`,
  (name: string) => `Embrace edge cases; mastery lives in details, ${name}!`,
  (name: string) => `Progress over perfection: keep pushing your code, ${name}!`,
  (name: string) => `Think before you code, optimize as you grow, ${name}!`,
  (name: string) => `Every runtime error is a step toward optimization, ${name}!`,
  (name: string) => `Confidence in coding comes from deliberate practice, ${name}!`,
  (name: string) => `Tackle hard problems; easy ones won't build strength, ${name}!`,
  (name: string) => `Step by step, line by line, you are building mastery, ${name}!`,
  (name: string) => `Cultivate patience: great algorithms take time to mature, ${name}!`,
  (name: string) => `Your mindset determines your algorithm's efficiency, ${name}!`,
  (name: string) => `Focus on understanding core patterns, ${name}!`,
  (name: string) => `Today's disciplined practice is tomorrow's top rank, ${name}!`,
  (name: string) => `From brute force to optimal solutions, keep evolving, ${name}!`,
  (name: string) => `Build resilience: every failed test case is free coaching, ${name}!`,
  (name: string) => `The code you write today shapes the engineer you become, ${name}!`,
  (name: string) => `Believe in your preparation and dominate the weekly contest, ${name}!`,
];

/**
 * Calculates a deterministic daily quote index (0 to 29) that updates strictly at 06:00 AM IST every day.
 * 06:00 AM IST to 05:59:59 AM IST next day = 1 full daily cycle.
 */
export function getDailyQuoteIndex(): number {
  try {
    const nowMs = Date.now();
    // Indian Standard Time (IST) offset = UTC + 5:30
    const istOffset = 5.5 * 60 * 60 * 1000;
    const istTimeMs = nowMs + istOffset;
    // Shift by -6 hours so the day boundary resets at 06:00:00 AM IST
    const sixAmCycleMs = istTimeMs - (6 * 60 * 60 * 1000);
    const dayEpoch = Math.floor(sixAmCycleMs / (24 * 60 * 60 * 1000));
    return Math.abs(dayEpoch) % MOTIVATIONAL_HOOKS.length;
  } catch {
    return 0;
  }
}

export function getIstSessionTiming(userName: string = 'User', customMotivation?: string): {
  isLive: boolean;
  secondsRemaining: number;
  phase: 'COUNTDOWN_TODAY' | 'LIVE_NOW' | 'NEXT_WEEK';
  headerTitle: string;
  subTitle: string;
} {
  try {
    // Get absolute UTC milliseconds since epoch
    const nowMs = Date.now();
    // Calculate IST time using fixed offset (UTC + 5:30)
    const istOffset = 5.5 * 60 * 60 * 1000;
    const istTimeMs = nowMs + istOffset;
    const istDate = new Date(istTimeMs);

    // Extract IST time components using UTC methods on the shifted date
    const dayOfWeek = istDate.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const hour = istDate.getUTCHours();
    const minute = istDate.getUTCMinutes();
    const second = istDate.getUTCSeconds();

    const secondsToday = hour * 3600 + minute * 60 + second;
    const startSec = 8 * 3600;         // 08:00:00 AM IST = 28,800s
    const endSec = 9 * 3600 + 30 * 60; // 09:30:00 AM IST = 34,200s

    if (dayOfWeek === 0) {
      // Sunday
      if (secondsToday < startSec) {
        // Before 8:00 AM today
        return {
          isLive: false,
          secondsRemaining: Math.max(0, startSec - secondsToday),
          phase: 'COUNTDOWN_TODAY',
          headerTitle: `${userName}'s Today Session`,
          subTitle: `Ready to code, ${userName}? 08:00 AM – 09:30 AM IST (Starts in)`
        };
      } else if (secondsToday <= endSec) {
        // 8:00 AM - 9:30 AM Live Window
        return {
          isLive: true,
          secondsRemaining: Math.max(0, endSec - secondsToday),
          phase: 'LIVE_NOW',
          headerTitle: `${userName}'s Today Session`,
          subTitle: `Ready to code, ${userName}? 08:00 AM – 09:30 AM IST (Session Active • Remaining)`
        };
      } else {
        // After 9:30 AM today -> Next Sunday
        const secondsRemaining = (7 * 86400) - (secondsToday - startSec);
        return {
          isLive: false,
          secondsRemaining: Math.max(0, secondsRemaining),
          phase: 'NEXT_WEEK',
          headerTitle: `${userName}'s Next Sunday Session`,
          subTitle: `Great work today, ${userName}! • Next: Sunday 08:00 AM IST`
        };
      }
    } else {
      // Monday (1) through Saturday (6)
      const daysUntilSunday = (7 - dayOfWeek) % 7;
      const secondsRemaining = (daysUntilSunday * 86400) + (startSec - secondsToday);
      const motivation = customMotivation || MOTIVATIONAL_HOOKS[getDailyQuoteIndex()](userName);
      return {
        isLive: false,
        secondsRemaining: Math.max(0, secondsRemaining),
        phase: 'NEXT_WEEK',
        headerTitle: `${userName}'s Next Sunday Session`,
        subTitle: `${motivation} • Next Window: 08:00 AM – 09:30 AM IST`
      };
    }
  } catch (_e) {
    return {
      isLive: false,
      secondsRemaining: 86400,
      phase: 'NEXT_WEEK',
      headerTitle: `${userName}'s Next Sunday Session`,
      subTitle: 'Official Monitoring Window: 08:00 AM – 09:30 AM IST'
    };
  }
}

export const CountdownTimer: React.FC<CountdownTimerProps> = ({ targetSeconds: _propTarget, isLive: propIsLive }) => {
  const { user } = useAuth();
  const rawName = user?.name ? user.name.split(' ')[0] : 'Admin';
  // Allow full first name up to 20 chars so names like Nanthishvaran aren't cut off
  const firstName = rawName.length > 20 ? rawName.substring(0, 18) + '...' : rawName;
  const displayName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : 'Admin';

  const [quoteIndex, setQuoteIndex] = useState(() => getDailyQuoteIndex());

  const [timing, setTiming] = useState(() =>
    getIstSessionTiming(displayName, MOTIVATIONAL_HOOKS[getDailyQuoteIndex()](displayName))
  );

  useEffect(() => {
    const updateTiming = () => {
      const currentQuoteIdx = getDailyQuoteIndex();
      setQuoteIndex(currentQuoteIdx);
      setTiming(getIstSessionTiming(displayName, MOTIVATIONAL_HOOKS[currentQuoteIdx](displayName)));
    };
    updateTiming();
    const interval = setInterval(updateTiming, 1000);
    return () => clearInterval(interval);
  }, [displayName]);

  const isSessionLive = propIsLive !== undefined ? propIsLive : timing.isLive;
  const secondsLeft = timing.secondsRemaining;

  const formatTime = (totalSeconds: number) => {
    const days = Math.floor(totalSeconds / (3600 * 24));
    const hours = Math.floor((totalSeconds % (3600 * 24)) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return {
      days: String(days).padStart(2, '0'),
      hours: String(hours).padStart(2, '0'),
      minutes: String(minutes).padStart(2, '0'),
      seconds: String(seconds).padStart(2, '0')
    };
  };

  const time = formatTime(secondsLeft);

  return (
    <motion.div
      whileHover={{ scale: 1.002 }}
      transition={{ type: "spring", stiffness: 350, damping: 25 }}
      className="relative overflow-hidden rounded-2xl border-[1.5px] border-indigo-200/95 dark:border-indigo-500/30 ring-1 ring-slate-900/[0.04] dark:ring-white/[0.06] bg-gradient-to-br from-white via-slate-50/70 to-indigo-50/60 dark:from-navy-900 dark:via-navy-900/95 dark:to-indigo-950/40 shadow-[0_6px_22px_-6px_rgba(79,70,229,0.14)] dark:shadow-[0_14px_34px_-8px_rgba(0,0,0,0.6)] transition-all duration-300"
    >
      {/* Crisp Top Accent Strip */}
      <div className="h-[3px] w-full bg-gradient-to-r from-brand-500 via-indigo-500 to-purple-500" />

      <div className="p-3.5 sm:p-5 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3.5 sm:gap-5 w-full relative z-10">
        {/* Left Section: Compact Icon Badge, Title & Motivation */}
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div className="relative flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
            {isSessionLive && (
              <span className="absolute -inset-1 rounded-xl bg-amber-400/30 blur-sm animate-pulse opacity-70" />
            )}
            <div className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-brand-500 via-indigo-600 to-indigo-700 text-white shadow-sm shadow-indigo-500/25 border border-indigo-400/40 flex items-center justify-center">
              <Clock className="w-5 h-5 text-white stroke-[2.25]" />
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="font-extrabold text-sm sm:text-lg tracking-tight text-slate-900 dark:text-white truncate">
                {timing.headerTitle}
              </h4>

              {isSessionLive ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300/80 dark:border-amber-500/35 shrink-0">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-600"></span>
                  </span>
                  <span>LIVE NOW</span>
                </span>
              ) : timing.phase === 'COUNTDOWN_TODAY' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300/80 dark:border-amber-500/35 shrink-0">
                  <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  <span>TODAY</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-500/35 shrink-0">
                  <Clock className="w-3 h-3 text-brand-600 dark:text-brand-400" />
                  <span>COUNTDOWN</span>
                </span>
              )}
            </div>

            <div className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
              {timing.phase === 'NEXT_WEEK' && !isSessionLive ? (
                <AnimatePresence mode="wait">
                  <motion.span
                    key={quoteIndex}
                    initial={{ opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -2 }}
                    transition={{ duration: 0.25 }}
                    className="inline-block text-slate-700 dark:text-slate-200 font-semibold"
                  >
                    {MOTIVATIONAL_HOOKS[quoteIndex](displayName)}
                  </motion.span>
                </AnimatePresence>
              ) : (
                <span className="font-semibold text-slate-700 dark:text-slate-200">{timing.subTitle}</span>
              )}
            </div>
          </div>
        </div>

        {/* Right Section: Compact Crisp Digit Cards */}
        <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] lg:flex items-center gap-1.5 sm:gap-2.5 font-mono w-full lg:w-auto pt-2.5 lg:pt-0 border-t lg:border-t-0 border-slate-200/80 dark:border-white/[0.08]">
          {/* Days Box */}
          <div className="flex flex-col items-center">
            <div className="w-full lg:w-[58px] py-1.5 sm:py-2 px-2 rounded-xl bg-white dark:bg-navy-950/90 border border-slate-300/90 dark:border-slate-700 shadow-2xs text-center">
              <span className="text-lg sm:text-2xl font-mono font-black text-slate-900 dark:text-white leading-none">
                {time.days}
              </span>
            </div>
            <span className="text-[9px] font-mono font-extrabold mt-1 uppercase tracking-widest text-slate-500 dark:text-slate-400">
              DAYS
            </span>
          </div>

          <span className="text-base sm:text-xl font-mono font-black text-slate-400 dark:text-slate-600 mb-3.5">:</span>

          {/* Hours Box */}
          <div className="flex flex-col items-center">
            <div className="w-full lg:w-[58px] py-1.5 sm:py-2 px-2 rounded-xl bg-white dark:bg-navy-950/90 border border-slate-300/90 dark:border-slate-700 shadow-2xs text-center">
              <span className="text-lg sm:text-2xl font-mono font-black text-slate-900 dark:text-white leading-none">
                {time.hours}
              </span>
            </div>
            <span className="text-[9px] font-mono font-extrabold mt-1 uppercase tracking-widest text-slate-500 dark:text-slate-400">
              HRS
            </span>
          </div>

          <span className="text-base sm:text-xl font-mono font-black text-slate-400 dark:text-slate-600 mb-3.5">:</span>

          {/* Minutes Box */}
          <div className="flex flex-col items-center">
            <div className="w-full lg:w-[58px] py-1.5 sm:py-2 px-2 rounded-xl bg-white dark:bg-navy-950/90 border border-slate-300/90 dark:border-slate-700 shadow-2xs text-center">
              <span className="text-lg sm:text-2xl font-mono font-black text-slate-900 dark:text-white leading-none">
                {time.minutes}
              </span>
            </div>
            <span className="text-[9px] font-mono font-extrabold mt-1 uppercase tracking-widest text-slate-500 dark:text-slate-400">
              MINS
            </span>
          </div>

          <span className="text-base sm:text-xl font-mono font-black text-slate-400 dark:text-slate-600 mb-3.5">:</span>

          {/* Seconds Box */}
          <div className="flex flex-col items-center">
            <div className="w-full lg:w-[58px] py-1.5 sm:py-2 px-2 rounded-xl bg-gradient-to-b from-brand-50 to-indigo-100/70 dark:from-navy-800 dark:to-indigo-950/70 border-[1.5px] border-brand-400/90 dark:border-brand-500/50 shadow-2xs text-center">
              <span className="text-lg sm:text-2xl font-mono font-black text-brand-600 dark:text-brand-400 leading-none">
                {time.seconds}
              </span>
            </div>
            <span className="text-[9px] font-mono font-extrabold mt-1 uppercase tracking-widest text-brand-600 dark:text-brand-400">
              SECS
            </span>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
