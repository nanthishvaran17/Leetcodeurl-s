import { useEffect, useRef } from 'react';

interface EscEntry {
  handler: () => void;
  handleBackButton: boolean;
}

// Global LIFO stack of escape / back handlers to cleanly handle nested modals, drawers, and overlays
const escStack: Array<EscEntry> = [];

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (escStack.length > 0) {
          // Blur active input or editable element if focused so cursor doesn't remain floating
          const activeEl = document.activeElement as HTMLElement | null;
          if (activeEl && typeof activeEl.blur === 'function') {
            activeEl.blur();
          }

          // Execute topmost handler in the stack
          const topEntry = escStack[escStack.length - 1];
          if (topEntry) {
            e.preventDefault();
            e.stopPropagation();
            topEntry.handler();
          }
        }
      }
    },
    true // Capture phase: catches ESC with highest priority before bubbling
  );
}

/**
 * Executes the topmost mobile hardware back handler on the LIFO stack.
 * Returns true if an active overlay/modal/drawer consumed the back press.
 */
export function executeTopBackHandler(): boolean {
  for (let i = escStack.length - 1; i >= 0; i -= 1) {
    const entry = escStack[i];
    if (entry && entry.handleBackButton) {
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && typeof activeEl.blur === 'function') {
          activeEl.blur();
        }
      }
      entry.handler();
      return true;
    }
  }
  return false;
}

export interface UseEscapeKeyOptions {
  handleBackButton?: boolean;
}

/**
 * Universal hook to bind an Escape key and mobile native back-button handler for any modal, drawer, dialog, or popup.
 * Automatically pushes to and pops from a global LIFO stack so nested modals close one by one.
 * 
 * @param onClose Callback to run when Escape or hardware back is pressed
 * @param isEnabled Whether the escape handler is currently active (defaults to true)
 * @param options Optional configuration (set handleBackButton: false for non-blocking banners/toasts)
 */
export function useEscapeKey(onClose?: () => void, isEnabled = true, options?: UseEscapeKeyOptions) {
  const handlerRef = useRef(onClose);
  handlerRef.current = onClose;
  const handleBackButton = options?.handleBackButton ?? true;

  useEffect(() => {
    if (!isEnabled || !onClose) return;

    const entry: EscEntry = {
      handler: () => {
        handlerRef.current?.();
      },
      handleBackButton,
    };

    escStack.push(entry);

    return () => {
      const idx = escStack.lastIndexOf(entry);
      if (idx !== -1) {
        escStack.splice(idx, 1);
      }
    };
  }, [isEnabled, Boolean(onClose), handleBackButton]);
}
