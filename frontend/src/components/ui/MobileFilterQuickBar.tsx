import React from 'react';
import {
  ArrowUpDown,
  Award,
  Building2,
  ChevronDown,
  GraduationCap,
  School,
  SlidersHorizontal,
} from 'lucide-react';

export type MobileQuickTab = 'all' | 'college' | 'department' | 'year' | 'performance' | 'sort';

interface MobileFilterQuickBarProps {
  activeFiltersCount: number;
  activeSortLabel: string;
  canFilterCollege: boolean;
  selectedCollege: string;
  activeCollegeLabel: string;
  selectedDept: string;
  activeDeptLabel: string;
  yearLevel: string;
  activeYearLabel: string;
  solvedFilter: string;
  activePerformanceLabel: string;
  isDeptLocked?: boolean;
  onOpenTab: (tab: MobileQuickTab) => void;
}

function compactAllLabel(label: string): string {
  if (/^all\s+/i.test(label)) return 'All';
  return label;
}

/**
 * Unified, zero-redundancy mobile filter & sort pill bar.
 * Combines Filters, Sort, and quick-scope pills into a compact wrap-safe bar.
 */
export const MobileFilterQuickBar: React.FC<MobileFilterQuickBarProps> = ({
  activeFiltersCount,
  activeSortLabel,
  canFilterCollege,
  selectedCollege,
  activeCollegeLabel,
  selectedDept,
  activeDeptLabel,
  yearLevel,
  activeYearLabel,
  solvedFilter,
  activePerformanceLabel,
  isDeptLocked = false,
  onOpenTab,
}) => {
  const isCollegeActive = selectedCollege !== 'all' && selectedCollege !== 'ALL';
  const isDeptActive = selectedDept !== 'all' && selectedDept !== 'ALL';
  const isYearActive = yearLevel !== 'all' && yearLevel !== 'ALL';
  const isSolvedActive = solvedFilter !== 'all' && solvedFilter !== 'ALL';
  const isSortActive = activeSortLabel !== 'Top Solvers';

  const quickChips = [
    ...(canFilterCollege
      ? [
          {
            key: 'college' as const,
            icon: School,
            prefix: 'College',
            value: compactAllLabel(activeCollegeLabel),
            active: isCollegeActive,
            locked: false,
            activeClasses:
              'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 shadow-2xs',
            iconClasses: 'text-emerald-600 dark:text-emerald-400',
            dotClass: 'bg-emerald-500',
          },
        ]
      : []),
    {
      key: 'department' as const,
      icon: Building2,
      prefix: 'Dept',
      value: compactAllLabel(activeDeptLabel),
      active: isDeptActive,
      locked: isDeptLocked,
      activeClasses:
        'bg-brand-500/12 text-brand-700 dark:text-brand-300 border-brand-500/35 shadow-2xs',
      iconClasses: 'text-brand-600 dark:text-brand-400',
      dotClass: 'bg-brand-500',
    },
    {
      key: 'year' as const,
      icon: GraduationCap,
      prefix: 'Year',
      value: compactAllLabel(activeYearLabel),
      active: isYearActive,
      locked: false,
      activeClasses:
        'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35 shadow-2xs',
      iconClasses: 'text-indigo-600 dark:text-indigo-400',
      dotClass: 'bg-indigo-500',
    },
    {
      key: 'performance' as const,
      icon: Award,
      prefix: 'Solved',
      value: compactAllLabel(activePerformanceLabel),
      active: isSolvedActive,
      locked: false,
      activeClasses:
        'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35 shadow-2xs',
      iconClasses: 'text-amber-600 dark:text-amber-400',
      dotClass: 'bg-amber-500',
    },
  ];

  return (
    <div className="block md:hidden w-full max-w-full overflow-hidden">
      <div className="flex flex-wrap items-center gap-1.5 w-full">
        {/* Compact All Filters Pill */}
        <button
          type="button"
          onClick={() => onOpenTab('all')}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold border transition-all active:scale-95 cursor-pointer touch-manipulation ${
            activeFiltersCount > 0
              ? 'bg-brand-600 text-white border-brand-600 shadow-xs'
              : 'bg-slate-100/90 dark:bg-navy-900/90 text-slate-800 dark:text-slate-100 border-slate-200/90 dark:border-white/[0.09]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>Filters</span>
          {activeFiltersCount > 0 && (
            <span className="min-w-[16px] h-4 px-1 rounded-full text-[10px] font-black bg-white/20 text-white flex items-center justify-center">
              {activeFiltersCount}
            </span>
          )}
        </button>

        {/* Compact Sort Pill */}
        <button
          type="button"
          onClick={() => onOpenTab('sort')}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all active:scale-95 cursor-pointer touch-manipulation ${
            isSortActive
              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 shadow-2xs'
              : 'bg-slate-50/90 dark:bg-navy-900/75 text-slate-700 dark:text-slate-200 border-slate-200/85 dark:border-white/[0.08]'
          }`}
          title="Sort Students"
        >
          <ArrowUpDown className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-extrabold">{activeSortLabel}</span>
          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* Quick-Filter Scope Chips */}
        {quickChips.map((chip) => {
          const Icon = chip.icon;
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => {
                if (!chip.locked) onOpenTab(chip.key);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all border touch-manipulation ${
                chip.locked ? 'cursor-default opacity-90' : 'cursor-pointer active:scale-95'
              } ${
                chip.active
                  ? chip.activeClasses
                  : 'bg-slate-50/90 dark:bg-navy-900/75 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20'
              }`}
            >
              <Icon className={`w-3 h-3 shrink-0 ${chip.active ? chip.iconClasses : 'text-slate-400 dark:text-slate-400'}`} />
              <span className="opacity-75 font-semibold">{chip.prefix}:</span>
              <span className="font-extrabold">{chip.value}</span>
              {chip.active && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${chip.dotClass}`} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};
