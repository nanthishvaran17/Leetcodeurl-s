import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ChevronDown, RotateCcw, Check, X } from 'lucide-react';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { triggerHaptic } from '../../utils/haptics';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface DateOfBirthModalProps {
  isOpen: boolean;
  onClose: () => void;
  value: string; // DD/MM/YYYY or ''
  onChange: (formattedDob: string) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

interface ParsedDate {
  day: number;
  month: number; // 0-indexed (0..11)
  year: number;
}

function parseDob(raw: string): ParsedDate | null {
  const cleaned = (raw || '').trim();
  const match = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  let d = parseInt(match[1], 10);
  let m = parseInt(match[2], 10);
  const y = parseInt(match[3], 10);
  const maxYear = new Date().getFullYear();
  if (m > 12 && d >= 1 && d <= 12) {
    [d, m] = [m, d];
  }
  if (y < 1940 || y > maxYear || m < 1 || m > 12) return null;
  const daysInMonth = new Date(y, m, 0).getDate();
  if (d < 1 || d > daysInMonth) return null;
  return { day: d, month: m - 1, year: y };
}

function formatDob(d: ParsedDate): string {
  return `${String(d.day).padStart(2, '0')}/${String(d.month + 1).padStart(2, '0')}/${d.year}`;
}

function computeAge(d: ParsedDate): number {
  const today = new Date();
  let age = today.getFullYear() - d.year;
  const monthDiff = today.getMonth() - d.month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < d.day)) {
    age--;
  }
  return Math.max(0, age);
}

type PickerView = 'days' | 'months' | 'years';

