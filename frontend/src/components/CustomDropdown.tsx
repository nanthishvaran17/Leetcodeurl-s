import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, Check, X, LucideIcon } from 'lucide-react';
import { SwipeHandle } from './SwipeHandle';
import { useEscapeKey } from '../hooks/useEscapeKey';

export interface DropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  badgeColor?: string;
  icon?: LucideIcon;
  count?: number;
  hidePill?: boolean;
}

interface CustomDropdownProps {
  id?: string;
  label: string;
  options: DropdownOption[];
  value?: string;
  onChange?: (value: string) => void;
  isMulti?: boolean;
  values?: string[];
  onMultiChange?: (values: string[]) => void;
  icon?: LucideIcon;
  placeholder?: string;
  align?: 'left' | 'right' | 'auto';
  className?: string;
  labelClassName?: string;
  triggerClassName?: string;
  menuWidthClass?: string;
  hideTriggerBadge?: boolean;
  forceDirection?: 'up' | 'down' | 'auto';
  compact?: boolean;
  disabled?: boolean;
}

export const CustomDropdown: React.FC<CustomDropdownProps> = ({
  id,
  label,
  options,
  value,
  onChange,
  isMulti = false,
  values,
  onMultiChange,
  icon: HeaderIcon,
  placeholder = 'Select option...',
  align = 'auto',
  className = '',
  labelClassName,
  triggerClassName,
  menuWidthClass,
  hideTriggerBadge = false,
  forceDirection = 'auto',
  compact = false,
  disabled = false
}) => {
  const [isOpen, setIsOpen] = useState(false);
  useEscapeKey(() => setIsOpen(false), isOpen);
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; maxHeight?: number; transformOrigin?: string } | null>(null);
  const lastCoordsRef = useRef<string | null>(null);

  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < 640 || window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 640 || window.matchMedia('(max-width: 639px)').matches);
    };
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Find selected option(s)
  const selectedOption = !isMulti
    ? options.find((opt) => opt.value === value && !opt.label.toLowerCase().startsWith('select'))
    : undefined;

  const selectedOptionsList = isMulti
    ? options.filter((opt) => values?.includes(opt.value) && opt.value !== 'none' && opt.value !== '')
    : [];

  const isOptionSelected = (optVal: string) => {
    if (isMulti) {
      if (optVal === 'none' || optVal === '') {
        return !values || values.length === 0 || (values.length === 1 && values[0] === 'none');
      }
      return Boolean(values?.includes(optVal));
    }
    return optVal === value;
  };
  
  // Filter out redundant placeholder options (e.g. value: '' with label 'Select ...') from selectable popover list
  const selectableOptions = options.filter((opt) => {
    if (opt.value === '' && (opt.label.toLowerCase().startsWith('select') || opt.label === placeholder)) {
      return false;
    }
    return true;
  });

  useEffect(() => {
    if (disabled && isOpen) setIsOpen(false);
  }, [disabled, isOpen]);

  // Keep focusedIndex in sync with selected value when opened
  useEffect(() => {
    if (isOpen) {
      const targetVal = isMulti ? (values && values[0]) : value;
      const idx = selectableOptions.findIndex((opt) => opt.value === targetVal);
      setFocusedIndex(idx >= 0 ? idx : 0);
    }
  }, [isOpen, value, values, isMulti, selectableOptions]);

  const matchTriggerWidth = Boolean(menuWidthClass && /\b(w-full|min-w-full)\b/.test(menuWidthClass));
  const safeMenuWidthClass = menuWidthClass
    ? menuWidthClass.replace(/\b(w-full|min-w-full)\b/g, '').trim()
    : '';

  const desktopMinWidth = React.useMemo(() => {
    const hasRichOptions = selectableOptions.some(
      (opt) => Boolean(opt.badge && !opt.hidePill) || Boolean(opt.sublabel) || opt.label.length > 22
    );
    const longestLabelChars = selectableOptions.reduce((max, opt) => Math.max(max, opt.label.length), 0);
    if (!hasRichOptions) {
      return Math.min(340, Math.max(210, longestLabelChars * 7 + 80));
    }
    return Math.min(420, Math.max(280, longestLabelChars * 6 + 150));
  }, [selectableOptions]);

  const updateCoords = useCallback(() => {
    if (dropdownRef.current) {
      const rect = dropdownRef.current.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      
      const spaceBelow = viewportHeight - rect.bottom - 80; // 80px safe area for bottom buttons/notches
      const spaceAbove = rect.top - 60; // 60px safe area for top headers
      
      // Calculate how much space the options would actually take (approx 44px per option)
      const maxPopoverHeight = 320;
      const estimatedHeight = Math.min(selectableOptions.length * 44 + 16, maxPopoverHeight);
      
      let top = rect.bottom + 4;
      let maxHeight = Math.max(120, spaceBelow); // default down
      let transformOrigin = 'top';

      // If space below is not enough for the full estimated height, and space above is greater
      if ((forceDirection === 'auto' && spaceBelow < estimatedHeight && spaceAbove > spaceBelow) || forceDirection === 'up') {
        // Open upwards
        maxHeight = Math.max(120, spaceAbove);
        top = rect.top - Math.min(estimatedHeight, maxHeight) - 4;
        transformOrigin = 'bottom';
      }
      
      if (forceDirection === 'down') {
        // Force downwards regardless of viewport space (relies on scrollable container)
        maxHeight = maxPopoverHeight; 
        top = rect.bottom + 4;
        transformOrigin = 'top';
      }

      const viewportWidth = window.innerWidth;
      let width = rect.width;
      let left = rect.left;

      if (viewportWidth < 640 || width >= viewportWidth - 48) {
        width = Math.min(viewportWidth - 24, Math.max(rect.width, 280));
        left = Math.max(12, Math.round((viewportWidth - width) / 2));
      } else {
        width = matchTriggerWidth
          ? Math.min(viewportWidth - 24, Math.max(rect.width, 200))
          : Math.min(viewportWidth - 24, Math.max(rect.width, desktopMinWidth));
        if (align === 'right') {
          left = rect.right - width;
        }
        left = Math.max(12, Math.min(left, viewportWidth - width - 12));
      }

      const newCoords = {
        top: Math.max(8, top),
        left,
        width,
        maxHeight: Math.min(maxHeight, maxPopoverHeight),
        transformOrigin
      };
      
      const newCoordsStr = JSON.stringify(newCoords);
      if (lastCoordsRef.current !== newCoordsStr) {
        lastCoordsRef.current = newCoordsStr;
        setCoords(newCoords);
      }
    }
  }, [selectableOptions.length, desktopMinWidth, matchTriggerWidth, align, forceDirection]);

  const handleSelect = (optionValue: string) => {
    if (isMulti) {
      if (optionValue === 'none' || optionValue === '') {
        onMultiChange?.([]);
        onChange?.('none');
      } else {
        const cur = (values || []).filter(v => v !== 'none' && v !== '');
        const exists = cur.includes(optionValue);
        const next = exists ? cur.filter(v => v !== optionValue) : [...cur, optionValue];
        onMultiChange?.(next);
        onChange?.(next[0] || 'none');
      }
      return;
    }
    onChange?.(optionValue);
    setIsOpen(false);
  };

  // Close dropdown on outside click or keyboard navigation (Escape, ArrowUp, ArrowDown, Enter)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && dropdownRef.current.contains(event.target as Node)) {
        return;
      }
      const popoverEl = document.getElementById(`dropdown-popover-${id || label}`);
      if (popoverEl && popoverEl.contains(event.target as Node)) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex((prev) => (prev + 1) % selectableOptions.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex((prev) => (prev - 1 + selectableOptions.length) % selectableOptions.length);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (selectableOptions[focusedIndex]) {
          handleSelect(selectableOptions[focusedIndex].value);
        }
      } else if (e.key === 'Tab') {
        setIsOpen(false);
      }
    };

    let rafId: number;
    const handleScrollOrResize = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateCoords);
    };

    if (isOpen) {
      updateCoords();
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
      window.addEventListener('resize', handleScrollOrResize);
      window.addEventListener('scroll', handleScrollOrResize, true);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isOpen, updateCoords, id, label, focusedIndex, selectableOptions]);

  const menuPopover = isOpen && typeof document !== 'undefined' ? (
    isMobile ? (
      createPortal(
        <AnimatePresence>
          <div className="fixed inset-0 z-[99999999] flex flex-col justify-end" id={`dropdown-popover-${id || label}`}>
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md"
              onClick={() => setIsOpen(false)}
            />

            {/* Bottom Sheet Drawer */}
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 350 }}
              className="relative z-10 w-full max-h-[82vh] flex flex-col bg-white dark:bg-[#16191F] rounded-t-[28px] border-t border-slate-200 dark:border-white/[0.08] shadow-2xl overflow-hidden pb-8"
            >
              {/* Interactive Top Swipe Bar */}
              <SwipeHandle 
                onClose={() => setIsOpen(false)} 
                className="pt-2 pb-1 shrink-0" 
                pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
              />

              {/* Header */}
              <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {HeaderIcon && (
                    <div className="w-7 h-7 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200/60 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                      <HeaderIcon className="w-3.5 h-3.5" />
                    </div>
                  )}
                  <span className="text-sm font-black text-slate-900 dark:text-white tracking-wide break-words">
                    {label || placeholder || 'Select Option'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 rounded-full">
                    {selectableOptions.length} Options
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Options List */}
              <div className="p-3.5 overflow-y-auto space-y-2 max-h-[calc(80vh-140px)]">
                {selectableOptions.map((opt) => {
                  const isSelected = isOptionSelected(opt.value);
                  const OptIcon = opt.icon;

                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelect(opt.value)}
                      className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-left transition-all active:scale-[0.98] ${
                        isSelected
                          ? 'bg-indigo-50 dark:bg-indigo-950/70 border-2 border-indigo-500/80 text-indigo-950 dark:text-indigo-200 shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 active:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {OptIcon && (
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-indigo-500 text-white border-indigo-600'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}>
                            <OptIcon className="w-4 h-4" />
                          </div>
                        )}
                        {opt.badge && !opt.hidePill && (
                          <span className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : opt.badgeColor || 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                          }`}>
                            {opt.badge}
                          </span>
                        )}
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className={`text-sm break-words leading-snug ${isSelected ? 'font-black text-indigo-950 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-200'}`}>
                            {opt.label}
                          </span>
                          {opt.sublabel && (
                            <span className={`text-xs break-words leading-snug ${isSelected ? 'text-indigo-600 dark:text-indigo-300 font-semibold' : 'text-slate-500 dark:text-slate-400 font-normal'}`}>
                              {opt.sublabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        {opt.count !== undefined && (
                          <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {opt.count}
                          </span>
                        )}
                        {isSelected && (
                          <div className="w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-white shadow-xs">
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {isMulti && (
                <div className="p-3.5 border-t border-slate-100 dark:border-white/[0.08] bg-white dark:bg-[#16191F] sticky bottom-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-extrabold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                  >
                    <Check className="w-4 h-4" /> Confirm Selection ({selectedOptionsList.length} Selected)
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        </AnimatePresence>,
        document.body
      )
    ) : (
      coords && (
        createPortal(
          <AnimatePresence>
            <motion.div
              id={`dropdown-popover-${id || label}`}
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              style={{
                position: 'fixed',
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                width: `${coords.width}px`,
                maxWidth: 'calc(100vw - 24px)',
                maxHeight: coords.maxHeight ? `${coords.maxHeight}px` : '320px',
                transformOrigin: coords.transformOrigin || 'top',
                zIndex: 100000000
              }}
              className={`overflow-y-auto overflow-x-hidden rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.1] shadow-2xl p-2 space-y-1 focus:outline-none scrollbar-thin ${safeMenuWidthClass}`}
            >
              {selectableOptions.map((opt, idx) => {
                const isSelected = isOptionSelected(opt.value);
                const isFocused = idx === focusedIndex;
                const OptIcon = opt.icon;

                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(opt.value)}
                    onMouseEnter={() => setFocusedIndex(idx)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs font-bold transition-colors duration-150 cursor-pointer group active:scale-[0.99] touch-manipulation border ${
                      isSelected
                        ? 'bg-brand-600 text-white border-brand-500 font-black'
                        : isFocused
                        ? 'bg-slate-100 dark:bg-white/[0.08] text-slate-900 dark:text-white border-slate-200 dark:border-white/[0.12]'
                        : 'bg-white dark:bg-[#16191F] border-slate-100 dark:border-white/[0.05] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {OptIcon && (
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border transition-colors duration-150 ${
                          isSelected
                            ? 'bg-white/20 border-white/30 text-white'
                            : 'bg-brand-500/10 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400 border-brand-500/20'
                        }`}>
                          <OptIcon className="w-3.5 h-3.5" />
                        </div>
                      )}

                      {opt.badge && !opt.hidePill && (
                        <span className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-colors ${
                          isSelected
                            ? 'bg-white/20 text-white border border-white/30'
                            : opt.badgeColor || 'bg-brand-500/15 text-brand-700 dark:text-brand-300 border border-brand-500/30'
                        }`}>
                          {opt.badge}
                        </span>
                      )}

                      <div className="flex flex-col min-w-0 flex-1">
                        <span className={`leading-snug text-xs text-left whitespace-normal break-words ${isSelected ? 'font-black text-white' : 'font-extrabold text-slate-900 dark:text-slate-100 group-hover:text-brand-600'}`}>
                          {opt.label}
                        </span>
                        {opt.sublabel && (
                          <span className={`text-[10px] font-bold leading-snug text-left whitespace-normal break-words ${
                            isSelected ? 'text-indigo-100' : 'text-slate-700 dark:text-slate-200'
                          }`}>
                            {opt.sublabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {(opt.count !== undefined || isSelected) && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {opt.count !== undefined && (
                          <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${
                            isSelected
                              ? 'bg-white/20 text-white border border-white/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                          }`}>
                            {opt.count}
                          </span>
                        )}
                        {isSelected && (
                          <div className="p-1 rounded-full bg-white/20 border border-white/40 shadow-xs shrink-0">
                            <Check className="w-3.5 h-3.5 text-white stroke-[3.5]" />
                          </div>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
              {isMulti && (
                <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 rounded-b-xl sticky bottom-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-[11px] transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Check className="w-3.5 h-3.5" /> Done ({selectedOptionsList.length} Selected)
                  </button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>,
          document.body
        )
      )
    )
  ) : null;

  return (
    <div className={`flex flex-col space-y-1.5 w-full max-w-full min-w-0 box-border relative ${className}`} ref={dropdownRef} id={id}>
      {label ? (
        <label className={labelClassName || "block text-[11px] font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider truncate flex items-center h-4 leading-4 m-0 p-0"}>
          <span>{label}</span>
        </label>
      ) : null}

      {/* Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            updateCoords();
            setIsOpen(true);
          }
        }}
        onClick={() => {
          if (disabled) return;
          if (!isOpen) {
            // Scroll to view logic if near bottom or top
            const rect = dropdownRef.current?.getBoundingClientRect();
            if (rect) {
              const isNearBottom = window.innerHeight - rect.bottom < 150;
              const isNearTop = rect.top < 100;
              if (isNearBottom || isNearTop) {
                dropdownRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }
            updateCoords();
          }
          setIsOpen(!isOpen);
        }}
        className={`flex items-center justify-between flex-nowrap space-x-1.5 transition-all duration-200 text-left group shadow-sm box-border touch-manipulation border ${
          disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer active:scale-[0.98]'
        } ${
          triggerClassName || (compact
            ? 'w-full h-9 min-h-[36px] py-1 px-2.5 rounded-xl bg-white dark:bg-[#1B1F27] border-slate-200 dark:border-white/[0.08] hover:border-brand-500/60'
            : 'w-full h-11 min-h-[44px] py-2 px-3.5 rounded-2xl bg-white dark:bg-[#1B1F27] border-slate-200 dark:border-white/[0.08] hover:border-brand-500/60'
          )
        } ${
          isOpen
            ? 'border-brand-500 ring-2 ring-brand-500/20 shadow-md shadow-brand-500/10'
            : ''
        }`}
      >
        <div className="flex items-center space-x-1.5 min-w-0 flex-1 overflow-hidden pr-1">
          {HeaderIcon && (
            <div className={`rounded-md flex items-center justify-center shrink-0 border transition-colors ${
              compact ? 'w-4 h-4 text-xs' : 'w-5 h-5'
            } ${
              isOpen
                ? 'bg-brand-50 dark:bg-brand-950/80 border-brand-300 text-brand-600 dark:text-brand-400'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 group-hover:text-brand-600 group-hover:border-brand-500/50'
            }`}>
              <HeaderIcon className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
            </div>
          )}
          <div className="flex items-center space-x-1.5 min-w-0 flex-1 overflow-hidden">
            {selectedOption?.badge && !selectedOption.hidePill && !hideTriggerBadge && (
              <span className={`shrink-0 rounded-md font-black uppercase tracking-wider border ${
                compact ? 'text-[9px] px-1 py-0.5' : 'px-1.5 py-0.5 text-[10px]'
              } ${
                selectedOption.badgeColor || 'bg-brand-100 dark:bg-brand-900/80 text-brand-900 dark:text-brand-200 border-brand-300 dark:border-brand-800'
              }`}>
                {selectedOption.badge}
              </span>
            )}
            {isMulti && selectedOptionsList.length > 0 && !hideTriggerBadge && (
              <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-700 dark:bg-indigo-900/80 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700">
                {selectedOptionsList.length} Selected
              </span>
            )}
            <span className={`font-black truncate block min-w-0 flex-1 ${
              compact ? 'text-[11px] sm:text-xs' : 'text-xs'
            } ${
              (isMulti ? selectedOptionsList.length > 0 : selectedOption) ? 'text-slate-900 dark:text-slate-100' : 'text-slate-700 dark:text-slate-300'
            }`}>
              {isMulti
                ? (selectedOptionsList.length > 0
                    ? selectedOptionsList.map(o => o.label).join(', ')
                    : (options.find(o => o.value === 'none')?.label || 'None (Top Level)'))
                : (selectedOption ? selectedOption.label : (placeholder || label || 'Select...'))}
            </span>
          </div>
        </div>

        <ChevronDown className={`${compact ? 'w-3.5 h-3.5 ml-0.5' : 'w-4 h-4'} shrink-0 text-slate-700 dark:text-slate-300 transition-transform duration-200 ${
          isOpen ? 'rotate-180 text-brand-600 dark:text-brand-400' : 'group-hover:text-slate-900 dark:group-hover:text-white'
        }`} />
      </button>

      {menuPopover}
    </div>
  );
};
