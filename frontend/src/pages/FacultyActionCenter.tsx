import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquare, Square, Users, Sparkles,
  ShieldAlert, AlertTriangle, CheckCircle2, Clock, Search, RefreshCw,
  ChevronDown, ChevronUp, X, Send, Activity, User, Check, Building2, GraduationCap,
  Target, FileText, ArrowUpRight, RotateCcw, Eye, Award,
  SlidersHorizontal, MessageCircle, Phone
} from 'lucide-react';
import {
  getFacultyActionKPIs, getFacultyActionsList, updateFacultyAction,
  escalateAction, getActionTimeline, triggerSignalDetection,
  FacultyActionKPIs, FacultyActionItem, ActionTimelineEvent, UpdateActionPayload
} from '../services/intelligenceService';
const BulkWhatsAppModal = React.lazy(() => import('../components/BulkWhatsAppModal').then(m => ({ default: m.BulkWhatsAppModal })));
const StudentWhatsAppModal = React.lazy(() => import('../components/StudentWhatsAppModal').then(m => ({ default: m.StudentWhatsAppModal })));
const IDCardGenerator = React.lazy(() => import('../components/IDCardGenerator').then(m => ({ default: m.IDCardGenerator })));
import { StudentCodingProfileView } from '../components/StudentCodingProfileView';
import { GlobalFilter } from '../components/GlobalFilter';
import { SwipeHandle } from '../components/SwipeHandle';
import { ModernSearchInput } from '../components/ui/ModernSearchInput';
import { useKeyboardContext } from '../context/KeyboardContext';
import { useDepartments } from '../contexts/DepartmentContext';
import { useAuth } from '../context/AuthContext';
import axios from 'axios';
import { useDebounce } from '../hooks/useDebounce';
import { isValidWhatsAppPhone, formatDisplayPhone, buildWhatsAppDirectUrl } from '../utils/phoneUtils';

// Priority Config (Red=Critical, Orange=High, Amber=Medium, Green=Low)
const PRIORITY_CONFIG: Record<string, { tw: string; dot: string; accent: string; icon: React.ReactNode }> = {
  Critical: { tw: 'bg-rose-50/90 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200/80 dark:border-rose-500/20 font-semibold', dot: 'bg-rose-500 dark:bg-rose-400', accent: 'border-l-rose-500', icon: <ShieldAlert size={11} strokeWidth={2.5} /> },
  High: { tw: 'bg-orange-50/90 dark:bg-orange-500/10 text-orange-700 dark:text-orange-400 border border-orange-200/80 dark:border-orange-500/20 font-semibold', dot: 'bg-orange-500 dark:bg-orange-400', accent: 'border-l-orange-500', icon: <AlertTriangle size={11} strokeWidth={2.5} /> },
  Medium: { tw: 'bg-amber-50/90 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-500/20 font-semibold', dot: 'bg-amber-500 dark:bg-amber-400', accent: 'border-l-amber-500', icon: <Clock size={11} strokeWidth={2.5} /> },
  Low: { tw: 'bg-emerald-50/90 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/20 font-semibold', dot: 'bg-emerald-500 dark:bg-emerald-400', accent: 'border-l-emerald-500', icon: <Activity size={11} strokeWidth={2.5} /> },
};

const STATUS_CONFIG: Record<string, string> = {
  Pending: 'bg-slate-100/80 dark:bg-white/[0.05] text-slate-600 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.08] font-medium',
  'In Progress': 'bg-blue-50/90 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-200/80 dark:border-blue-500/20 font-medium',
  Monitoring: 'bg-amber-50/90 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-500/20 font-medium',
  Completed: 'bg-cyan-50/90 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-200/80 dark:border-cyan-500/20 font-medium',
  Resolved: 'bg-emerald-50/90 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/20 font-medium',
  Overdue: 'bg-rose-50/90 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200/80 dark:border-rose-500/20 font-medium',
  Escalated: 'bg-purple-50/90 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-200/80 dark:border-purple-500/20 font-medium',
};

const HEADER_COLUMN_CONFIG: Record<string, {
  color: string;
  badgeBg: string;
  icon?: React.ReactNode;
}> = {
  Student: {
    color: 'text-slate-800 dark:text-slate-100',
    badgeBg: 'bg-slate-200/70 dark:bg-navy-800 border-slate-300 dark:border-navy-700',
    icon: <GraduationCap size={12} className="text-slate-600 dark:text-slate-400 shrink-0" />,
  },
  Priority: {
    color: 'text-rose-700 dark:text-rose-300',
    badgeBg: 'bg-rose-50 dark:bg-rose-950/50 border-rose-200/80 dark:border-rose-900/60',
    icon: <ShieldAlert size={12} className="text-rose-500 shrink-0" />,
  },
  Stats: {
    color: 'text-indigo-700 dark:text-indigo-300',
    badgeBg: 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200/80 dark:border-indigo-900/60',
    icon: <Target size={12} className="text-indigo-500 shrink-0" />,
  },
  Signal: {
    color: 'text-sky-700 dark:text-sky-300',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/50 border-sky-200/80 dark:border-sky-900/60',
    icon: <Activity size={12} className="text-sky-500 shrink-0" />,
  },
  Status: {
    color: 'text-amber-700 dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-900/60',
    icon: <Clock size={12} className="text-amber-500 shrink-0" />,
  },
  Faculty: {
    color: 'text-purple-700 dark:text-purple-300',
    badgeBg: 'bg-purple-50 dark:bg-purple-950/50 border-purple-200/80 dark:border-purple-900/60',
    icon: <Users size={12} className="text-purple-500 shrink-0" />,
  },
  Breakdown: {
    color: 'text-emerald-700 dark:text-emerald-300',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-900/60',
    icon: <Sparkles size={12} className="text-emerald-500 shrink-0" />,
  },
  Actions: {
    color: 'text-brand-700 dark:text-brand-300',
    badgeBg: 'bg-brand-50 dark:bg-brand-950/60 border-brand-200/80 dark:border-brand-900/60',
    icon: <ArrowUpRight size={12} className="text-brand-600 dark:text-brand-400 shrink-0" />,
  },
};

const EVENT_COLOR: Record<string, string> = {
  ACTION_CREATED: 'text-brand-400',
  STATUS_CHANGED: 'text-blue-400',
  FACULTY_ASSIGNED: 'text-emerald-400',
  NOTE_ADDED: 'text-amber-400',
  FOLLOW_UP_SCHEDULED: 'text-pink-400',
  ESCALATED: 'text-purple-400',
  RESOLVED: 'text-emerald-400',
  PRIORITY_CHANGED: 'text-orange-400',
};