export const DateOfBirthModal: React.FC<DateOfBirthModalProps> = React.memo(({
  isOpen,
  onClose,
  value,
  onChange,
}) => {
  const currentYear = new Date().getFullYear();
  useEscapeKey(onClose, isOpen);
  const minYear = 1945;
  const yearsList = useMemo(() => {
    const arr: number[] = [];
    for (let y = currentYear; y >= minYear; y--) arr.push(y);
    return arr;
  }, [currentYear]);

  const initialParsed = useMemo(() => parseDob(value), [value]);

  const [selected, setSelected] = useState<ParsedDate | null>(initialParsed);
  const [viewYear, setViewYear] = useState<number>(initialParsed?.year ?? 2002);
  const [viewMonth, setViewMonth] = useState<number>(initialParsed?.month ?? 0);
  const [viewMode, setViewMode] = useState<PickerView>('days');

  const activeYearRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      const parsed = parseDob(value);
      setSelected(parsed);
      setViewYear(parsed?.year ?? 2002);
      setViewMonth(parsed?.month ?? 0);
      setViewMode('days');
    }
  }, [isOpen, value]);

  useEffect(() => {
    if (isOpen && viewMode === 'years' && activeYearRef.current) {
      activeYearRef.current.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    }
  }, [isOpen, viewMode]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const cells: { day: number; offset: -1 | 0 | 1 }[] = [];
    for (let i = firstWeekday - 1; i >= 0; i--) {
      cells.push({ day: prevMonthDays - i, offset: -1 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, offset: 0 });
    }
    const remaining = 42 - cells.length;
    for (let d = 1; d <= remaining; d++) {
      cells.push({ day: d, offset: 1 });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const handlePrevMonth = () => {
    triggerHaptic('selection');
    if (viewMonth === 0) {
      if (viewYear > minYear) {
        setViewMonth(11);
        setViewYear(y => y - 1);
      }
    } else {
      setViewMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    triggerHaptic('selection');
    if (viewMonth === 11) {
      if (viewYear < currentYear) {
        setViewMonth(0);
        setViewYear(y => y + 1);
      }
    } else {
      setViewMonth(m => m + 1);
    }
  };

  const handleSelectDay = (day: number, offset: -1 | 0 | 1) => {
    triggerHaptic('selection');
    let targetMonth = viewMonth + offset;
    let targetYear = viewYear;
    if (targetMonth < 0) {
      targetMonth = 11;
      targetYear -= 1;
    } else if (targetMonth > 11) {
      targetMonth = 0;
      targetYear += 1;
    }
    if (targetYear < minYear || targetYear > currentYear) return;
    setViewYear(targetYear);
    setViewMonth(targetMonth);
    setSelected({ day, month: targetMonth, year: targetYear });
  };

  const handleApply = () => {
    triggerHaptic('selection');
    if (selected) {
      onChange(formatDob(selected));
    }
    onClose();
  };

  const handleClear = () => {
    triggerHaptic('selection');
    setSelected(null);
    onChange('');
    onClose();
  };

  const selectedAge = useMemo(() => (selected ? computeAge(selected) : null), [selected]);

  return (
    <GlobalModalBackdrop
      isOpen={isOpen}
      onClose={onClose}
      className="flex items-end sm:items-center justify-center p-0 sm:p-4 z-[9999]"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full sm:max-w-[380px] bg-white dark:bg-[#16191F] rounded-t-[28px] sm:rounded-3xl shadow-2xl border border-slate-200/80 dark:border-white/[0.09] overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
      >
        {/* Mobile grabber handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>

        {/* Studio Header */}
        <div className="px-5 pt-3.5 pb-3 border-b border-slate-100 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#1A1E26]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/25 shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white tracking-tight">
                    Date of Birth
                  </h3>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                    DD/MM/YYYY
                  </span>
                </div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  Tap month or year to jump quickly
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Preview Banner */}
          <div className="mt-3 px-3.5 py-2.5 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shadow-sm">
            <div>
              <span className="block text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Selected Date
              </span>
              <span className="text-sm font-black text-slate-900 dark:text-white">
                {selected
                  ? `${String(selected.day).padStart(2, '0')} ${MONTH_SHORT[selected.month]} ${selected.year}`
                  : 'Not selected yet'}
              </span>
            </div>
            {selected && selectedAge !== null ? (
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {formatDob(selected)}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-black">
                  {selectedAge} yrs
                </span>
              </div>
            ) : (
              <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-bold text-slate-400">
                DD/MM/YYYY
              </span>
            )}
          </div>
        </div>

        {/* Navigation Toolbar */}
        <div className="px-5 pt-3.5 pb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setViewMode(v => (v === 'months' ? 'days' : 'months'));
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 transition-all border ${
                viewMode === 'months'
                  ? 'bg-amber-500 text-white border-amber-500 shadow-sm shadow-amber-500/25'
                  : 'bg-slate-100/90 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-transparent hover:border-amber-300 dark:hover:border-amber-700'
              }`}
            >
              <span>{MONTH_NAMES[viewMonth]}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${viewMode === 'months' ? 'rotate-180' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setViewMode(v => (v === 'years' ? 'days' : 'years'));
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 transition-all border ${
                viewMode === 'years'
                  ? 'bg-amber-500 text-white border-amber-500 shadow-sm shadow-amber-500/25'
                  : 'bg-slate-100/90 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-transparent hover:border-amber-300 dark:hover:border-amber-700'
              }`}
            >
              <span className="font-mono">{viewYear}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${viewMode === 'years' ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {viewMode === 'days' ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-amber-100 hover:text-amber-700 dark:hover:bg-amber-900/40 dark:hover:text-amber-300 transition-colors"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-amber-100 hover:text-amber-700 dark:hover:bg-amber-900/40 dark:hover:text-amber-300 transition-colors"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setViewMode('days');
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors"
            >
              Back to Calendar
            </button>
          )}
        </div>

        {/* Main Body: Days / Months / Years */}
        <div className="px-5 pb-4">
          {viewMode === 'days' && (
            <div>
              <div className="grid grid-cols-7 gap-1 mb-1.5">
                {WEEKDAYS.map(w => (
                  <div
                    key={w}
                    className="text-center text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 py-1"
                  >
                    {w}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map((cell, idx) => {
                  const isCurrentMonth = cell.offset === 0;
                  const isSelected =
                    isCurrentMonth &&
                    selected !== null &&
                    selected.day === cell.day &&
                    selected.month === viewMonth &&
                    selected.year === viewYear;

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSelectDay(cell.day, cell.offset)}
                      className={`h-9 rounded-xl text-xs font-bold transition-all flex items-center justify-center ${
                        isSelected
                          ? 'bg-gradient-to-br from-amber-500 to-orange-500 text-white font-black shadow-md shadow-amber-500/30 scale-[1.03]'
                          : isCurrentMonth
                            ? 'text-slate-800 dark:text-slate-100 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-300'
                            : 'text-slate-300 dark:text-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {viewMode === 'months' && (
            <div className="grid grid-cols-3 gap-2 py-1">
              {MONTH_SHORT.map((mName, idx) => {
                const isActive = viewMonth === idx;
                return (
                  <button
                    key={mName}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setViewMonth(idx);
                      setViewMode('days');
                    }}
                    className={`py-3 rounded-2xl text-xs font-extrabold transition-all border ${
                      isActive
                        ? 'bg-gradient-to-br from-amber-500 to-orange-500 text-white border-transparent shadow-md shadow-amber-500/25'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200/60 dark:border-slate-700/60 hover:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                    }`}
                  >
                    {mName}
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'years' && (
            <div className="grid grid-cols-4 gap-1.5 max-h-[252px] overflow-y-auto pr-1 py-1">
              {yearsList.map(yr => {
                const isActive = viewYear === yr;
                return (
                  <button
                    key={yr}
                    ref={isActive ? activeYearRef : undefined}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setViewYear(yr);
                      setViewMode('months');
                    }}
                    className={`py-2.5 rounded-xl font-mono text-xs font-extrabold transition-all border ${
                      isActive
                        ? 'bg-gradient-to-br from-amber-500 to-orange-500 text-white border-transparent shadow-md shadow-amber-500/25'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200/60 dark:border-slate-700/60 hover:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                    }`}
                  >
                    {yr}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50/90 dark:bg-slate-900/90 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selected}
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 disabled:opacity-45 disabled:cursor-not-allowed shadow-md shadow-amber-500/25 transition-all"
            >
              <Check className="w-3.5 h-3.5" />
              Apply Date
            </button>
          </div>
        </div>
      </div>
    </GlobalModalBackdrop>
  );
});

DateOfBirthModal.displayName = 'DateOfBirthModal';
