import React from 'react';
import { SlidersHorizontal } from 'lucide-react';

export type MobileQuickTab = 'all' | 'college' | 'department' | 'year' | 'performance' | 'sort';

interface MobileFilterQuickBarProps {
  activeFiltersCount: number;
  onOpenFilter: () => void;
}

/**
 * Single clean mobile-app-style Filter trigger button designed to sit inline
 * next to the Search bar (matching modern mobile marketplace / dashboard UX).
 */
export const MobileFilterQuickBar: React.FC<MobileFilterQuickBarProps> = ({
  activeFiltersCount,
  onOpenFilter,
}) => {
  const hasActive = activeFiltersCount > 0;

  return (
    <button
      type="button"
      onClick={onOpenFilter}
      aria-label={hasActive ? `Open filters (${activeFiltersCount} active)` : 'Open filters'}
      className={`md:hidden inline-flex items-center justify-center gap-1.5 h-11 min-h-[44px] px-3.5 rounded-2xl border text-xs font-extrabold transition-all active:scale-95 cursor-pointer shrink-0 touch-manipulation ${
        hasActive
          ? 'bg-gradient-to-r from-brand-600 to-indigo-600 text-white border-transparent shadow-md shadow-brand-500/25'
          : 'bg-slate-50 dark:bg-navy-900 text-slate-800 dark:text-slate-100 border-slate-200/95 dark:border-white/[0.1] hover:border-brand-500/40 shadow-2xs'
      }`}
    >
      <SlidersHorizontal className="w-4 h-4 shrink-0" />
      <span>Filter</span>
      {hasActive && (
        <span className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black bg-white/25 text-white flex items-center justify-center">
          {activeFiltersCount}
        </span>
      )}
    </button>
  );
};
