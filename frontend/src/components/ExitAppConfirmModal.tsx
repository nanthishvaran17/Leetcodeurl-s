import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Power, X, RotateCcw } from 'lucide-react';

interface ExitBackHintToastProps {
  isOpen: boolean;
  onDismiss: () => void;
  onQuickExit: () => void;
}

/**
 * First-back-press floating mobile pill ("Press back again to exit").
 * Keeps the screen unobstructed while giving immediate visual feedback and a
 * one-tap quick exit trigger if the user meant to close the app right away.
 */
export const ExitBackHintToast: React.FC<ExitBackHintToastProps> = ({
  isOpen,
  onDismiss,
  onQuickExit,
}) => {
  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 z-[999990] bottom-[calc(5.35rem+env(safe-area-inset-bottom,0px))] sm:bottom-6 flex justify-center px-4 pointer-events-none"
    >
      <div className="pointer-events-auto animate-fade-in-up flex items-center gap-2.5 pl-3 pr-2 py-1.5 rounded-full bg-slate-900/95 dark:bg-[#1c1c1e]/95 text-white border border-white/15 shadow-[0_14px_36px_-8px_rgba(15,23,42,0.55)] backdrop-blur-xl max-w-full">
        <span className="w-6 h-6 rounded-full bg-white/10 text-indigo-300 flex items-center justify-center shrink-0">
          <RotateCcw size={13} className="stroke-[2.3]" />
        </span>
        <span className="text-[12px] font-semibold tracking-tight text-slate-100 whitespace-nowrap">
          Press back again to exit
        </span>
        <button
          type="button"
          onClick={() => {
            onDismiss();
            onQuickExit();
          }}
          className="px-3 py-1 rounded-full bg-[#ff3b30] hover:bg-[#e5342a] text-white text-[11px] font-bold tracking-wide transition cursor-pointer active:scale-95 shrink-0"
        >
          Exit
        </button>
      </div>
    </div>,
    document.body
  );
};

interface ExitAppConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmExit: () => void;
}

/**
 * Centered Apple-Cupertino-style Exit Confirmation Popup triggered on the
 * second root hardware back press (or direct Exit action).
 * Includes role="dialog" / aria-modal="true" so MobileBottomNav auto-hides cleanly.
 */
export const ExitAppConfirmModal: React.FC<ExitAppConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirmExit,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[999999] flex items-center justify-center p-5 bg-slate-950/75 dark:bg-black/80 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="exit-app-modal-title"
        aria-describedby="exit-app-modal-desc"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[340px] rounded-[28px] bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl border border-slate-200/80 dark:border-white/10 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.42)] dark:shadow-[0_24px_64px_-12px_rgba(0,0,0,0.78)] p-6 text-center font-sans overflow-hidden animate-modal-content"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Stay in app"
          className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition cursor-pointer active:scale-95"
        >
          <X size={16} className="stroke-[2.2]" />
        </button>

        <div className="w-14 h-14 rounded-full mx-auto mb-4 flex items-center justify-center bg-rose-50 dark:bg-rose-500/15 text-[#ff3b30] dark:text-rose-400 ring-8 ring-rose-500/10 border border-rose-200/70 dark:border-rose-500/25">
          <Power size={24} className="stroke-[2.2]" />
        </div>

        <h3
          id="exit-app-modal-title"
          className="font-display text-[18px] font-extrabold tracking-tight text-slate-900 dark:text-white"
        >
          Exit Nandha LeetCode Tracker?
        </h3>

        <p
          id="exit-app-modal-desc"
          className="mt-1.5 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400 font-medium"
        >
          Are you sure you want to close the app? Your session and offline cache remain saved.
        </p>

        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="h-11 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-100/90 dark:bg-white/5 hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 font-bold text-[13px] transition cursor-pointer active:scale-[0.97]"
          >
            Stay
          </button>
          <button
            type="button"
            onClick={onConfirmExit}
            className="h-11 rounded-2xl bg-[#ff3b30] hover:bg-[#e5342a] text-white font-bold text-[13px] shadow-lg shadow-rose-500/25 transition cursor-pointer active:scale-[0.97] flex items-center justify-center gap-1.5"
          >
            <Power size={14} className="stroke-[2.4]" />
            Exit App
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
