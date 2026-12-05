import React from 'react';
import { motion } from 'framer-motion';
import { AnimatedNumber } from './AnimatedNumber';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ElementType;
  color?: 'blue' | 'green' | 'amber' | 'purple' | 'rose' | 'indigo';
  change?: string;
  loading?: boolean;
  onClick?: () => void;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  color = 'blue',
  change,
  loading = false,
  onClick
}) => {
  const colorStyles = {
    blue: 'text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-500/10',
    green: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10',
    amber: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10',
    purple: 'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-500/10',
    rose: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10',
    indigo: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10',
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-[#111622] p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] animate-pulse">
        <div className="flex items-center justify-between">
          <div className="space-y-2 flex-1">
            <div className="h-3 w-20 rounded skeleton-shimmer"></div>
            <div className="h-7 w-28 rounded skeleton-shimmer"></div>
            <div className="h-2.5 w-36 rounded skeleton-shimmer"></div>
          </div>
          <div className="w-10 h-10 rounded-xl skeleton-shimmer"></div>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      onClick={onClick}
      whileHover={onClick ? { y: -2 } : {}}
      whileTap={onClick ? { scale: 0.99 } : {}}
      transition={{ duration: 0.15 }}
      className={`bg-white dark:bg-[#111622] p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16] shadow-xs hover:shadow-md transition-all group relative overflow-hidden ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">{title}</p>
          <h3 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white mt-1.5 tracking-tight tabular-nums">
            {typeof value === 'number' || (typeof value === 'string' && /^\d+/.test(value)) ? (
              <AnimatedNumber value={value} />
            ) : (
              value
            )}
          </h3>
          {subtitle && <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>}
        </div>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${colorStyles[color]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      {change && (
        <div className="mt-3 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center space-x-1">
          <span>{change}</span>
        </div>
      )}
    </motion.div>
  );
};
