import React from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { useScrollLock } from '../../hooks/useScrollLock';

interface FullScreenLoadingOverlayProps {
  message?: string;
  error?: string;
  onRetry?: () => void;
  onCancel?: () => void;
}

export const FullScreenLoadingOverlay: React.FC<FullScreenLoadingOverlayProps> = ({ 
  message = "Loading...", 
  error,
  onRetry,
  onCancel
}) => {
  useScrollLock(true);

  const overlayContent = (
    <div 
      className="fixed inset-0 z-[99999] flex flex-col items-center justify-center pointer-events-auto"
      style={{
        background: 'rgba(0, 0, 0, 0.55)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={error ? "Error Overlay" : "Loading Overlay"}
    >
      <div className="bg-white dark:bg-navy-950 p-8 rounded-3xl flex flex-col items-center space-y-4 shadow-2xl border border-slate-200 dark:border-slate-800 w-[min(92vw,390px)] animate-modal-content pointer-events-auto">
        {error ? (
          <>
            <AlertCircle className="w-8 h-8 text-rose-500" />
            <p className="font-bold text-slate-700 dark:text-slate-300 text-center">{error}</p>
            <div className="flex space-x-3 mt-4 w-full">
              {onCancel && (
                <button 
                  type="button"
                  onClick={onCancel}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800 shadow-2xs transition-colors cursor-pointer min-h-[42px]"
                >
                  Cancel
                </button>
              )}
              {onRetry && (
                <button 
                  onClick={onRetry}
                  className="flex-1 py-2 rounded-xl text-xs font-bold bg-brand-500 hover:bg-brand-600 text-white shadow-md transition-colors"
                >
                  Retry
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <RefreshCw className="w-8 h-8 animate-spin text-brand-500" />
            <p className="font-bold text-slate-700 dark:text-slate-300 text-center">{message}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
              Please wait while the latest verified data is prepared.
            </p>
          </>
        )}
      </div>
    </div>
  );

  // Safely mount to body avoiding hydration mismatch issues if SSR
  if (typeof document === 'undefined') return null;

  return createPortal(overlayContent, document.body);
};
