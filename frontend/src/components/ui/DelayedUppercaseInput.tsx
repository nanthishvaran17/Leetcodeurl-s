import React, { useEffect, useRef } from 'react';

interface DelayedUppercaseInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onValueChange: (nextValue: string) => void;
  delayMs?: number;
}

/**
 * Displays typed lowercase characters briefly before automatically converting
 * the value to uppercase, while preserving caret position and normalizing on blur.
 */
export const DelayedUppercaseInput: React.FC<DelayedUppercaseInputProps> = ({
  value,
  onValueChange,
  delayMs = 300,
  onBlur,
  ...rest
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    onValueChange(raw);

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const current = latestValueRef.current;
      const upper = current.toUpperCase();
      if (upper === current) return;

      const el = inputRef.current;
      const isFocused = Boolean(el && document.activeElement === el);
      const start = isFocused && el ? el.selectionStart : null;
      const end = isFocused && el ? el.selectionEnd : null;

      onValueChange(upper);

      if (isFocused && el && start !== null && end !== null && start < upper.length) {
        requestAnimationFrame(() => {
          if (document.activeElement === el) {
            el.setSelectionRange(start, end);
          }
        });
      }
    }, delayMs);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const upper = latestValueRef.current.toUpperCase();
    if (upper !== latestValueRef.current) {
      onValueChange(upper);
    }
    onBlur?.(e);
  };

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      onChange={handleChange}
      onBlur={handleBlur}
      {...rest}
    />
  );
};