// Score Tooltip Badge 
const PriorityBadge: React.FC<{ priority: string; score: number; reason: string }> = ({ priority, score, reason }) => {
  const [show, setShow] = useState(false);
  const cfg = PRIORITY_CONFIG[priority] || PRIORITY_CONFIG.Low;
  return (
    <div className="relative inline-block">
      <span
        onMouseEnter={() => setShow(true)}
        onMouseLeave={() => setShow(false)}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] leading-tight whitespace-nowrap cursor-default select-none ${cfg.tw}`}
      >
        {cfg.icon}
        <span>{priority}</span>
        <span className="opacity-70 font-mono text-[10px]">{score}</span>
      </span>
      {show && (
        <div className="absolute top-[110%] left-0 z-50 w-64 p-3 rounded-xl text-xs bg-slate-900 dark:bg-navy-950 text-white border border-slate-700 dark:border-navy-700 shadow-xl leading-relaxed pointer-events-none">
          <div className="font-extrabold mb-1 text-amber-400">Score: {score}/100</div>
          <div className="text-slate-300">{reason}</div>
        </div>
      )}
    </div>
  );
};

const CustomSelect: React.FC<{
  value: string;
  onChange: (v: string) => void;
  options: { label: string; value: string; shortLabel?: string; icon?: React.ReactNode; badge?: string; badgeColor?: string }[];
  placeholder: string;
  icon?: React.ReactNode;
  alignRight?: boolean;
}> = ({ value, onChange, options, placeholder, icon, alignRight = false }) => {
  const [open, setOpen] = useState(false);
  const selected = options.find(o => o.value === value);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const [dropdownSide, setDropdownSide] = useState<'left' | 'right'>(alignRight ? 'right' : 'left');
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [searchQuery, setSearchQuery] = useState('');

  const updateAlignment = useCallback(() => {
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const expectedMenuWidth = 280;

      // Smart boundary check:
      // 1. If opening right-aligned would overflow the left edge of viewport, align left.
      // 2. If opening left-aligned would overflow the right edge of viewport, align right.
      // 3. Otherwise, use alignRight preference.
      if (rect.right - expectedMenuWidth < 8) {
        setDropdownSide('left');
      } else if (rect.left + expectedMenuWidth > viewportWidth - 8) {
        setDropdownSide('right');
      } else {
        setDropdownSide(alignRight ? 'right' : 'left');
      }
    }
  }, [alignRight]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
      updateAlignment();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [updateAlignment]);

  const toggleDropdown = () => {
    if (!open) {
      setSearchQuery('');
      updateAlignment();
    }
    setOpen(prev => !prev);
  };

  // Lock body scroll when mobile bottom sheet is open
  useEffect(() => {
    if (open && isMobile) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [open, isMobile]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    if (open) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  // Close on outside click for desktop
  useEffect(() => {
    if (!isMobile && open) {
      const handleClick = (e: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      document.addEventListener('mousedown', handleClick);
      return () => {
        document.removeEventListener('mousedown', handleClick);
      };
    }
  }, [open, isMobile]);



  const filteredOptions = searchQuery.trim()
    ? options.filter(opt => {
      const q = searchQuery.toLowerCase();
      return (
        opt.label.toLowerCase().includes(q) ||
        (opt.shortLabel && opt.shortLabel.toLowerCase().includes(q)) ||
        (opt.badge && opt.badge.toLowerCase().includes(q))
      );
    })
    : options;

  return (
    <div className="relative flex-1 w-full md:w-auto md:flex-initial min-w-0 md:min-w-[102px]" ref={containerRef}>
      <button
        onClick={toggleDropdown}
        className={`flex items-center justify-between gap-1.5 sm:gap-2 w-full sm:w-auto md:min-w-[115px] lg:min-w-[125px] xl:min-w-[135px] px-2.5 sm:px-3 py-2 sm:py-2.5 rounded-xl border transition-all cursor-pointer font-bold text-xs sm:text-sm shadow-xs active:scale-95 ${open
          ? 'border-indigo-500 bg-white dark:bg-navy-950 ring-4 ring-indigo-500/10'
          : value
            ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
            : 'border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-950 text-slate-800 dark:text-slate-200 hover:border-slate-400'
          }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className={value ? 'text-indigo-600 dark:text-indigo-400 shrink-0' : 'text-slate-400 shrink-0'}>{icon || selected?.icon}</span>
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {selected?.badge && (
              <span className={`px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-black uppercase shrink-0 ${selected.badgeColor || 'bg-slate-100 text-slate-600'}`}>
                {selected.badge}
              </span>
            )}
            <span className="truncate text-left text-[11px] sm:text-sm whitespace-nowrap">{selected ? (selected.shortLabel || selected.label) : placeholder}</span>
          </div>
        </div>
        <ChevronDown size={14} className={`transition-transform duration-300 shrink-0 ${open ? 'rotate-180 text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`} />
      </button>

      {/* Desktop Dropdown Popover */}
      {open && !isMobile && (
        <div className={`absolute z-50 top-[110%] ${dropdownSide === 'right' ? 'right-0' : 'left-0'} w-[280px] sm:min-w-[320px] max-w-[calc(100vw-24px)] p-1.5 rounded-2xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 shadow-xl animate-fade-in-up`}>
          <button
            onClick={() => { onChange(''); setOpen(false); }}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${!value
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800'
              }`}
          >
            <div className="flex items-center gap-3">
              <span className="opacity-70">{icon}</span>
              <span>{placeholder}</span>
            </div>
            {!value && <Check size={16} strokeWidth={3} />}
          </button>

          <div className="h-px bg-slate-100 dark:bg-navy-800 my-1.5 mx-2" />

          <div className="max-h-[300px] overflow-y-auto custom-scrollbar pr-1">
            {options.map((opt) => {
              const isSelected = value === opt.value;
              return (
                <button
                  key={opt.value}
                  onClick={() => { onChange(opt.value); setOpen(false); }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer mb-1 last:mb-0 ${isSelected
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800'
                    }`}
                >
                  <div className="flex items-center gap-3">
                    <span className={isSelected ? 'text-white opacity-90' : 'text-slate-400'}>{opt.icon}</span>
                    {opt.badge && (
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${isSelected ? 'bg-white/20 text-white' : opt.badgeColor || 'bg-slate-100 text-slate-600'
                        }`}>
                        {opt.badge}
                      </span>
                    )}
                    <span>{opt.label}</span>
                  </div>
                  {isSelected && <Check size={16} strokeWidth={3} />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Mobile Native-Style Bottom Sheet Drawer */}
      {open && isMobile && createPortal(
        <div className="fixed inset-0 z-[100000] flex flex-col justify-end isolate">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity animate-fade-in"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          {/* Bottom Sheet Drawer Container */}
          <div
            className="relative z-10 w-full max-h-[85dvh] bg-white dark:bg-navy-950 rounded-t-[32px] border-t border-slate-200/90 dark:border-navy-800 shadow-[0_-12px_45px_rgba(0,0,0,0.35)] flex flex-col animate-slide-up-drawer overflow-hidden"
            style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 20px))' }}
            role="dialog"
            aria-modal="true"
            data-bottom-sheet="true"
          >
            {/* Grab Handle Header area with swipe down to dismiss */}
            <SwipeHandle onClose={() => setOpen(false)} className="pt-3 pb-1" pillClassName="bg-slate-300 dark:bg-navy-700" />

            {/* Title Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 dark:border-navy-800/80 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 shadow-xs border border-indigo-100 dark:border-indigo-900/50">
                  {icon || <SlidersHorizontal size={18} />}
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-base text-slate-900 dark:text-white truncate">
                    {placeholder}
                  </h3>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                    {selected ? `Current: ${selected.label}` : 'Select a filter option'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Quick Search for large option sets (e.g. > 4 items) */}
            {options.length > 4 && (
              <div className="px-4 pt-3 pb-1 shrink-0">
                <div className="relative flex items-center">
                  <Search size={15} className="absolute left-3.5 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder={`Search ${placeholder.toLowerCase()}...`}
                    className="w-full pl-9 pr-8 py-2.5 text-xs font-semibold rounded-2xl bg-slate-100 dark:bg-navy-900/90 border border-slate-200 dark:border-navy-800 text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:outline-none focus:border-indigo-500 transition-colors"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-0.5"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Options List */}
            <div className="overflow-y-auto px-4 py-3 space-y-2 overscroll-contain flex-1">
              {/* Default / Reset button (All Priorities / All Statuses etc) */}
              {!searchQuery && (
                <button
                  onClick={() => { onChange(''); setOpen(false); }}
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl text-sm font-bold transition-all cursor-pointer ${!value
                    ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-lg shadow-indigo-600/30'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-navy-900 bg-slate-50/80 dark:bg-navy-900/60 border border-slate-200/70 dark:border-navy-800'
                    }`}
                >
                  <div className="flex items-center gap-3">
                    <span className={!value ? 'text-white' : 'text-slate-400'}>{icon}</span>
                    <span className="font-extrabold">{placeholder}</span>
                  </div>
                  {!value && <Check size={18} strokeWidth={3} className="shrink-0" />}
                </button>
              )}

              {/* Individual Options */}
              {filteredOptions.map((opt) => {
                const isSelected = value === opt.value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => { onChange(opt.value); setOpen(false); }}
                    className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl text-sm font-bold transition-all cursor-pointer ${isSelected
                      ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-lg shadow-indigo-600/30'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-navy-900 bg-slate-50/80 dark:bg-navy-900/60 border border-slate-200/70 dark:border-navy-800'
                      }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={isSelected ? 'text-white' : 'text-slate-400'}>{opt.icon}</span>
                      {opt.badge && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-black uppercase tracking-wider shrink-0 ${isSelected ? 'bg-white/20 text-white' : opt.badgeColor || 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}>
                          {opt.badge}
                        </span>
                      )}
                      <span className="truncate text-left font-bold">{opt.label}</span>
                    </div>
                    {isSelected && <Check size={18} strokeWidth={3} className="shrink-0" />}
                  </button>
                );
              })}

              {filteredOptions.length === 0 && (
                <div className="py-8 text-center text-xs font-semibold text-slate-400">
                  No matching options found
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

// Mobile Slide-up Bottom Sheet Filter Drawer for Faculty Action Center
const FacultyMobileFilterDrawer: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  filterPriority: string;
  setFilterPriority: (v: string) => void;
  filterStatus: string;
  setFilterStatus: (v: string) => void;
  filterDept: string;
  setFilterDept: (v: string) => void;
  filterYear: string;
  setFilterYear: (v: string) => void;
  filterStaff: string;
  setFilterStaff: (v: string) => void;
  filterOverdue: boolean;
  setFilterOverdue: (v: boolean) => void;
  filterEscalated: boolean;
  setFilterEscalated: (v: boolean) => void;
  canFilterDepts: boolean;
  deptOptions: { label: string; value: string; shortLabel?: string; badge?: string }[];
  staffOptions: { label: string; value: string }[];
  activeFilterCount: number;
  onResetAll: () => void;
}> = ({
  isOpen,
  onClose,
  filterPriority,
  setFilterPriority,
  filterStatus,
  setFilterStatus,
  filterDept,
  setFilterDept,
  filterYear,
  setFilterYear,
  filterStaff,
  setFilterStaff,
  filterOverdue,
  setFilterOverdue,
  filterEscalated,
  setFilterEscalated,
  canFilterDepts,
  deptOptions,
  staffOptions,
  activeFilterCount,
  onResetAll,
}) => {
    useEffect(() => {
      if (isOpen) {
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
          document.body.style.overflow = prev;
        };
      }
    }, [isOpen]);

    if (!isOpen) return null;

    const priorities = [
      { label: 'All', value: '' },
      { label: 'Critical', value: 'Critical' },
      { label: 'High', value: 'High' },
      { label: 'Medium', value: 'Medium' },
      { label: 'Low', value: 'Low' },
    ];

    const statuses = [
      { label: 'All', value: '' },
      { label: 'Pending', value: 'Pending' },
      { label: 'In Progress', value: 'In Progress' },
      { label: 'Monitoring', value: 'Monitoring' },
      { label: 'Completed', value: 'Completed' },
      { label: 'Resolved', value: 'Resolved' },
    ];

    const years = [
      { label: 'All Years', value: '' },
      { label: 'I Year', value: 'I Year' },
      { label: 'II Year', value: 'II Year' },
      { label: 'III Year', value: 'III Year' },
      { label: 'IV Year', value: 'IV Year' },
    ];

    return createPortal(
      <div
        className="fixed inset-0 z-[999999] flex items-end justify-center bg-slate-950/85 dark:bg-black/90 backdrop-blur-md animate-fade-in touch-manipulation"
        onClick={onClose}
      >
        <div
          className="w-full max-h-[85vh] bg-white dark:bg-navy-950 rounded-t-3xl border-t border-slate-200 dark:border-navy-800 flex flex-col shadow-2xl overflow-hidden animate-slide-up"
          onClick={e => e.stopPropagation()}
        >
          {/* Drag Handle Bar */}
          <div className="pt-3 pb-1 flex flex-col items-center select-none shrink-0 cursor-grab">
            <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-navy-700" />
          </div>

          {/* Drawer Header */}
          <div className="px-5 py-3 flex items-center justify-between border-b border-slate-100 dark:border-navy-800 shrink-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-brand-500" />
              <h3 className="text-sm font-black text-slate-900 dark:text-white">Filter Action Items</h3>
              {activeFilterCount > 0 && (
                <span className="w-5 h-5 rounded-full bg-brand-600 text-white text-[10px] font-black flex items-center justify-center font-mono">
                  {activeFilterCount}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X size={16} />
            </button>
          </div>

          {/* Scrollable Filter Options Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs font-sans">
            {/* 1. Priority */}
            <div>
              <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Priority
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {priorities.map(p => {
                  const isSelected = filterPriority === p.value;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setFilterPriority(p.value)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center cursor-pointer ${isSelected
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                        }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Status */}
            <div>
              <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Intervention Status
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {statuses.map(s => {
                  const isSelected = filterStatus === s.value;
                  return (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => setFilterStatus(s.value)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center cursor-pointer ${isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                        }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Department (if authorized) */}
            {canFilterDepts && (
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Department
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterDept('')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center cursor-pointer ${!filterDept
                      ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                      }`}
                  >
                    All Departments
                  </button>
                  {deptOptions.map(d => {
                    const isSelected = filterDept === d.value;
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => setFilterDept(d.value)}
                        className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center truncate cursor-pointer ${isSelected
                          ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                          : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                          }`}
                        title={d.label}
                      >
                        {d.shortLabel || d.badge || d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. Academic Year */}
            <div>
              <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Academic Year
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {years.map(y => {
                  const isSelected = filterYear === y.value;
                  return (
                    <button
                      key={y.label}
                      type="button"
                      onClick={() => setFilterYear(y.value)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center cursor-pointer ${isSelected
                        ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                        : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                        }`}
                    >
                      {y.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Staff Mentor */}
            {staffOptions.length > 0 && (
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Faculty Mentor
                </label>
                <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pr-1">
                  <button
                    type="button"
                    onClick={() => setFilterStaff('')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center cursor-pointer ${!filterStaff
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                      }`}
                  >
                    All Mentors
                  </button>
                  {staffOptions.map(st => {
                    const isSelected = filterStaff === st.value;
                    return (
                      <button
                        key={st.value}
                        type="button"
                        onClick={() => setFilterStaff(st.value)}
                        className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all border text-center truncate cursor-pointer ${isSelected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                          }`}
                        title={st.label}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 6. Special Urgent Flags */}
            <div>
              <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Urgent Flags
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFilterOverdue(!filterOverdue)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${filterOverdue
                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                    : 'bg-rose-50/60 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/50'
                    }`}
                >
                  <Clock size={14} />
                  <span>Overdue ({'>'}0d)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilterEscalated(!filterEscalated)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${filterEscalated
                    ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                    : 'bg-purple-50/60 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/50'
                    }`}
                >
                  <ShieldAlert size={14} />
                  <span>Escalated</span>
                </button>
              </div>
            </div>
          </div>

          {/* Drawer Action Bar */}
          <div className="p-3.5 bg-slate-50 dark:bg-navy-900 border-t border-slate-100 dark:border-navy-800 flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onResetAll}
              className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300 font-bold text-xs hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer transition-colors text-center"
            >
              Reset All
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 text-white font-bold text-xs hover:from-brand-500 hover:to-indigo-500 shadow-md shadow-brand-500/20 cursor-pointer transition-all text-center"
            >
              Apply Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

// Compact KPI Card for Action Matrix
interface ActionKPICardProps {
  label: string;
  value: number;
  subtitle: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  tone: 'rose' | 'amber' | 'blue' | 'emerald';
}

const KPI_TONE_CLASSES: Record<ActionKPICardProps['tone'], {
  base: string; active: string; bar: string; title: string; num: string; sub: string;
}> = {
  rose: {
    base: 'bg-white dark:bg-[#12141A] border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]',
    active: 'bg-slate-50 dark:bg-[#171A23] border-rose-500/70 dark:border-rose-400/60 ring-1 ring-rose-500/20',
    bar: 'bg-rose-600 dark:bg-rose-500',
    title: 'text-slate-500 dark:text-slate-400',
    num: 'text-rose-600 dark:text-rose-400',
    sub: 'text-slate-500 dark:text-slate-400',
  },
  amber: {
    base: 'bg-white dark:bg-[#12141A] border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]',
    active: 'bg-slate-50 dark:bg-[#171A23] border-amber-500/70 dark:border-amber-400/60 ring-1 ring-amber-500/20',
    bar: 'bg-amber-600 dark:bg-amber-500',
    title: 'text-slate-500 dark:text-slate-400',
    num: 'text-amber-600 dark:text-amber-400',
    sub: 'text-slate-500 dark:text-slate-400',
  },
  blue: {
    base: 'bg-white dark:bg-[#12141A] border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]',
    active: 'bg-slate-50 dark:bg-[#171A23] border-blue-500/70 dark:border-blue-400/60 ring-1 ring-blue-500/20',
    bar: 'bg-blue-600 dark:bg-blue-500',
    title: 'text-slate-500 dark:text-slate-400',
    num: 'text-blue-600 dark:text-blue-400',
    sub: 'text-slate-500 dark:text-slate-400',
  },
  emerald: {
    base: 'bg-white dark:bg-[#12141A] border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]',
    active: 'bg-slate-50 dark:bg-[#171A23] border-emerald-500/70 dark:border-emerald-400/60 ring-1 ring-emerald-500/20',
    bar: 'bg-emerald-600 dark:bg-emerald-500',
    title: 'text-slate-500 dark:text-slate-400',
    num: 'text-emerald-600 dark:text-emerald-400',
    sub: 'text-slate-500 dark:text-slate-400',
  },
};

const ActionKPICard: React.FC<ActionKPICardProps> = ({ label, value, subtitle, icon, active, onClick, tone }) => {
  const cls = KPI_TONE_CLASSES[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center text-center p-3.5 sm:p-4 md:p-5 rounded-2xl border transition-all duration-200 cursor-pointer active:scale-[0.98] shadow-xs overflow-hidden ${active ? cls.active : cls.base
        }`}
    >
      {active && <div className={`absolute top-0 left-1/2 -translate-x-1/2 w-12 h-1 ${cls.bar} rounded-b-full`} />}
      <div className={`flex items-center justify-center gap-1.5 w-full text-[11px] sm:text-xs font-black uppercase tracking-wider ${cls.title}`}>
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className={`text-2xl sm:text-3xl font-black font-mono tabular-nums leading-tight my-1 sm:my-1.5 ${cls.num}`}>
        {value}
      </div>
      <div className={`w-full text-[11px] sm:text-xs font-bold truncate text-center ${cls.sub}`}>
        {subtitle}
      </div>
    </button>
  );
};

// Unified Student View & Pass Modal 
const StudentViewModal: React.FC<{
  item: FacultyActionItem;
  initialTab?: 'pass' | 'profile' | 'timeline';
  onClose: () => void;
  onOpenUpdate?: () => void;
}> = ({ item, initialTab = 'pass', onClose, onOpenUpdate }) => {
  const [activeViewTab, setActiveViewTab] = useState<'pass' | 'profile' | 'timeline'>(initialTab);
  const [events, setEvents] = useState<ActionTimelineEvent[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(true);

  useEffect(() => {
    getActionTimeline(item.id)
      .then(e => {
        const safeEvents = Array.isArray(e) ? e : (Array.isArray((e as any)?.events) ? (e as any).events : (Array.isArray((e as any)?.data) ? (e as any).data : []));
        setEvents(safeEvents);
        setTimelineLoading(false);
      })
      .catch(() => {
        setEvents([]);
        setTimelineLoading(false);
      });
  }, [item.id]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[999999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-xs overflow-y-auto animate-fade-in"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-4xl max-h-[92dvh] sm:max-h-[92vh] flex flex-col rounded-t-[28px] sm:rounded-3xl bg-white dark:bg-navy-900 border-t sm:border border-slate-200 dark:border-navy-700 shadow-2xl overflow-hidden text-slate-900 dark:text-white">

        {/* Mobile Pull Indicator */}
        <SwipeHandle
          onClose={onClose}
          className="sm:hidden py-1.5 my-1 shrink-0"
          pillClassName="bg-slate-300 dark:bg-navy-700"
        />

        {/* Header */}
        <div className="p-3.5 sm:p-5 border-b border-slate-100 dark:border-navy-800 flex items-center justify-between gap-3 bg-slate-50/50 dark:bg-navy-950/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="shrink-0 w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-tr from-brand-500 to-indigo-600 flex items-center justify-center font-black text-lg sm:text-xl text-white shadow-lg shadow-brand-500/25">
              {item.student_name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center flex-wrap gap-1.5 sm:gap-2">
                <h3 className="text-base sm:text-xl font-black text-slate-900 dark:text-white break-words tracking-tight">{item.student_name}</h3>
                <span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-black bg-brand-50 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-500/30">
                  {item.year_level?.replace(/\s*year\b/gi, '').trim() || item.year_level} Year
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 sm:mt-1">
                <span className="font-bold text-slate-700 dark:text-slate-300">{item.reg_no}</span>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="truncate">{item.department_code}</span>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="text-brand-600 dark:text-brand-400 font-bold break-all">@{item.leetcode_username}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onOpenUpdate && (
              <button
                onClick={() => { onClose(); onOpenUpdate(); }}
                className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-brand-50 hover:bg-brand-100 dark:bg-brand-500/20 dark:hover:bg-brand-500/30 border border-brand-200 dark:border-brand-500/40 text-brand-600 dark:text-brand-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <FileText size={12} />
                <span className="hidden xs:inline sm:inline">Edit Action</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 sm:p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-500 dark:text-slate-300 transition cursor-pointer"
              title="Close modal"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Navigation Tabs (Mobile-friendly horizontal scroll) */}
        <div className="flex items-center gap-2 px-3 sm:px-5 py-2.5 bg-slate-50/80 dark:bg-navy-950/40 border-b border-slate-100 dark:border-navy-800/80 shrink-0 overflow-x-auto no-scrollbar scroll-smooth">
          <button
            onClick={() => setActiveViewTab('pass')}
            className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0 ${activeViewTab === 'pass'
              ? 'bg-emerald-500 text-white shadow-md shadow-emerald-500/25'
              : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-navy-800/60 font-bold'
              }`}
          >
            <Award size={13} className="shrink-0" />
            <span className="whitespace-nowrap">Digital Performance Pass</span>
          </button>

          <button
            onClick={() => setActiveViewTab('profile')}
            className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0 ${activeViewTab === 'profile'
              ? 'bg-brand-500 text-white shadow-md shadow-brand-500/25'
              : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-navy-800/60 font-bold'
              }`}
          >
            <Activity size={13} className="shrink-0" />
            <span className="whitespace-nowrap">AI Coding Profile</span>
          </button>

          <button
            onClick={() => setActiveViewTab('timeline')}
            className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0 ${activeViewTab === 'timeline'
              ? 'bg-indigo-500 text-white shadow-md shadow-indigo-500/25'
              : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-navy-800/60 font-bold'
              }`}
          >
            <Clock size={13} className="shrink-0" />
            <span className="whitespace-nowrap">Intervention Timeline ({(Array.isArray(events) ? events.length : 0)})</span>
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-6 custom-scrollbar bg-white dark:bg-transparent">
          {activeViewTab === 'pass' && (
            <div className="space-y-4">
              <React.Suspense fallback={<div className="p-8 text-center text-slate-400 animate-pulse">Generating pass preview...</div>}>
                <IDCardGenerator
                  studentName={item.student_name}
                  regNo={item.reg_no}
                  deptName={item.department_name}
                  yearLevel={item.year_level}
                  totalSolved={item.total_solved}
                  contestRating={item.current_rating}
                  easySolved={item.easy_solved ?? 0}
                  mediumSolved={item.medium_solved ?? 0}
                  hardSolved={item.hard_solved ?? 0}
                  officialContests={item.contests_attended ?? 0}
                  streakCount={item.max_streak ?? 0}
                  leetcodeUsername={item.leetcode_username}
                />
              </React.Suspense>
            </div>
          )}

          {activeViewTab === 'profile' && (
            <div className="space-y-4">
              <StudentCodingProfileView studentId={item.student_id} />
            </div>
          )}

          {activeViewTab === 'timeline' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-100 dark:bg-navy-950/60 border border-slate-200 dark:border-navy-800">
                <div className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-1">Current Action Signal</div>
                <div className="text-sm font-black text-slate-900 dark:text-white">{item.signal_type}</div>
                <div className="text-xs text-brand-600 dark:text-brand-400 mt-1 italic font-semibold">{item.recommended_action}</div>
              </div>

              {timelineLoading ? (
                <div className="py-12 text-center text-slate-600 dark:text-slate-300 font-bold">
                  <RefreshCw size={20} className="animate-spin mx-auto mb-2 opacity-50" />
                  <span className="text-xs">Loading intervention timeline...</span>
                </div>
              ) : (!Array.isArray(events) || events.length === 0) ? (
                <div className="py-12 text-center text-slate-600 dark:text-slate-300 text-xs font-bold">No intervention audit logs recorded yet.</div>
              ) : (
                <div className="relative pl-4 space-y-4">
                  <div className="absolute left-7 top-3 bottom-3 w-px bg-slate-200 dark:bg-navy-800" />
                  {(Array.isArray(events) ? events : []).map((ev, i) => {
                    const colorCls = EVENT_COLOR[ev.event_type] || 'text-slate-700 dark:text-slate-200';
                    return (
                      <div key={ev.id} className="flex gap-4 items-start relative z-10">
                        <div className={`w-7 h-7 rounded-full border border-current flex items-center justify-center text-[11px] font-black bg-white dark:bg-navy-900 ${colorCls} shrink-0 shadow-sm`}>
                          {i + 1}
                        </div>
                        <div className="flex-1 p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950/70 border border-slate-200 dark:border-navy-800 space-y-1 shadow-sm">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className={`text-xs font-black ${colorCls}`}>{ev.event_type.replace(/_/g, ' ')}</span>
                            <span className="text-[10px] text-slate-700 dark:text-slate-300 font-mono font-bold">
                              {(ev.timestamp || ev.created_at)
                                ? new Date(ev.timestamp || ev.created_at || '').toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                                : '—'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-800 dark:text-slate-200 font-medium">by <b className="text-slate-900 dark:text-white font-black">{ev.user_name}</b></div>
                          {(ev.previous_value || ev.new_value) && (
                            <div className="text-xs pt-1 border-t border-slate-200 dark:border-navy-800/80">
                              {ev.previous_value && <span className="line-through text-slate-500 dark:text-slate-400 mr-1.5">{ev.previous_value}</span>}
                              {ev.new_value && <span className="text-emerald-600 dark:text-emerald-400 font-bold">{ev.new_value}</span>}
                            </div>
                          )}
                          {ev.reason && <div className="text-[11px] text-slate-700 dark:text-slate-300 italic pt-1 font-medium">{ev.reason}</div>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

// Update Modal 
const UpdateModal: React.FC<{
  item: FacultyActionItem;
  onClose: () => void;
  onSaved: () => void;
}> = ({ item, onClose, onSaved }) => {
  const { user } = useAuth();
  const actorName = user?.full_name?.trim() || user?.name?.trim() || user?.username?.trim() || 'Faculty Mentor';
  const toInputDate = (val: string | null | undefined) => (val ? String(val).slice(0, 10) : '');

  const [form, setForm] = useState<UpdateActionPayload>({
    status: item.status,
    assigned_faculty_name: item.assigned_faculty_name || '',
    action_taken: item.action_taken || '',
    faculty_notes: item.faculty_notes || '',
    evidence_remarks: item.evidence_remarks || '',
    follow_up_date: toInputDate(item.follow_up_date),
    next_review_date: toInputDate(item.next_review_date),
    user_name: actorName,
    updated_by_name: actorName,
    reason: '',
  });
  const [saving, setSaving] = useState(false);
  const [showEscalate, setShowEscalate] = useState(false);
  const [escalateTo, setEscalateTo] = useState('HOD');
  const [escalateReason, setEscalateReason] = useState('');
  const [escalating, setEscalating] = useState(false);
  const [msg, setMsg] = useState('');

  const handleSave = async () => {
    setSaving(true);
    setMsg('');
    try {
      await updateFacultyAction(item.id, form);
      setMsg('Saved');
      setTimeout(() => { onSaved(); onClose(); }, 700);
    } catch { setMsg('Save failed'); }
    finally { setSaving(false); }
  };

  const handleEscalate = async () => {
    setEscalating(true);
    setMsg('');
    try {
      await escalateAction(item.id, escalateTo, escalateReason || 'Unresolved critical performance risk', form.user_name || form.updated_by_name);
      setMsg(`Escalated to ${escalateTo}`);
      setTimeout(() => { onSaved(); onClose(); }, 700);
    } catch { setMsg('Escalation failed'); }
    finally { setEscalating(false); }
  };

  const inputCls = "w-full rounded-2xl bg-slate-50 dark:bg-navy-950/80 border border-slate-200 dark:border-navy-700/80 px-4 py-2.5 text-sm font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition shadow-xs placeholder:text-slate-400 placeholder:font-normal";
  const labelCls = "block text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-navy-300 mb-1.5 flex items-center gap-1.5";

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[999999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in overflow-y-auto"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-2xl max-h-[94dvh] sm:max-h-[88vh] flex flex-col rounded-t-[2rem] sm:rounded-3xl bg-white dark:bg-navy-900 border-t sm:border border-slate-200 dark:border-navy-700/80 shadow-2xl shadow-indigo-950/30 overflow-hidden sm:my-auto min-h-0">

        {/* Mobile bottom-sheet drag handle */}
        <div className="pt-2.5 pb-1 bg-slate-950 sm:hidden flex justify-center shrink-0">
          <div className="w-12 h-1 rounded-full bg-white/25" />
        </div>

        {/* Unified Scroll Container (Header + Signal Banner + Form Body) */}
        <div className="overflow-y-auto flex-1 min-h-0 custom-scrollbar overscroll-contain touch-pan-y">

          {/* Executive Header */}
          <div className="relative overflow-hidden p-5 sm:p-6 bg-[#111622] text-white border-b border-white/[0.08]">

            <div className="relative z-10 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-500 via-indigo-600 to-purple-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-brand-500/30 border border-white/20 shrink-0">
                  {item.student_name.charAt(0)}
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <PriorityBadge priority={item.priority} score={item.priority_score} reason={item.priority_score_reason} />
                    {item.is_escalated && (
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-black tracking-wide animate-pulse">
                        ESCALATED
                      </span>
                    )}
                  </div>

                  <h3 className="text-lg sm:text-2xl font-black text-white tracking-tight leading-snug break-words" title={item.student_name}>
                    {item.student_name}
                  </h3>

                  <p className="text-[11px] sm:text-xs text-slate-300 font-mono flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold">{item.reg_no}</span>
                    <span className="text-slate-500">•</span>
                    <span>{item.department_code}</span>
                    <span className="text-slate-500">•</span>
                    <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-white font-sans text-[10px] font-black">{item.year_level} Year</span>
                    <span className="text-slate-500">•</span>
                    <span className="text-brand-300 font-bold break-all max-w-full" title={`@${item.leetcode_username}`}>@{item.leetcode_username}</span>
                  </p>

                  {/* Quick Metrics Bar */}
                  <div className="flex items-center gap-2 pt-1.5 text-[10px] sm:text-[11px] text-slate-300 font-bold flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-0.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <CheckCircle2 size={12} className="text-emerald-400" />
                      {item.total_solved} Solved
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-0.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <Award size={12} className="text-amber-400" />
                      {item.current_rating} Rating
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-0.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <Activity size={12} className="text-cyan-400" />
                      {item.contests_attended} Contests
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-0.5 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-400">
                      <Clock size={12} />
                      {item.last_active_days_ago}d ago
                    </span>
                  </div>
                </div>
              </div>

              <button
                onClick={onClose}
                className="p-2 rounded-2xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer shrink-0 border border-white/10 ml-auto"
                title="Close modal"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Signal & Recommendation Banner */}
          <div className="px-6 py-3.5 bg-gradient-to-r from-brand-500/10 to-transparent dark:from-brand-950/50 dark:to-transparent border-b border-brand-500/20 flex items-start gap-3">
            <div className="p-2 rounded-xl bg-brand-500/20 text-brand-600 dark:text-brand-400 mt-0.5 shrink-0">
              <Target size={16} />
            </div>
            <div className="space-y-0.5 flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Triggered Intelligence Signal
                </span>
                <span className="px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-black font-mono">
                  {item.signal_type}
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 font-semibold italic leading-relaxed">
                "{item.recommended_action}"
              </p>
            </div>
          </div>

          {/* Form Body Content */}
          <div className="p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>
                  <Activity size={13} className="text-indigo-500" />
                  Intervention Status
                </label>
                <GlobalFilter
                  value={form.status}
                  onChange={val => setForm(f => ({ ...f, status: val }))}
                  dropdownWidth="w-full"
                  options={['Pending', 'In Progress', 'Monitoring', 'Completed', 'Resolved'].map(s => ({ value: s, label: s }))}
                  icon={<Activity className="w-4 h-4 text-indigo-500" />}
                />
              </div>
              <div>
                <label className={labelCls}>
                  <User size={13} className="text-indigo-500" />
                  Assigned Faculty / Mentor
                </label>
                <input
                  value={form.assigned_faculty_name}
                  onChange={e => setForm(f => ({ ...f, assigned_faculty_name: e.target.value }))}
                  className={inputCls}
                  placeholder="Dr. / Prof. Name"
                />
              </div>
            </div>

            {/* Quick Mentoring Action (1-Click Fill) */}
            <div>
              <label className={labelCls}>
                <Target size={13} className="text-brand-500" />
                Quick Mentoring Action (1-Click Fill)
              </label>
              <div className="flex flex-wrap gap-2 mt-1">
                {[
                  { label: 'Contacted & Reminded', action: 'Spoke directly with student. Encouraged to resume LeetCode practice and attend Sunday contest.', status: 'In Progress' },
                  { label: 'Assigned 2 Easy Problems', action: 'Assigned 2 beginner problems on Arrays/Strings to build confidence.', status: 'In Progress' },
                  { label: '1-on-1 Mentoring Conducted', action: 'Conducted 1-on-1 session to resolve coding doubts and debug setup issues.', status: 'In Progress' },
                  { label: 'Doubts Cleared & On-Track', action: 'Student confirmed setup is working and completed initial assigned tasks.', status: 'Resolved' },
                ].map((tmpl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setForm(f => ({
                      ...f,
                      action_taken: tmpl.action,
                      status: tmpl.status
                    }))}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-navy-700 text-[11px] font-bold transition active:scale-95 cursor-pointer"
                  >
                    {tmpl.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={labelCls}>
                <FileText size={13} className="text-emerald-500" />
                Action Taken (Intervention Details)
              </label>
              <textarea
                value={form.action_taken}
                onChange={e => setForm(f => ({ ...f, action_taken: e.target.value }))}
                className={`${inputCls} h-20 resize-y leading-relaxed`}
                placeholder="Describe the mentoring session or task assigned to the student..."
              />
            </div>

            <div>
              <label className={labelCls}>
                <ShieldAlert size={13} className="text-amber-500" />
                Faculty Notes (Confidential)
              </label>
              <textarea
                value={form.faculty_notes}
                onChange={e => setForm(f => ({ ...f, faculty_notes: e.target.value }))}
                className={`${inputCls} h-20 resize-y leading-relaxed`}
                placeholder="Private faculty reference notes, observations, or student feedback..."
              />
            </div>

            <div>
              <label className={labelCls}>
                <Award size={13} className="text-purple-500" />
                Evidence / Audit Remarks
              </label>
              <input
                value={form.evidence_remarks}
                onChange={e => setForm(f => ({ ...f, evidence_remarks: e.target.value }))}
                className={inputCls}
                placeholder="e.g. Missed WC#516, no LeetCode submission since Aug 10"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>Updated By</label>
                <input
                  value={form.user_name ?? form.updated_by_name ?? ''}
                  onChange={e => setForm(f => ({ ...f, user_name: e.target.value, updated_by_name: e.target.value }))}
                  className={inputCls}
                  placeholder="Your name"
                />
              </div>
              <div>
                <label className={labelCls}>Follow-up Date</label>
                <input
                  type="date"
                  value={form.follow_up_date || ''}
                  onChange={e => setForm(f => ({ ...f, follow_up_date: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Next Review Date</label>
                <input
                  type="date"
                  value={form.next_review_date || ''}
                  onChange={e => setForm(f => ({ ...f, next_review_date: e.target.value }))}
                  className={inputCls}
                />
              </div>
            </div>

            {/* Escalation Control Section */}
            <div className="rounded-2xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/50 dark:bg-rose-950/20 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ArrowUpRight className="w-4 h-4 text-rose-500" />
                  <span className="text-xs font-black uppercase text-rose-700 dark:text-rose-300">
                    Escalation Management
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEscalate(!showEscalate)}
                  className="px-3 py-1 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold transition cursor-pointer"
                >
                  {showEscalate ? 'Hide Escalation' : 'Escalate to HOD'}
                </button>
              </div>

              {showEscalate && (
                <div className="pt-2 flex flex-col gap-3 border-t border-rose-200/60 dark:border-rose-900/40">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Escalate Target</label>
                      <input
                        value={escalateTo}
                        onChange={e => setEscalateTo(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Reason for Escalation</label>
                      <input
                        value={escalateReason}
                        onChange={e => setEscalateReason(e.target.value)}
                        className={inputCls}
                        placeholder="No progress after multiple reminders..."
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleEscalate}
                    disabled={escalating}
                    className="self-end px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white text-xs font-black shadow-md shadow-rose-600/30 transition cursor-pointer disabled:opacity-50"
                  >
                    {escalating ? 'Escalating...' : 'Confirm Escalation to HOD'}
                  </button>
                </div>
              )}
            </div>

            {msg && (
              <div className={`p-3 rounded-2xl text-xs font-black flex items-center gap-2 ${msg.includes('failed') ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'}`}>
                <CheckCircle2 size={14} />
                {msg}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="grid grid-cols-2 sm:flex sm:justify-end items-center gap-2.5 p-3.5 sm:px-6 sm:py-4 pb-[max(1rem,env(safe-area-inset-bottom,1rem))] sm:pb-4 border-t border-slate-200 dark:border-navy-800 bg-white dark:bg-navy-950 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.35)] shrink-0 z-20">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2.5 min-h-[44px] rounded-xl sm:rounded-2xl bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-100 text-xs font-black transition cursor-pointer touch-manipulation active:scale-95 flex items-center justify-center shadow-2xs"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={async () => {
              setSaving(true);
              try {
                await updateFacultyAction(item.id, {
                  ...form,
                  status: 'Resolved',
                  action_taken: form.action_taken || 'Student intervention completed and resolved.'
                });
                setMsg('Marked as Resolved!');
                setTimeout(() => { onSaved(); onClose(); }, 700);
              } catch { setMsg('Save failed'); }
              finally { setSaving(false); }
            }}
            disabled={saving}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 min-h-[44px] rounded-xl sm:rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md shadow-emerald-600/30 active:scale-95 transition-all cursor-pointer disabled:opacity-50 touch-manipulation"
          >
            <CheckCircle2 size={14} />
            <span>Mark Resolved</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="col-span-2 sm:col-span-1 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] rounded-xl sm:rounded-2xl bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 hover:from-brand-500 hover:to-purple-500 text-white text-xs font-black shadow-lg shadow-brand-600/30 active:scale-95 transition-all cursor-pointer disabled:opacity-50 touch-manipulation"
          >
            <Send size={14} />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

// Main Page 
export const FacultyActionCenter: React.FC = () => {
  const [kpis, setKpis] = useState<FacultyActionKPIs | null>(null);
  const [items, setItems] = useState<FacultyActionItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');

  const { departments, allDepartments, isGlobalAccess } = useDepartments();
  const { user } = useAuth();
  const isAdmin = ['admin', 'super_admin', 'super admin', 'principal'].includes(user?.role?.toLowerCase() || '');
  const isHOD = ['hod', 'department hod', 'department_hod'].includes(user?.role?.toLowerCase() || '');
  const canFilterDepts = isGlobalAccess || isAdmin || isHOD;

  // Bulk Selection & Outreach
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<number>>(new Set());
  const [whatsAppStudent, setWhatsAppStudent] = useState<FacultyActionItem | null>(null);
  const [showBulkWhatsAppModal, setShowBulkWhatsAppModal] = useState(false);
  const [filterStaff, setFilterStaff] = useState('');

  // Filters
  const [isMobile, setIsMobile] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [filterPriority, setFilterPriority] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [filterOverdue, setFilterOverdue] = useState(false);
  const [filterEscalated, setFilterEscalated] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768 ? 10 : 50);

  const deptOptions = React.useMemo(() => {
    const rawList = (departments && departments.length > 0) ? departments : (allDepartments || []);
    return rawList
      .filter(d => Boolean(d.id && !d.name.toLowerCase().includes('test') && !d.code.toLowerCase().includes('test')))
      .map(d => {
        const code = (d.code || '').toUpperCase().trim();
        const name = (d.name || '').trim();
        const isCS = code === 'CSE(CS)' || code === 'CSE-CS' || name.toLowerCase().includes('cyber');
        const isIoT = code === 'CSE(IOT)' || code === 'CSE-IOT' || name.toLowerCase().includes('iot');
        const isIT = code === 'IT' || name.toLowerCase().includes('information technology');

        let displayLabel = name;
        let shortLabel = code;
        let badgeColor = 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300';

        if (isCS) {
          shortLabel = 'Cyber Security';
          displayLabel = 'Cyber Security — CSE(CS)';
          badgeColor = 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300 border border-rose-300/40';
        } else if (isIoT) {
          shortLabel = 'IoT';
          displayLabel = 'IoT — CSE(IOT)';
          badgeColor = 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300 border border-cyan-300/40';
        } else if (isIT) {
          shortLabel = 'IT';
          displayLabel = 'Information Technology — IT';
          badgeColor = 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300 border border-amber-300/40';
        }

        return {
          label: displayLabel,
          value: String(d.id),
          shortLabel,
          icon: <Building2 size={14} />,
          badge: d.code,
          badgeColor
        };
      });
  }, [departments, allDepartments]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const formatYearLevel = (yr: string | undefined | null) => {
    if (!yr) return '';
    const clean = yr.replace(/year/gi, '').trim();
    return clean ? `${clean} Year` : '';
  };

  const formatSignalLabel = (sig: string | undefined | null) => {
    if (!sig) return '—';
    return sig
      .split('_')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  };

  const staffOptions = React.useMemo(() => {
    const set = new Set<string>(kpis?.staff_options || []);
    items.forEach(it => {
      if (it.assigned_faculty_name && it.assigned_faculty_name.trim()) {
        set.add(it.assigned_faculty_name.trim());
      }
    });
    return Array.from(set).sort().map(name => ({
      label: name,
      value: name,
      icon: <User size={14} />
    }));
  }, [kpis?.staff_options, items]);

  const visibleItems = items;

  const toggleSelectStudent = (id: number) => {
    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedStudentIds.size === visibleItems.length && visibleItems.length > 0) {
      setSelectedStudentIds(new Set());
    } else {
      setSelectedStudentIds(new Set(visibleItems.map(it => it.id)));
    }
  };

  const handleClearSelection = () => {
    setSelectedStudentIds(new Set());
  };

  const selectedStudentsList = React.useMemo(() => {
    return items.filter(it => selectedStudentIds.has(it.id));
  }, [items, selectedStudentIds]);

  const handleWhatsApp = (item: FacultyActionItem) => {
    setWhatsAppStudent(item);
  };

  const handleStudentPhoneUpdated = useCallback((studentId: number, phoneNumber: string) => {
    setItems(prev => prev.map(it =>
      (it.student_id === studentId || (!it.student_id && it.id === studentId))
        ? { ...it, phone_number: phoneNumber }
        : it
    ));
    setWhatsAppStudent(prev =>
      prev && (prev.student_id === studentId || (!prev.student_id && prev.id === studentId))
        ? { ...prev, phone_number: phoneNumber }
        : prev
    );
  }, []);

  useEffect(() => {
    const onStudentUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.id && detail.phone_number !== undefined) {
        handleStudentPhoneUpdated(Number(detail.id), String(detail.phone_number || ''));
      }
    };
    window.addEventListener('student_updated', onStudentUpdated);
    return () => window.removeEventListener('student_updated', onStudentUpdated);
  }, [handleStudentPhoneUpdated]);

  // Sort
  const [sortBy, setSortBy] = useState('priority_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Active KPI filter key
  const [kpiFilter, setKpiFilter] = useState('');

  // Modals
  const [updateItem, setUpdateItem] = useState<FacultyActionItem | null>(null);
  const [viewItem, setViewItem] = useState<FacultyActionItem | null>(null);

  const { pushContext, popContext, registerEscHandler } = useKeyboardContext();

  useEffect(() => {
    if (updateItem || viewItem) {
      pushContext('MODAL');
      const unregister = registerEscHandler(() => {
        if (updateItem) setUpdateItem(null);
        if (viewItem) setViewItem(null);
      });
      return () => {
        unregister();
        popContext('MODAL');
      };
    }
  }, [updateItem, viewItem, pushContext, popContext, registerEscHandler]);

  // Row expand
  const [expandedRow, setExpandedRow] = useState<number | null>(null);

  const activeFilterCount = React.useMemo(() => {
    let count = 0;
    if (filterPriority) count++;
    if (filterStatus) count++;
    if (filterDept) count++;
    if (filterYear) count++;
    if (filterStaff) count++;
    if (filterOverdue) count++;
    if (filterEscalated) count++;
    return count;
  }, [filterPriority, filterStatus, filterDept, filterYear, filterStaff, filterOverdue, filterEscalated]);

  const resetAllFilters = useCallback(() => {
    setFilterPriority('');
    setFilterStatus('');
    setFilterDept('');
    setFilterYear('');
    setFilterStaff('');
    setSearch('');
    setFilterOverdue(false);
    setFilterEscalated(false);
    setKpiFilter('');
    setPage(1);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, any> = { page, page_size: pageSize, sort_by: sortBy, sort_dir: sortDir };
      if (filterPriority) params.priority = filterPriority;
      if (filterStatus) params.status = filterStatus;
      if (filterDept && !isNaN(Number(filterDept))) params.dept_id = Number(filterDept);
      if (filterYear) params.year_level = filterYear;
      if (filterStaff) params.assigned_faculty = filterStaff;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (filterOverdue) params.is_overdue = true;
      if (filterEscalated) params.is_escalated = true;
      if (kpiFilter && ['Critical', 'High', 'Medium'].includes(kpiFilter)) params.open_only = true;

      const kpiParams: any = {};
      if (filterDept && !isNaN(Number(filterDept))) kpiParams.dept_id = Number(filterDept);
      if (filterYear) kpiParams.year_level = filterYear;
      if (filterStaff) kpiParams.assigned_faculty = filterStaff;
      if (debouncedSearch.trim()) kpiParams.search = debouncedSearch.trim();

      const [kpiRes, listRes] = await Promise.all([
        getFacultyActionKPIs(kpiParams),
        getFacultyActionsList(params)
      ]);
      setKpis(kpiRes);
      setItems(listRes.items || []);
      setTotalCount(listRes.total_count ?? listRes.total);
      setFilteredCount(listRes.filtered_count ?? listRes.total);
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
        return; // Request was aborted/cancelled cleanly; do not wipe data or show error
      }
      console.error('Faculty Action Center load failed:', err);
      if (debouncedSearch.trim()) {
        setItems([]);
        setFilteredCount(0);
      }
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, sortBy, sortDir, filterPriority, filterStatus, filterDept, filterYear, filterStaff, debouncedSearch, filterOverdue, filterEscalated, kpiFilter]);

  useEffect(() => { loadData(); }, [loadData]);

  // Clear row selections when active query/page changes to prevent stale cross-page selection counts
  useEffect(() => {
    setSelectedStudentIds(new Set());
  }, [page, pageSize, filterPriority, filterStatus, filterDept, filterYear, filterStaff, debouncedSearch, filterOverdue, filterEscalated]);

  // Pull-to-refresh listener: reload actions list and real-time KPIs
  useEffect(() => {
    const handlePull = () => { loadData(); };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, [loadData]);

  const applyKPIFilter = (key: string, type: 'priority' | 'status' | 'overdue' | 'escalated') => {
    const next = kpiFilter === key ? '' : key;
    setKpiFilter(next);

    // Reset all mutually exclusive KPI toggles first
    setFilterPriority('');
    setFilterStatus('');
    setFilterOverdue(false);
    setFilterEscalated(false);

    if (next) {
      if (type === 'priority') setFilterPriority(next);
      else if (type === 'status') setFilterStatus(next);
      else if (type === 'overdue') setFilterOverdue(true);
      else if (type === 'escalated') setFilterEscalated(true);
    }
    setPage(1);
  };

  const handleSync = async () => {
    setSyncing(true); setSyncMsg('');
    try {
      const res = await triggerSignalDetection();
      setSyncMsg(`${res.new_signals_created} new, ${res.existing_signals_updated} updated`);
      await loadData();
      setTimeout(() => setSyncMsg(''), 5000);
    } catch {
      setSyncMsg('Sync failed');
      setTimeout(() => setSyncMsg(''), 4000);
    }
    finally { setSyncing(false); }
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortBy(col); setSortDir('desc'); }
    setPage(1);
  };

  const SortIcon = ({ col }: { col: string }) =>
    sortBy === col
      ? sortDir === 'desc' ? <ChevronDown size={11} className="opacity-60" /> : <ChevronUp size={11} className="opacity-60" />
      : null;

  const totalPages = Math.ceil(filteredCount / pageSize);
  const hasFilters = !!(filterPriority || filterStatus || filterDept || filterYear || filterStaff || filterOverdue || filterEscalated || search);

  const thCls = "py-3 px-3 first:pl-5 select-none";
  const tdCls = "py-3.5 px-3.5 text-sm first:pl-5";

  return (
    <div className="w-full max-w-full min-w-0 overflow-x-hidden space-y-3 sm:space-y-5 pb-36 sm:pb-16 animate-fade-in font-sans">
      {/* Executive Header Banner */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-4 sm:p-7 md:p-8 shadow-sm border border-white/[0.08] bg-[#12141A] text-white flex flex-col justify-center">

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-6">
          <div className="space-y-1.5 sm:space-y-2.5 w-full sm:max-w-2xl flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-brand-500/20 border border-brand-400/30 text-brand-300 text-[10px] sm:text-xs font-black uppercase tracking-wide shrink-0">
                <span>Faculty Intervention Hub</span>
              </div>

              {/* Mobile Compact Sync Control on top row so H1 spans full width */}
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                title="Resync live student signals and refresh queue"
                className="sm:hidden group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 active:bg-white/20 border border-white/15 hover:border-white/30 backdrop-blur-md text-white text-xs font-bold transition-all duration-200 cursor-pointer disabled:opacity-50 shadow-sm active:scale-95 touch-manipulation shrink-0"
              >
                <RefreshCw size={13} className={`text-amber-300 transition-transform duration-500 ${syncing ? 'animate-spin' : 'group-hover:rotate-180'}`} />
                <span className="font-semibold tracking-wide">
                  {syncing ? 'Syncing...' : 'Sync'}
                </span>
              </button>
            </div>

            <h1 className="text-[clamp(1.32rem,6vw,1.65rem)] sm:text-3xl md:text-4xl font-black tracking-tight leading-tight text-white drop-shadow-sm whitespace-nowrap">
              <span className="text-white">Faculty </span>
              <span className="text-slate-300 font-bold">Action Center</span>
            </h1>

            <p className="text-xs sm:text-sm text-slate-200/90 font-medium leading-relaxed">
              {kpis?.subtitle || 'Real-time student intervention & mentoring management · Detect, Prioritize, Assign, Resolve'}
            </p>

            {syncMsg && (
              <div className="pt-0.5">
                <span className={`inline-flex items-center gap-1.5 text-[10.5px] sm:text-[11px] font-bold px-2.5 py-0.5 sm:py-1 rounded-xl bg-white/10 backdrop-blur-md border ${syncMsg.includes('failed') ? 'border-rose-400/40 text-rose-300' : 'border-emerald-400/40 text-emerald-300'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${syncMsg.includes('failed') ? 'bg-rose-400' : 'bg-emerald-400'} animate-pulse`} />
                  <span>{syncMsg}</span>
                </span>
              </div>
            )}
          </div>

          {/* Desktop/Tablet Frosted Glass Sync Control */}
          <div className="hidden sm:block shrink-0">
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              title="Resync live student signals and refresh queue"
              className="group inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 active:bg-white/20 border border-white/15 hover:border-white/30 backdrop-blur-md text-white text-sm font-bold transition-all duration-200 cursor-pointer disabled:opacity-50 shadow-sm active:scale-95 touch-manipulation"
            >
              <RefreshCw size={14} className={`text-amber-300 transition-transform duration-500 ${syncing ? 'animate-spin' : 'group-hover:rotate-180'}`} />
              <span className="font-semibold tracking-wide">
                {syncing ? 'Syncing...' : 'Sync'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Action Matrix — 4 Compact Stat Boxes */}
      {kpis && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4 min-w-0 max-w-full">
          <ActionKPICard
            label="Critical"
            value={kpis.critical_count}
            subtitle="Immediate action"
            tone="rose"
            icon={<ShieldAlert size={13} strokeWidth={2.5} className="shrink-0" />}
            active={kpiFilter === 'Critical'}
            onClick={() => applyKPIFilter('Critical', 'priority')}
          />
          <ActionKPICard
            label="High Priority"
            value={kpis.high_count}
            subtitle="Urgent review"
            tone="amber"
            icon={<AlertTriangle size={13} strokeWidth={2.5} className="shrink-0" />}
            active={kpiFilter === 'High'}
            onClick={() => applyKPIFilter('High', 'priority')}
          />
          <ActionKPICard
            label="Active Mentoring"
            value={kpis.in_progress_count + kpis.monitoring_count}
            subtitle={`${kpis.in_progress_count} Active · ${kpis.monitoring_count} Watch`}
            tone="blue"
            icon={<Clock size={13} strokeWidth={2.5} className="shrink-0" />}
            active={kpiFilter === 'In Progress,Monitoring'}
            onClick={() => applyKPIFilter('In Progress,Monitoring', 'status')}
          />
          <ActionKPICard
            label="Target Achieved"
            value={kpis.resolved_count}
            subtitle="Mentees on-track ✓"
            tone="emerald"
            icon={<CheckCircle2 size={13} strokeWidth={2.5} className="shrink-0" />}
            active={kpiFilter === 'Resolved'}
            onClick={() => applyKPIFilter('Resolved', 'status')}
          />
        </div>
      )}

      {/* Search & Responsive Filter Bar */}
      <div className="bg-white dark:bg-[#12141A] rounded-2xl p-2.5 sm:p-3.5 shadow-sm border border-slate-200/90 dark:border-white/[0.08] space-y-2.5 mb-3 sm:mb-4 transition-all">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5 sm:gap-3">
          {/* Search + Mobile Filter Button Container */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <ModernSearchInput
              value={search}
              onChange={val => { setSearch(val); setPage(1); }}
              onSelectStudent={student => { setSearch(student.reg_no || student.name); setPage(1); }}
              onClear={() => { setSearch(''); setPage(1); }}
              placeholder="Search reg no, name..."
              className="flex-1 min-w-0"
            />

            {/* Mobile Filter Drawer Trigger Button */}
            <button
              type="button"
              onClick={() => setShowMobileFilters(true)}
              className="md:hidden flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-brand-50 hover:bg-brand-100 dark:bg-brand-950/60 dark:hover:bg-brand-900/60 text-brand-600 dark:text-brand-300 border border-brand-200 dark:border-brand-800/80 font-bold text-xs shrink-0 active:scale-95 transition-all shadow-xs cursor-pointer min-h-[42px] touch-manipulation"
              title="Open Filter Drawer"
            >
              <SlidersHorizontal className="w-4 h-4 text-brand-500" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="w-4 h-4 rounded-full bg-brand-600 text-white text-[9px] font-black flex items-center justify-center font-mono">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          {/* Desktop Inline Filters - Hidden on Mobile, Clean on Desktop */}
          <div className="hidden md:flex md:flex-wrap items-center gap-2 shrink-0">
            <CustomSelect
              value={filterPriority}
              onChange={v => {
                setFilterPriority(v);
                setFilterStatus('');
                setFilterOverdue(false);
                setFilterEscalated(false);
                setKpiFilter(v);
                setPage(1);
              }}
              placeholder="All Priorities"
              icon={<ShieldAlert size={15} />}
              options={[
                { label: 'Critical', value: 'Critical', icon: <ShieldAlert size={14} />, badge: 'P1', badgeColor: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300' },
                { label: 'High', value: 'High', icon: <AlertTriangle size={14} />, badge: 'P2', badgeColor: 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300' },
                { label: 'Medium', value: 'Medium', icon: <Clock size={14} />, badge: 'P3', badgeColor: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' },
                { label: 'Low', value: 'Low', icon: <Activity size={14} />, badge: 'P4', badgeColor: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' }
              ]}
            />

            <CustomSelect
              value={filterStatus}
              onChange={v => {
                setFilterStatus(v);
                setFilterPriority('');
                setFilterOverdue(false);
                setFilterEscalated(false);
                setKpiFilter(v);
                setPage(1);
              }}
              placeholder="All Statuses"
              icon={<Activity size={15} />}
              options={[
                { label: 'Pending', value: 'Pending', icon: <Clock size={14} />, badge: 'PEN', badgeColor: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
                { label: 'In Progress', value: 'In Progress', icon: <RotateCcw size={14} />, badge: 'INP', badgeColor: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' },
                { label: 'Monitoring', value: 'Monitoring', icon: <Activity size={14} />, badge: 'MON', badgeColor: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' },
                { label: 'Completed', value: 'Completed', icon: <CheckCircle2 size={14} />, badge: 'COM', badgeColor: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300' },
                { label: 'Resolved', value: 'Resolved', icon: <CheckCircle2 size={14} />, badge: 'RES', badgeColor: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' }
              ]}
            />

            {canFilterDepts && (
              <CustomSelect
                value={filterDept}
                onChange={v => { setFilterDept(v); setPage(1); }}
                placeholder="All Departments"
                icon={<Building2 size={15} />}
                options={deptOptions}
              />
            )}

            <CustomSelect
              value={filterYear}
              onChange={v => { setFilterYear(v); setPage(1); }}
              placeholder="All Years"
              icon={<GraduationCap size={15} />}
              alignRight={true}
              options={[
                { label: 'I Year', value: 'I Year', icon: <User size={14} />, badge: 'Y1', badgeColor: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' },
                { label: 'II Year', value: 'II Year', icon: <User size={14} />, badge: 'Y2', badgeColor: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' },
                { label: 'III Year', value: 'III Year', icon: <User size={14} />, badge: 'Y3', badgeColor: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300' },
                { label: 'IV Year', value: 'IV Year', icon: <User size={14} />, badge: 'Y4', badgeColor: 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300' }
              ]}
            />

            {staffOptions.length > 0 && (
              <CustomSelect
                value={filterStaff}
                onChange={v => { setFilterStaff(v); setPage(1); }}
                placeholder="All Staff Mentors"
                icon={<User size={15} />}
                alignRight={true}
                options={staffOptions}
              />
            )}
          </div>
        </div>

        {/* Quick Breakdown Pills — calm segmented filter tabs */}
        {kpis && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5 pb-0.5">
            <button
              type="button"
              onClick={() => { setFilterPriority(''); setFilterStatus(''); setFilterOverdue(false); setFilterEscalated(false); setKpiFilter(''); setPage(1); }}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${!filterPriority && !filterStatus && !filterOverdue && !filterEscalated
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                  : 'bg-slate-50/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]'
                }`}
            >
              <span>All</span>
              <span className="font-mono tabular-nums opacity-70">{kpis.total_actions ?? totalCount}</span>
            </button>
            {kpis.medium_count > 0 && (
              <button
                type="button"
                onClick={() => applyKPIFilter('Medium', 'priority')}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${filterPriority === 'Medium'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                    : 'bg-slate-50/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                <span>Medium</span>
                <span className="font-mono tabular-nums opacity-70">{kpis.medium_count}</span>
              </button>
            )}
            {kpis.pending_count > 0 && (
              <button
                type="button"
                onClick={() => applyKPIFilter('Pending', 'status')}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${filterStatus === 'Pending'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                    : 'bg-slate-50/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                <span>Pending</span>
                <span className="font-mono tabular-nums opacity-70">{kpis.pending_count}</span>
              </button>
            )}
            {kpis.overdue_count > 0 && (
              <button
                type="button"
                onClick={() => applyKPIFilter('Overdue', 'overdue')}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${filterOverdue
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                    : 'bg-slate-50/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                <span>Overdue</span>
                <span className="font-mono tabular-nums opacity-70">{kpis.overdue_count}</span>
              </button>
            )}
            {kpis.escalated_count > 0 && (
              <button
                type="button"
                onClick={() => applyKPIFilter('Escalated', 'escalated')}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${filterEscalated
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                    : 'bg-slate-50/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-purple-500 shrink-0" />
                <span>Escalated</span>
                <span className="font-mono tabular-nums opacity-70">{kpis.escalated_count}</span>
              </button>
            )}
          </div>
        )}

        {/* Results Counter & Active Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100 dark:border-navy-800/80 px-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <div className="min-w-0 flex-1 break-words flex flex-wrap items-center gap-1.5">
            <span>
              {filteredCount === totalCount ? (
                <>Showing <span className="text-slate-900 dark:text-white font-bold">{totalCount}</span> action items</>
              ) : (
                <>Showing <span className="text-slate-900 dark:text-white font-bold">{filteredCount}</span> of <span className="text-slate-900 dark:text-white font-bold">{totalCount}</span> action items</>
              )}
            </span>

            {/* Active Priority Tag */}
            {filterPriority && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
                Priority: {filterPriority}
                <button type="button" onClick={() => { setFilterPriority(''); setKpiFilter(''); setPage(1); }} className="hover:text-rose-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Status Tag */}
            {filterStatus && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300">
                Status: {filterStatus === 'In Progress,Monitoring' ? 'Active Mentoring' : filterStatus}
                <button type="button" onClick={() => { setFilterStatus(''); setKpiFilter(''); setPage(1); }} className="hover:text-blue-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Dept Tag */}
            {filterDept && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300">
                Dept: {deptOptions.find(d => d.value === filterDept)?.shortLabel || filterDept}
                <button type="button" onClick={() => { setFilterDept(''); setPage(1); }} className="hover:text-brand-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Year Tag */}
            {filterYear && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300">
                Year: {filterYear}
                <button type="button" onClick={() => { setFilterYear(''); setPage(1); }} className="hover:text-purple-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Staff Tag */}
            {filterStaff && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300">
                Mentor: {filterStaff}
                <button type="button" onClick={() => { setFilterStaff(''); setPage(1); }} className="hover:text-indigo-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Overdue Tag */}
            {filterOverdue && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
                Overdue
                <button type="button" onClick={() => { setFilterOverdue(false); setPage(1); }} className="hover:text-red-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Escalated Tag */}
            {filterEscalated && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300">
                Escalated
                <button type="button" onClick={() => { setFilterEscalated(false); setPage(1); }} className="hover:text-purple-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}

            {/* Active Search Tag */}
            {search && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300">
                "{search}"
                <button type="button" onClick={() => { setSearch(''); setPage(1); }} className="hover:text-slate-500 ml-0.5 cursor-pointer">✕</button>
              </span>
            )}
          </div>

          {(hasFilters || kpiFilter) && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 cursor-pointer transition-colors shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}

          <div className="hidden sm:flex items-center gap-1 bg-slate-100 dark:bg-navy-950 p-1 rounded-xl border border-slate-200 dark:border-navy-800 shrink-0">
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 px-1 font-mono">Show:</span>
            {[10, 20, 50, 100, 200].map((sz) => (
              <button
                key={sz}
                onClick={() => { setPageSize(sz); setPage(1); }}
                className={`px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${pageSize === sz
                  ? 'bg-indigo-600 text-white shadow-xs font-black'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile Filter Drawer (Portal) */}
      <FacultyMobileFilterDrawer
        isOpen={showMobileFilters}
        onClose={() => setShowMobileFilters(false)}
        filterPriority={filterPriority}
        setFilterPriority={v => { setFilterPriority(v); setFilterStatus(''); setFilterOverdue(false); setFilterEscalated(false); setKpiFilter(v); setPage(1); }}
        filterStatus={filterStatus}
        setFilterStatus={v => { setFilterStatus(v); setFilterPriority(''); setFilterOverdue(false); setFilterEscalated(false); setKpiFilter(v); setPage(1); }}
        filterDept={filterDept}
        setFilterDept={v => { setFilterDept(v); setPage(1); }}
        filterYear={filterYear}
        setFilterYear={v => { setFilterYear(v); setPage(1); }}
        filterStaff={filterStaff}
        setFilterStaff={v => { setFilterStaff(v); setPage(1); }}
        filterOverdue={filterOverdue}
        setFilterOverdue={v => { setFilterOverdue(v); setPage(1); }}
        filterEscalated={filterEscalated}
        setFilterEscalated={v => { setFilterEscalated(v); setPage(1); }}
        canFilterDepts={canFilterDepts}
        deptOptions={deptOptions}
        staffOptions={staffOptions}
        activeFilterCount={activeFilterCount}
        onResetAll={resetAllFilters}
      />

      {/* Table Loading State */}
      {loading ? (
        <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-3xl p-4 sm:p-6 space-y-4 shadow-sm animate-pulse">
          {/* Top Status & Shimmer Header */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 pb-4 border-b border-slate-100 dark:border-navy-800">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center border border-brand-500/20 shrink-0">
                <Activity className="w-4 h-4 text-brand-500" />
              </div>
              <div>
                <div className="h-4 w-40 sm:w-48 bg-slate-200 dark:bg-navy-700 rounded-lg"></div>
                <div className="h-3 w-28 sm:w-32 bg-slate-100 dark:bg-navy-800 rounded mt-1.5"></div>
              </div>
            </div>
            <div className="flex items-center gap-2 max-w-full">
              <span className="inline-flex items-center px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-bold bg-brand-50 dark:bg-brand-950/40 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800/50 max-w-full truncate">
                <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1.5 text-brand-500 shrink-0" />
                <span className="truncate">Aggregating Intervention Queue...</span>
              </span>
            </div>
          </div>

          {/* Skeleton Table Rows */}
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((idx) => (
              <div
                key={idx}
                className="p-4 rounded-2xl bg-slate-50/70 dark:bg-navy-950/50 border border-slate-100 dark:border-navy-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-navy-700 flex-shrink-0"></div>
                  <div className="space-y-2">
                    <div className="h-4 w-36 sm:w-48 bg-slate-200 dark:bg-navy-700 rounded"></div>
                    <div className="h-3 w-24 sm:w-32 bg-slate-200/60 dark:bg-navy-800 rounded"></div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-6 w-20 bg-slate-200 dark:bg-navy-700 rounded-lg"></div>
                  <div className="h-6 w-24 bg-slate-200 dark:bg-navy-700 rounded-lg hidden sm:block"></div>
                  <div className="h-8 w-28 bg-brand-500/20 dark:bg-brand-500/30 rounded-xl"></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 p-8 sm:p-12 text-center shadow-sm transition-all duration-300">

          <div className="relative z-10 max-w-md mx-auto flex flex-col items-center">
            {/* Static status icon */}
            <div className="relative mb-6">
              <div className="relative w-24 h-24 rounded-3xl bg-slate-100 dark:bg-navy-800 border border-slate-200 dark:border-navy-700 flex items-center justify-center overflow-hidden">
                {hasFilters || kpiFilter ? (
                  <Search className="w-10 h-10 text-slate-400 dark:text-slate-300 relative z-10" />
                ) : (
                  <CheckCircle2 className="w-12 h-12 text-emerald-500 dark:text-emerald-400 relative z-10" />
                )}
              </div>
            </div>

            {/* Pill Status Badge */}
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-100 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs font-black uppercase tracking-widest mb-4 shadow-sm">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{hasFilters || kpiFilter ? 'Filter Scope Active' : 'Institutional Status: Optimal'}</span>
            </div>

            {/* Title */}
            <h3 className="font-display text-2xl sm:text-3xl font-black text-slate-800 dark:text-white tracking-tight mb-3">
              {hasFilters || kpiFilter ? 'No Matching Students Found' : 'All Students Operating at Target Health'}
            </h3>

            {/* Description */}
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium leading-relaxed mb-8 max-w-sm">
              {hasFilters || kpiFilter
                ? 'No student intervention records matched your currently selected department, academic year, priority, or KPI filters.'
                : 'Zero critical risk warnings or pending intervention requests detected across all tracked engineering profiles.'}
            </p>

            {/* Interactive Action Buttons */}
            <div className="flex flex-wrap items-center justify-center gap-3 w-full">
              {(hasFilters || kpiFilter) ? (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 w-full sm:w-auto rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white font-black text-xs shadow-lg shadow-brand-500/30 transition-all cursor-pointer active:scale-95"
                >
                  <RotateCcw className="w-4 h-4" />
                  Reset All Filters
                </button>
              ) : (
                <button
                  onClick={() => loadData()}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 w-full sm:w-auto rounded-xl bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 border border-emerald-300 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-extrabold text-xs transition-all cursor-pointer shadow-sm hover:shadow-md active:scale-95"
                >
                  <RefreshCw className="w-4 h-4" />
                  Refresh Intelligence Signals
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Bulk Action & Outreach Toolbar — Compact Single-Row Selection Bar */}
          <div className="px-3 py-2.5 sm:px-4 sm:py-3 rounded-2xl bg-white dark:bg-[#12141A] border border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={handleSelectAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100/90 hover:bg-slate-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.09] text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer border border-slate-200/70 dark:border-white/[0.08] active:scale-95 touch-manipulation shrink-0"
              >
                {selectedStudentIds.size === visibleItems.length && visibleItems.length > 0 ? (
                  <>
                    <CheckSquare size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Deselect</span>
                  </>
                ) : (
                  <>
                    <Square size={14} className="text-slate-400 shrink-0" />
                    <span>Select all ({visibleItems.length})</span>
                  </>
                )}
              </button>

              {selectedStudentIds.size > 0 ? (
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums truncate">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">{selectedStudentIds.size}</span> selected
                  </span>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    title="Clear selection"
                    className="w-5 h-5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-500 hover:text-rose-500 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <span className="hidden xs:inline text-[11px] font-medium text-slate-400 dark:text-slate-500 truncate">
                  {visibleItems.length} in view
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (selectedStudentIds.size === 0) {
                  handleSelectAll();
                }
                setShowBulkWhatsAppModal(true);
              }}
              className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer active:scale-95 touch-manipulation ${selectedStudentIds.size > 0
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
                  : 'bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                }`}
            >
              <MessageCircle size={14} className="stroke-[2.25] shrink-0" />
              <span className="whitespace-nowrap">
                {selectedStudentIds.size > 0
                  ? `WhatsApp (${selectedStudentIds.size})`
                  : `WhatsApp All (${visibleItems.length})`}
              </span>
            </button>
          </div>

          {/* Mobile Intervention Cards — Clean, Uncluttered Typography & Hairline Dividers */}
          <div className="block md:hidden space-y-2.5 pb-4">
            {visibleItems.map((item) => {
              const statusCls = STATUS_CONFIG[item.status] || 'bg-slate-100 text-slate-600 border border-slate-200';
              const priorityCfg = PRIORITY_CONFIG[item.priority] || PRIORITY_CONFIG.Low;
              const isSelected = selectedStudentIds.has(item.id);
              const isExpanded = expandedRow === item.id;
              const initials = (item.student_name || 'S')
                .split(' ')
                .map(w => w[0])
                .filter(Boolean)
                .slice(0, 2)
                .join('')
                .toUpperCase();
              const yearLabel = formatYearLevel(item.year_level);

              return (
                <div
                  key={item.id}
                  onClick={() => setExpandedRow(isExpanded ? null : item.id)}
                  className={`rounded-2xl transition-all duration-200 p-3.5 space-y-3 border touch-manipulation cursor-pointer ${isSelected
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/15 border-emerald-500/60 ring-1 ring-emerald-500/30'
                    : isExpanded
                      ? 'bg-slate-50/70 dark:bg-[#171A23] border-slate-300 dark:border-white/[0.15]'
                      : 'bg-white dark:bg-[#12141A] border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.14]'
                    }`}
                >
                  {/* Card Header: Checkbox + Calm Avatar + Single-line Student Meta + Priority */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleSelectStudent(item.id); }}
                        className={`min-h-0 w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 mt-1 touch-manipulation active:scale-90 ${isSelected
                          ? 'bg-emerald-500 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-white/[0.04] text-slate-400 border-slate-200 dark:border-white/[0.1] hover:text-slate-600'
                          }`}
                        aria-label={isSelected ? "Deselect student" : "Select student for bulk outreach"}
                      >
                        {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                      </button>

                      {/* Calm Initials Avatar with subtle Priority Dot */}
                      <div className="relative w-9 h-9 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-white/[0.1] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        <span>{initials}</span>
                        <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#12141A] ${priorityCfg.dot}`} />
                      </div>

                      {/* Name & Single-Line Metadata */}
                      <div className="min-w-0 flex-1">
                        <h4 className="font-bold text-[15px] text-slate-900 dark:text-slate-100 truncate leading-snug tracking-tight">
                          {item.student_name}
                        </h4>
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis">
                          <span className="font-mono text-slate-700 dark:text-slate-300 shrink-0">{item.reg_no}</span>
                          <span className="text-slate-300 dark:text-slate-600 shrink-0">·</span>
                          <span className="text-brand-600 dark:text-brand-400 font-semibold truncate">{item.department_code}</span>
                          {yearLabel && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600 shrink-0">·</span>
                              <span className="shrink-0">{yearLabel}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Priority + Quiet Status */}
                    <div className="flex flex-col items-end gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                      <PriorityBadge priority={item.priority} score={item.priority_score} reason={item.priority_score_reason} />
                      <span className={`text-[10px] px-2 py-0.5 rounded-full leading-tight ${statusCls}`}>
                        {item.status}
                      </span>
                    </div>
                  </div>

                  {/* Left-Accented Signal Strip & Expand Cue */}
                  <div className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50/90 dark:bg-white/[0.03] border-l-2 ${priorityCfg.accent}`}>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                        {formatSignalLabel(item.signal_type)}
                      </span>
                      {item.is_escalated && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/20 shrink-0">
                          Escalated
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                      <span>{isExpanded ? 'Hide' : 'Details'}</span>
                      {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </span>
                  </div>

                  {/* Unified Hairline Telemetry Bar (No Triple Nested Boxes) */}
                  <div className="grid grid-cols-3 divide-x divide-slate-200/80 dark:divide-white/[0.07] py-2 border-y border-slate-100 dark:border-white/[0.06] text-center">
                    <div className="px-1">
                      <div className="text-[10px] uppercase tracking-wider font-medium text-slate-400 dark:text-slate-500">Solved</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white text-sm mt-0.5 tabular-nums">
                        {item.total_solved}
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[10px] uppercase tracking-wider font-medium text-slate-400 dark:text-slate-500">Rating</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white text-sm mt-0.5 tabular-nums">
                        {Math.round(Number(item.current_rating || 0))}
                      </div>
                    </div>
                    <div className="px-1">
                      <div className="text-[10px] uppercase tracking-wider font-medium text-slate-400 dark:text-slate-500">E / M / H</div>
                      <div className="font-mono font-semibold text-xs mt-0.5 tabular-nums whitespace-nowrap">
                        <span className="text-emerald-600 dark:text-emerald-400">{item.easy_solved || 0}</span>
                        <span className="text-slate-300 dark:text-slate-600 mx-1">/</span>
                        <span className="text-amber-600 dark:text-amber-400">{item.medium_solved || 0}</span>
                        <span className="text-slate-300 dark:text-slate-600 mx-1">/</span>
                        <span className="text-rose-600 dark:text-rose-400">{item.hard_solved || 0}</span>
                      </div>
                    </div>
                  </div>

                  {/* Mentor & Contact Line */}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0 text-slate-500 dark:text-slate-400">
                      <User size={12} className="shrink-0 text-slate-400 dark:text-slate-500" />
                      <span className="truncate">
                        Mentor: <span className="font-semibold text-slate-700 dark:text-slate-200">{item.assigned_faculty_name || 'Unassigned'}</span>
                      </span>
                    </div>
                    <div className="shrink-0" onClick={e => e.stopPropagation()}>
                      {isValidWhatsAppPhone(item.phone_number) ? (
                        <a
                          href={buildWhatsAppDirectUrl(item.phone_number)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Direct WhatsApp to ${item.student_name}`}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          <Phone size={11} className="shrink-0" />
                          <span>{formatDisplayPhone(item.phone_number)}</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleWhatsApp(item)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                        >
                          <Phone size={11} className="shrink-0" />
                          <span>+ Add mobile</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded Mobile Detail Drawer */}
                  {isExpanded && (
                    <div className="p-3 rounded-xl bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07] space-y-2 text-xs animate-fade-in" onClick={e => e.stopPropagation()}>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-0.5">Recommended Action</div>
                        <div className="text-xs text-brand-600 dark:text-brand-400 font-semibold">{item.recommended_action || '—'}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-0.5">Action Taken</div>
                        <div className="text-xs text-slate-700 dark:text-slate-300">{item.action_taken || 'No action recorded yet'}</div>
                      </div>
                      {item.faculty_notes && (
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-0.5">Faculty Notes</div>
                          <div className="text-xs text-slate-700 dark:text-slate-300">{item.faculty_notes}</div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Row — Clear Hierarchy: Primary CTA + Tonal WhatsApp + Quiet Profile Icon */}
                  <div className="flex items-center gap-2 pt-0.5" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => handleWhatsApp(item)}
                      title="Send WhatsApp Nudge"
                      className="flex-1 h-10 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/15 active:scale-[0.98] text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation transition-all"
                    >
                      <MessageCircle size={14} className="stroke-[2.25] shrink-0" />
                      <span>WhatsApp</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setUpdateItem(item)}
                      className="flex-1 h-10 px-3 rounded-xl bg-brand-600 hover:bg-brand-500 active:scale-[0.98] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-xs touch-manipulation transition-all"
                    >
                      <ArrowUpRight size={14} className="stroke-[2.25] shrink-0" />
                      <span>Take Action</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setViewItem(item)}
                      title="View Coding Profile"
                      aria-label="View Coding Profile"
                      className="w-10 h-10 shrink-0 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.09] active:scale-[0.98] text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-white/[0.08] flex items-center justify-center cursor-pointer touch-manipulation transition-all"
                    >
                      <Eye size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block table-responsive-container rounded-2xl glass-panel shadow-glass border border-slate-200/90 dark:border-white/[0.08] overflow-x-auto mt-6">
            <table className="w-full table-fixed min-w-[1240px]">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '18%' }} />
              </colgroup>
              <thead className="table-header-group border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#12141A]">
                <tr>
                  <th className={`${thCls} !w-10 !px-3 select-none text-center`}>
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      className="p-1 rounded-lg text-slate-400 hover:text-emerald-500 transition cursor-pointer"
                      title="Select all visible students"
                    >
                      {selectedStudentIds.size === visibleItems.length && visibleItems.length > 0 ? (
                        <CheckSquare size={16} className="text-emerald-500" />
                      ) : (
                        <Square size={16} />
                      )}
                    </button>
                  </th>
                  {[
                    ['Student', 'student_name'],
                    ['Priority', 'priority_score'],
                    ['Stats', ''],
                    ['Signal', ''],
                    ['Status', 'status'],
                    ['Faculty', ''],
                    ['Breakdown', ''],
                    ['Actions', '']
                  ].map(([label, col]) => {
                    const isActions = label === 'Actions';
                    const cfg = HEADER_COLUMN_CONFIG[label];
                    return (
                      <th
                        key={label}
                        className={`${thCls} ${isActions ? '!text-center' : ''} ${col ? 'cursor-pointer hover:text-slate-900 dark:hover:text-white select-none transition-colors' : ''
                          }`}
                        onClick={() => col && toggleSort(col)}
                      >
                        <div className={`flex items-center ${isActions ? 'justify-center' : 'justify-start'}`}>
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {cfg?.icon}
                            <span>{label}</span>
                            {col && <SortIcon col={col} />}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] bg-white dark:bg-[#12141A]">
                {visibleItems.map((item) => {
                  const statusCls = STATUS_CONFIG[item.status] || 'bg-slate-100 text-slate-600 border border-slate-200';
                  const isExpanded = expandedRow === item.id;
                  return (
                    <React.Fragment key={item.id}>
                      <tr
                        onClick={() => setExpandedRow(isExpanded ? null : item.id)}
                        className={`cursor-pointer transition-colors ${isExpanded ? 'bg-indigo-50/30 dark:bg-navy-800/80' : 'hover:bg-slate-50/70 dark:hover:bg-navy-700/40'}`}
                      >
                        {/* Checkbox */}
                        <td className={`${tdCls} !w-10 !px-3 text-center`} onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => toggleSelectStudent(item.id)}
                            className={`p-1 rounded-lg border transition cursor-pointer ${selectedStudentIds.has(item.id)
                              ? 'bg-emerald-500 text-white border-emerald-600'
                              : 'bg-slate-100 dark:bg-navy-800 text-slate-400 border-slate-200 dark:border-navy-700 hover:text-slate-600'
                              }`}
                          >
                            {selectedStudentIds.has(item.id) ? <CheckSquare size={15} /> : <Square size={15} />}
                          </button>
                        </td>

                        {/* Student */}
                        <td className={tdCls}>
                          <div className="font-bold text-sm text-slate-800 dark:text-white break-words leading-snug">{item.student_name}</div>
                          <div className="text-[11.5px] font-bold text-slate-600 dark:text-slate-400 break-words mt-0.5">
                            <span className="font-mono text-slate-700 dark:text-slate-300">{item.reg_no}</span> · {item.department_code} · {formatYearLevel(item.year_level)}
                          </div>
                          <div className="mt-1" onClick={e => e.stopPropagation()}>
                            {isValidWhatsAppPhone(item.phone_number) ? (
                              <a
                                href={buildWhatsAppDirectUrl(item.phone_number)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Direct WhatsApp to ${item.student_name}`}
                                className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                              >
                                <Phone size={10} />
                                <span>{formatDisplayPhone(item.phone_number)}</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleWhatsApp(item)}
                                className="inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                              >
                                <Phone size={10} />
                                <span>+ Add mobile</span>
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Priority */}
                        <td className={tdCls} onClick={e => e.stopPropagation()}>
                          <PriorityBadge priority={item.priority} score={item.priority_score} reason={item.priority_score_reason} />
                        </td>

                        {/* Stats */}
                        <td className={tdCls}>
                          <div className="text-xs space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-700 dark:text-slate-300 font-bold">Rating:</span>
                              <span className="font-black text-slate-900 dark:text-white font-mono text-[11.5px]">{Math.round(Number(item.current_rating || 0))}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-700 dark:text-slate-300 font-bold">Solved:</span>
                              <span className="font-black text-slate-900 dark:text-white font-mono text-[11.5px]">{item.total_solved || 0}</span>
                            </div>
                          </div>
                        </td>

                        {/* Signal */}
                        <td className={tdCls}>
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] text-xs font-medium text-slate-700 dark:text-slate-200">
                            <span className="break-words">{formatSignalLabel(item.signal_type)}</span>
                          </div>
                          <div className="flex gap-1.5 flex-wrap mt-1">
                            {item.is_escalated && <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 font-bold">ESC</span>}
                            {item.is_overdue_followup && <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold">{item.days_overdue}d overdue</span>}
                          </div>
                        </td>

                        {/* Status */}
                        <td className={tdCls}>
                          <span className={`text-[11px] font-bold px-3 py-1 rounded-full whitespace-nowrap ${statusCls}`}>{item.status}</span>
                        </td>

                        {/* Faculty */}
                        <td className={tdCls}>
                          <div className="flex items-center gap-1.5 text-xs text-slate-900 dark:text-white font-bold">
                            <User size={12} className="text-slate-600 dark:text-slate-400 shrink-0" />
                            <span className="break-words">{item.assigned_faculty_name || 'Unassigned'}</span>
                          </div>
                        </td>

                        {/* Breakdown */}
                        <td className={tdCls}>
                          <div className="flex items-center gap-1 font-mono text-[11px] font-bold whitespace-nowrap">
                            <span className="text-emerald-500">E:{item.easy_solved || 0}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-amber-500">M:{item.medium_solved || 0}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-rose-500">H:{item.hard_solved || 0}</span>
                          </div>
                        </td>

                        {/* Actions */}
                        <td className={`${tdCls} !text-center pr-5`} onClick={e => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setUpdateItem(item)}
                              title="Take Action on Student"
                              className="shrink-0 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white transition-all cursor-pointer shadow-xs flex items-center gap-1.5 text-xs font-semibold active:scale-95 whitespace-nowrap"
                            >
                              <ArrowUpRight size={13} className="shrink-0" />
                              <span>Take Action</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleWhatsApp(item)}
                              title="Send WhatsApp Nudge"
                              className="shrink-0 w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 transition cursor-pointer flex items-center justify-center active:scale-95"
                            >
                              <MessageCircle size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setViewItem(item)}
                              title="View Student Coding Profile"
                              className="shrink-0 w-8 h-8 rounded-xl bg-slate-100 dark:bg-navy-700 hover:bg-slate-200 dark:hover:bg-navy-600 text-slate-600 dark:text-slate-300 transition cursor-pointer flex items-center justify-center active:scale-95"
                            >
                              <Eye size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expanded detail row */}
                      {isExpanded && (
                        <tr className="bg-brand-500/5 dark:bg-navy-950/60">
                          <td colSpan={9} className="px-5 py-4">
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-start">
                              <div>
                                <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">Recommended Action</div>
                                <div className="text-xs text-brand-600 dark:text-brand-400 font-bold">{item.recommended_action || '—'}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">Action Taken</div>
                                <div className="text-xs text-slate-700 dark:text-slate-300">{item.action_taken || 'No action recorded yet'}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">Faculty Notes</div>
                                <div className="text-xs text-slate-700 dark:text-slate-300">{item.faculty_notes || 'No private notes'}</div>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setUpdateItem(item)}
                                  className="px-3.5 py-2 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-600 dark:text-violet-400 text-xs font-black hover:bg-violet-500/25 transition flex items-center gap-1.5 cursor-pointer"
                                >
                                  <FileText size={13} /> Update & Follow-up
                                </button>
                                <button
                                  onClick={() => setViewItem(item)}
                                  className="px-3 py-2 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-600 dark:text-brand-400 text-xs font-black hover:bg-brand-500/25 transition flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Eye size={13} /> Full Profile
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
            className="px-4 py-2 rounded-xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 text-sm font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-navy-700 transition">
            ← Prev
          </button>
          <span className="text-sm text-slate-500 dark:text-navy-400">Page {page} / {totalPages}</span>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
            className="px-4 py-2 rounded-xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 text-sm font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-navy-700 transition">
            Next →
          </button>
        </div>
      )}

      {/* Modals */}
      {updateItem && <UpdateModal item={updateItem} onClose={() => setUpdateItem(null)} onSaved={loadData} />}
      {viewItem && <StudentViewModal item={viewItem} onClose={() => setViewItem(null)} onOpenUpdate={() => setUpdateItem(viewItem)} />}

      {/* Single Student WhatsApp Mentoring Modal (10 Message Templates & Custom Edit) */}
      {whatsAppStudent && (
        <React.Suspense fallback={null}>
          <StudentWhatsAppModal
            isOpen={!!whatsAppStudent}
            onClose={() => setWhatsAppStudent(null)}
            student={whatsAppStudent}
            onPhoneUpdated={handleStudentPhoneUpdated}
          />
        </React.Suspense>
      )}

      {/* Bulk WhatsApp Outreach Modal */}
      {showBulkWhatsAppModal && (
        <React.Suspense fallback={null}>
          <BulkWhatsAppModal
            isOpen={showBulkWhatsAppModal}
            onClose={() => setShowBulkWhatsAppModal(false)}
            selectedStudents={selectedStudentsList.length > 0 ? selectedStudentsList : visibleItems.slice(0, 50)}
            onPhoneUpdated={handleStudentPhoneUpdated}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default FacultyActionCenter;

