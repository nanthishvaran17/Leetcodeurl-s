import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock, Calendar } from 'lucide-react';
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
  const timeUnits = [
    { label: 'DAYS', value: time.days, accent: false },
    { label: 'HRS', value: time.hours, accent: false },
    { label: 'MINS', value: time.minutes, accent: false },
    { label: 'SECS', value: time.seconds, accent: true },
  ];

  return (
    <motion.div
      whileHover={{ y: -1 }}
      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
      className="relative overflow-hidden rounded-[22px] sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0d1425] shadow-[0_10px_30px_-12px_rgba(79,70,229,0.12),0_2px_6px_-2px_rgba(15,23,42,0.04)] dark:shadow-[0_16px_38px_-12px_rgba(0,0,0,0.62)] transition-all duration-300"
    >
      {/* Subtle Ambient Corner Glow (no hard border lines) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full blur-3xl ${
          isSessionLive
            ? 'bg-amber-400/15 dark:bg-amber-500/15'
            : 'bg-indigo-500/[0.08] dark:bg-indigo-500/[0.16]'
        }`}
      />

      <div className="relative z-10 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 sm:gap-5">
        {/* Left Section: Icon, Title, Status & Schedule Meta */}
        <div className="flex items-start gap-3 sm:gap-3.5 min-w-0 flex-1">
          <div className="relative shrink-0">
            {isSessionLive && (
              <span className="absolute -inset-1 rounded-2xl bg-amber-400/35 blur-md animate-pulse" />
            )}
            <div
              className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center text-white shadow-md ${
                isSessionLive
                  ? 'bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/25'
                  : 'bg-gradient-to-br from-brand-500 via-indigo-600 to-violet-600 shadow-indigo-500/25'
              }`}
            >
              <Clock className="w-5 h-5 sm:w-[22px] sm:h-[22px] text-white stroke-[2.2]" />
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="font-display font-extrabold text-[15px] sm:text-[18px] tracking-tight text-slate-900 dark:text-white truncate">
                {timing.headerTitle}
              </h4>

              <div className="flex items-center gap-1.5 shrink-0">
                {isSessionLive ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-600 dark:bg-amber-400" />
                    </span>
                    Live Now
                  </span>
                ) : timing.phase === 'COUNTDOWN_TODAY' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                    Today
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-400/25">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                    Upcoming
                  </span>
                )}
              </div>
            </div>

            <div className="text-[12px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 leading-snug">
              {timing.phase === 'NEXT_WEEK' && !isSessionLive ? (
                <AnimatePresence mode="wait">
                  <motion.span
                    key={quoteIndex}
                    initial={{ opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -2 }}
                    transition={{ duration: 0.25 }}
                    className="inline-block"
                  >
                    {MOTIVATIONAL_HOOKS[quoteIndex](displayName)}
                  </motion.span>
                </AnimatePresence>
              ) : (
                <span>{timing.subTitle}</span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 pt-0.5">
              <Calendar className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span>Every Sunday • 08:00 – 09:30 AM IST</span>
            </div>
          </div>
        </div>

        {/* Right / Bottom Section: Recessed Bento Precision Timer Tray */}
        <div className="w-full lg:w-auto lg:min-w-[310px] rounded-2xl bg-slate-50/95 dark:bg-white/[0.035] border border-slate-200/75 dark:border-white/[0.07] p-2 sm:p-2.5">
          <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] items-center gap-1 sm:gap-1.5">
            {timeUnits.map((unit, idx) => (
              <React.Fragment key={unit.label}>
                <div
                  className={`flex flex-col items-center justify-center rounded-xl py-2 sm:py-2.5 px-1.5 transition-colors ${
                    unit.accent
                      ? isSessionLive
                        ? 'bg-gradient-to-b from-amber-500 to-orange-600 text-white shadow-sm shadow-amber-500/25'
                        : 'bg-gradient-to-b from-brand-600 to-indigo-600 text-white shadow-sm shadow-indigo-500/25'
                      : 'bg-white dark:bg-[#141d33] border border-slate-200/80 dark:border-white/[0.07] shadow-[0_2px_6px_-2px_rgba(15,23,42,0.06)]'
                  }`}
                >
                  <span
                    className={`font-mono text-[20px] sm:text-2xl font-black leading-none tabular-nums tracking-tight ${
                      unit.accent ? 'text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {unit.value}
                  </span>
                  <span
                    className={`mt-1 font-mono text-[8.5px] sm:text-[9px] font-bold uppercase tracking-[0.14em] leading-none ${
                      unit.accent ? 'text-indigo-100' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {unit.label}
                  </span>
                </div>

                {idx < timeUnits.length - 1 && (
                  <div aria-hidden="true" className="flex flex-col items-center justify-center gap-1 px-0.5">
                    <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                    <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
};
