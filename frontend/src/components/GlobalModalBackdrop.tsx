import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { twMerge } from 'tailwind-merge';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface GlobalModalBackdropProps {
  children: React.ReactNode;
  isOpen: boolean;
  onClose?: () => void;
  className?: string; // Additional classes for the backdrop itself (e.g. flex alignments, padding)
  zIndex?: number; // Override z-index if needed (default 100000)
  ariaLabel?: string;
  ariaLabelledBy?: string;
}

export const GlobalModalBackdrop: React.FC<GlobalModalBackdropProps> = ({ 
  children, 
  isOpen, 
  onClose,
  className,
  zIndex = 100000,
  ariaLabel,
  ariaLabelledBy,
}) => {
  const isMouseDownOnBackdrop = useRef(false);

  // Bind to universal priority LIFO escape stack
  useEscapeKey(onClose, isOpen);

  useEffect(() => {
    if (isOpen && typeof document !== 'undefined') {
      const currentCount = Number(document.body.dataset.modalOpenCount || '0') + 1;
      document.body.dataset.modalOpenCount = String(currentCount);
      document.body.style.overflow = 'hidden';
      document.body.classList.add('hide-mobile-bottom-nav');
      window.dispatchEvent(new CustomEvent('hide_mobile_bottom_nav'));

      return () => {
        const nextCount = Math.max(0, Number(document.body.dataset.modalOpenCount || '1') - 1);
        document.body.dataset.modalOpenCount = String(nextCount);
        if (nextCount === 0) {
          document.body.style.overflow = '';
          document.body.classList.remove('hide-mobile-bottom-nav');
          window.dispatchEvent(new CustomEvent('show_mobile_bottom_nav'));
        }
      };
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Render outside of standard hierarchy via Portal directly to body
  return createPortal(
    <div 
      className={twMerge(
        "fixed inset-0 bg-slate-950/70 dark:bg-black/80 transition-opacity select-auto",
        className
      )}
      style={{ zIndex }}
      onMouseDown={(e) => {
        // Track whether mousedown originated strictly on the backdrop overlay itself
        isMouseDownOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Only trigger close if BOTH mousedown and mouseup originated directly on the backdrop overlay.
        // This strictly prevents accidental modal closing when dragging/selecting text or copying inside modals!
        if (isMouseDownOnBackdrop.current && e.target === e.currentTarget && onClose) {
          onClose();
        }
        isMouseDownOnBackdrop.current = false;
      }}
      aria-modal="true"
      role="dialog"
      aria-label={ariaLabel || (!ariaLabelledBy ? 'Dialog' : undefined)}
      aria-labelledby={ariaLabelledBy}
    >
      {children}
    </div>,
    document.body
  );
};
