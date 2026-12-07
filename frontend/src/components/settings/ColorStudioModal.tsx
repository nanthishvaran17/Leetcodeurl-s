import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Check, Copy, Palette, X } from 'lucide-react';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { normalizeHex } from '../../context/ThemeContext';
import { copyToClipboard } from '../../utils/clipboard';
import { triggerHaptic } from '../../utils/haptics';

interface ColorStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  value: string;
  onChange: (hex: string) => void;
  onDone?: (hex: string) => void;
  presets?: string[];
}

function hexToRgbTuple(hex: string): { r: number; g: number; b: number } {
  const safe = normalizeHex(hex) || '#4f46e5';
  const num = parseInt(safe.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const { r: r255, g: g255, b: b255 } = hexToRgbTuple(hex);
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

function hsvToHex(h: number, s: number, v: number): string {
  const sNorm = Math.max(0, Math.min(100, s)) / 100;
  const vNorm = Math.max(0, Math.min(100, v)) / 100;
  const c = vNorm * sNorm;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vNorm - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  const hSafe = ((h % 360) + 360) % 360;
  if (hSafe < 60) { r1 = c; g1 = x; b1 = 0; }
  else if (hSafe < 120) { r1 = x; g1 = c; b1 = 0; }
  else if (hSafe < 180) { r1 = 0; g1 = c; b1 = x; }
  else if (hSafe < 240) { r1 = 0; g1 = x; b1 = c; }
  else if (hSafe < 300) { r1 = x; g1 = 0; b1 = c; }
  else { r1 = c; g1 = 0; b1 = x; }

  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

const DEFAULT_STUDIO_PRESETS = [
  '#4F46E5', '#2563EB', '#06B6D4', '#10B981', '#8B5CF6',
  '#EC4899', '#F43F5E', '#F59E0B', '#0F172A', '#FFFFFF',
];

export const ColorStudioModal: React.FC<ColorStudioModalProps> = React.memo(({
  isOpen,
  onClose,
  title,
  subtitle = 'Drag spectrum or pick a studio swatch',
  value,
  onChange,
  onDone,
  presets = DEFAULT_STUDIO_PRESETS,
}) => {
  const [hsv, setHsv] = useState<{ h: number; s: number; v: number }>(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState<string>(() => (normalizeHex(value) || '#4f46e5').toUpperCase());
  const [copied, setCopied] = useState(false);

  const svAreaRef = useRef<HTMLDivElement | null>(null);
  const hueBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const norm = normalizeHex(value) || '#4f46e5';
    setHexDraft(norm.toUpperCase());
    setHsv(hexToHsv(norm));
  }, [isOpen, value]);

  const commitHsv = useCallback(
    (nextHsv: { h: number; s: number; v: number }) => {
      setHsv(nextHsv);
      const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
      setHexDraft(nextHex.toUpperCase());
      onChange(nextHex);
    },
    [onChange]
  );

  const updateSvFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svAreaRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      commitHsv({ h: hsv.h, s: x * 100, v: (1 - y) * 100 });
    },
    [hsv.h, commitHsv]
  );

  const updateHueFromPointer = useCallback(
    (clientX: number) => {
      const rect = hueBarRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      commitHsv({ h: x * 359.5, s: hsv.s, v: hsv.v });
    },
    [hsv.s, hsv.v, commitHsv]
  );

  if (!isOpen) return null;

  const currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const rgb = hexToRgbTuple(currentHex);
  const pureHueHex = hsvToHex(hsv.h, 100, 100);

  return (
    <GlobalModalBackdrop
      isOpen={isOpen}
      onClose={onClose}
      className="flex items-end sm:items-center justify-center p-0 sm:p-4 z-[9999]"
    >
      <div className="relative w-full sm:max-w-[360px] bg-white dark:bg-[#0f172a] border-t sm:border border-slate-200 dark:border-slate-700/80 rounded-t-[28px] sm:rounded-3xl p-4 sm:p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150 select-none">
        {/* Mobile grabber handle */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1" />

        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-xl border border-black/10 dark:border-white/20 shadow-sm shrink-0"
              style={{ backgroundColor: currentHex }}
            />
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-900 dark:text-white tracking-tight truncate flex items-center gap-1.5">
                <span>{title}</span>
              </h3>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
            aria-label="Close color studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2D Saturation / Brightness Gradient Canvas */}
        <div
          ref={svAreaRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.buttons !== 1 && e.pointerType === 'mouse') return;
            if (!e.currentTarget.hasPointerCapture(e.pointerId) && e.buttons === 0) return;
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          className="relative w-full h-44 rounded-2xl overflow-hidden cursor-crosshair touch-none border border-slate-200/80 dark:border-white/15 shadow-inner"
          style={{ backgroundColor: pureHueHex }}
        >
          <div className="absolute inset-0 bg-gradient-to-r from-white to-transparent pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-t from-black to-transparent pointer-events-none" />
          <div
            className="absolute w-4.5 h-4.5 -ml-[9px] -mt-[9px] rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.45),0_2px_6px_rgba(0,0,0,0.4)] pointer-events-none"
            style={{
              left: `${hsv.s}%`,
              top: `${100 - hsv.v}%`,
              backgroundColor: currentHex,
            }}
          />
        </div>

        {/* Hue Spectrum Slider */}
        <div className="space-y-1.5">
          <div
            ref={hueBarRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              updateHueFromPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId) && e.buttons === 0) return;
              updateHueFromPointer(e.clientX);
            }}
            className="relative h-4 w-full rounded-full cursor-pointer touch-none border border-black/10 dark:border-white/15 shadow-inner"
            style={{
              background:
                'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
            }}
          >
            <div
              className="absolute top-1/2 -translate-y-1/2 -ml-2.5 w-5 h-5 rounded-full bg-white border-2 border-slate-900/20 shadow-md pointer-events-none"
              style={{
                left: `${Math.max(0, Math.min(100, (hsv.h / 360) * 100))}%`,
                backgroundColor: pureHueHex,
              }}
            />
          </div>
        </div>

        {/* Curated Quick Swatches */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Studio Swatches</span>
            <span className="font-mono">
              RGB({rgb.r}, {rgb.g}, {rgb.b})
            </span>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {presets.map((sw) => {
              const isMatch = currentHex.toLowerCase() === sw.toLowerCase();
              return (
                <button
                  key={sw}
                  type="button"
                  onClick={() => {
                    const norm = normalizeHex(sw);
                    if (!norm) return;
                    setHsv(hexToHsv(norm));
                    setHexDraft(norm.toUpperCase());
                    onChange(norm);
                    triggerHaptic('selection');
                  }}
                  style={{ backgroundColor: sw }}
                  title={sw}
                  className={`h-8 rounded-xl border transition-transform cursor-pointer active:scale-95 flex items-center justify-center ${
                    isMatch
                      ? 'ring-2 ring-brand-500 ring-offset-2 dark:ring-offset-[#0f172a] border-white scale-105'
                      : 'border-slate-300/80 dark:border-white/20 hover:scale-105'
                  }`}
                >
                  {isMatch && (
                    <Check
                      className={`w-3.5 h-3.5 stroke-[3] ${
                        sw.toLowerCase() === '#ffffff' || sw.toLowerCase() === '#eef2ff' || sw.toLowerCase() === '#fde68a'
                          ? 'text-slate-900'
                          : 'text-white'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* HEX Input + Copy + Done */}
        <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center flex-1 min-w-0 bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 rounded-xl px-2.5 h-10 gap-1.5">
            <Palette className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={hexDraft}
              onChange={(e) => {
                const raw = e.target.value;
                setHexDraft(raw.toUpperCase());
                const norm = normalizeHex(raw);
                if (norm) {
                  setHsv(hexToHsv(norm));
                  onChange(norm);
                }
              }}
              maxLength={7}
              placeholder="#4F46E5"
              aria-label="Hex color code"
              className="w-full min-w-0 bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white uppercase focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                await copyToClipboard(currentHex.toUpperCase());
                setCopied(true);
                triggerHaptic('selection');
                setTimeout(() => setCopied(false), 1400);
              }}
              className="p-1 rounded-lg text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 cursor-pointer shrink-0"
              title="Copy HEX"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onDone?.(currentHex);
              onClose();
            }}
            className="h-10 px-5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black tracking-wide shadow-md shadow-brand-600/25 cursor-pointer active:scale-95 shrink-0"
          >
            Done
          </button>
        </div>
      </div>
    </GlobalModalBackdrop>
  );
});

export default ColorStudioModal;
