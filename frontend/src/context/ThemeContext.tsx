import React, { createContext, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export type Theme = 'dark' | 'light';
export type ThemeMode = 'dark' | 'light' | 'system';
export type HeroBannerTheme = 'obsidian' | 'midnight' | 'emerald' | 'frost' | 'custom';

export function normalizeHex(input?: string | null): string | null {
  if (!input) return null;
  let cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    cleaned = cleaned
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toLowerCase()}`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const safe = normalizeHex(hex) || '#0f172a';
  const num = parseInt(safe.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  t: number
): { r: number; g: number; b: number } {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return {
    r: clamp(a.r + (b.r - a.r) * t),
    g: clamp(a.g + (b.g - a.g) * t),
    b: clamp(a.b + (b.b - a.b) * t),
  };
}

function rgbToHex(rgb: { r: number; g: number; b: number }): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

export function getHexLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function buildCustomAccentPalette(hex: string): Record<string, string> {
  const base = hexToRgb(hex);
  const white = { r: 255, g: 255, b: 255 };
  const deep = { r: 9, g: 13, b: 26 };
  const fmt = (c: { r: number; g: number; b: number }) => `${c.r} ${c.g} ${c.b}`;
  return {
    '--color-brand-50': fmt(mixRgb(base, white, 0.92)),
    '--color-brand-100': fmt(mixRgb(base, white, 0.84)),
    '--color-brand-200': fmt(mixRgb(base, white, 0.68)),
    '--color-brand-300': fmt(mixRgb(base, white, 0.46)),
    '--color-brand-400': fmt(mixRgb(base, white, 0.24)),
    '--color-brand-500': fmt(base),
    '--color-brand-600': fmt(mixRgb(base, deep, 0.14)),
    '--color-brand-700': fmt(mixRgb(base, deep, 0.28)),
    '--color-brand-800': fmt(mixRgb(base, deep, 0.42)),
    '--color-brand-900': fmt(mixRgb(base, deep, 0.56)),
    '--color-brand-950': fmt(mixRgb(base, deep, 0.74)),
    '--color-brand-primary': normalizeHex(hex) || '#4f46e5',
  };
}

export interface HeroBannerPreset {
  id: HeroBannerTheme;
  label: string;
  sub: string;
  isDark: boolean;
  previewBg: string;
  previewBorder: string;
  accentHex: string;
  containerClass: string;
  containerStyle?: React.CSSProperties;
  topHairlineClass: string;
  glowPrimaryClass: string;
  glowSecondaryClass: string;
  dotPatternClass: string;
  scopePillClass: string;
  scopePillStyle?: React.CSSProperties;
  scopeDividerClass: string;
  roleBadgeClass: string;
  roleBadgeStyle?: React.CSSProperties;
  descClass: string;
  descStyle?: React.CSSProperties;
  eyebrowStyle?: React.CSSProperties;
  titleStyle?: React.CSSProperties;
  primaryBtnClass: string;
  primaryBtnStyle?: React.CSSProperties;
  secondaryBtnClass: string;
  secondaryBtnStyle?: React.CSSProperties;
  importIconClass: string;
  excelTagClass: string;
  pdfTagClass: string;
}

export const HERO_BANNER_THEMES: HeroBannerPreset[] = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    sub: 'Default Dark',
    isDark: true,
    previewBg: 'linear-gradient(135deg, #090d18 0%, #0f172a 55%, #131c36 100%)',
    previewBorder: 'rgba(148, 163, 184, 0.22)',
    accentHex: '#6366f1',
    containerClass:
      'bg-gradient-to-br from-[#090d18] via-[#0e1424] to-[#131b33] border border-white/[0.1] shadow-[0_1px_0_rgba(255,255,255,0.08)_inset,0_20px_48px_-14px_rgba(2,6,23,0.65)]',
    topHairlineClass: 'via-indigo-400/50',
    glowPrimaryClass: 'bg-indigo-500/20',
    glowSecondaryClass: 'bg-sky-500/15',
    dotPatternClass: 'bg-[radial-gradient(rgba(148,163,184,0.16)_1px,transparent_1px)]',
    scopePillClass: 'bg-white/[0.06] text-slate-200 border-white/[0.1]',
    scopeDividerClass: 'text-slate-500',
    roleBadgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30',
    descClass: 'text-slate-300/85',
    primaryBtnClass:
      'bg-gradient-to-r from-indigo-500 via-brand-500 to-blue-500 hover:from-indigo-400 hover:via-brand-400 hover:to-blue-400 text-white shadow-[0_6px_20px_-4px_rgba(99,102,241,0.5),inset_0_1px_0_rgba(255,255,255,0.22)] border border-indigo-400/35',
    secondaryBtnClass:
      'bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 border-white/[0.12] hover:border-white/[0.22] shadow-[0_2px_8px_rgba(0,0,0,0.25)]',
    importIconClass: 'text-indigo-400',
    excelTagClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25',
    pdfTagClass: 'bg-amber-500/15 text-amber-300 border-amber-400/25',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    sub: 'Indigo Dark',
    isDark: true,
    previewBg: 'linear-gradient(135deg, #0b1120 0%, #17153b 55%, #1e1b4b 100%)',
    previewBorder: 'rgba(129, 140, 248, 0.28)',
    accentHex: '#818cf8',
    containerClass:
      'bg-gradient-to-br from-[#0b1120] via-[#14173a] to-[#1e1b4b] border border-indigo-400/20 shadow-[0_1px_0_rgba(165,180,252,0.12)_inset,0_20px_48px_-14px_rgba(30,27,75,0.65)]',
    topHairlineClass: 'via-indigo-300/55',
    glowPrimaryClass: 'bg-indigo-400/25',
    glowSecondaryClass: 'bg-violet-500/20',
    dotPatternClass: 'bg-[radial-gradient(rgba(165,180,252,0.16)_1px,transparent_1px)]',
    scopePillClass: 'bg-indigo-950/70 text-indigo-100 border-indigo-400/25',
    scopeDividerClass: 'text-indigo-400/60',
    roleBadgeClass: 'bg-indigo-400/20 text-indigo-200 border-indigo-300/30',
    descClass: 'text-indigo-100/80',
    primaryBtnClass:
      'bg-gradient-to-r from-indigo-500 via-violet-500 to-blue-500 hover:from-indigo-400 hover:to-blue-400 text-white shadow-[0_6px_20px_-4px_rgba(129,140,248,0.5),inset_0_1px_0_rgba(255,255,255,0.22)] border border-indigo-300/35',
    secondaryBtnClass:
      'bg-white/[0.07] hover:bg-white/[0.13] text-indigo-50 border-indigo-300/20 hover:border-indigo-300/35 shadow-[0_2px_8px_rgba(0,0,0,0.25)]',
    importIconClass: 'text-indigo-300',
    excelTagClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25',
    pdfTagClass: 'bg-amber-500/15 text-amber-300 border-amber-400/25',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    sub: 'Matrix Dark',
    isDark: true,
    previewBg: 'linear-gradient(135deg, #051314 0%, #072221 55%, #064e3b 100%)',
    previewBorder: 'rgba(52, 211, 153, 0.28)',
    accentHex: '#10b981',
    containerClass:
      'bg-gradient-to-br from-[#061214] via-[#07201e] to-[#08382d] border border-emerald-400/20 shadow-[0_1px_0_rgba(110,231,183,0.1)_inset,0_20px_48px_-14px_rgba(6,78,59,0.55)]',
    topHairlineClass: 'via-emerald-400/50',
    glowPrimaryClass: 'bg-emerald-500/20',
    glowSecondaryClass: 'bg-teal-400/15',
    dotPatternClass: 'bg-[radial-gradient(rgba(110,231,183,0.15)_1px,transparent_1px)]',
    scopePillClass: 'bg-emerald-950/60 text-emerald-100 border-emerald-400/20',
    scopeDividerClass: 'text-emerald-400/60',
    roleBadgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    descClass: 'text-emerald-100/80',
    primaryBtnClass:
      'bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-bold shadow-[0_6px_20px_-4px_rgba(16,185,129,0.45),inset_0_1px_0_rgba(255,255,255,0.3)] border border-emerald-300/40',
    secondaryBtnClass:
      'bg-white/[0.06] hover:bg-white/[0.12] text-emerald-50 border-emerald-300/20 hover:border-emerald-300/35 shadow-[0_2px_8px_rgba(0,0,0,0.25)]',
    importIconClass: 'text-emerald-300',
    excelTagClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
    pdfTagClass: 'bg-amber-500/15 text-amber-300 border-amber-400/25',
  },
  {
    id: 'frost',
    label: 'Frost Light',
    sub: 'Airy Tint',
    isDark: false,
    previewBg: 'linear-gradient(135deg, #eef2ff 0%, #f6f8ff 55%, #e0f2fe 100%)',
    previewBorder: 'rgba(129, 140, 248, 0.35)',
    accentHex: '#4f46e5',
    containerClass:
      'bg-gradient-to-br from-[#eef2ff] via-[#f6f8ff] to-[#e0f2fe]/85 border border-indigo-200/80 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_12px_32px_-10px_rgba(79,70,229,0.14)]',
    topHairlineClass: 'via-indigo-400/50',
    glowPrimaryClass: 'bg-indigo-400/15',
    glowSecondaryClass: 'bg-sky-400/15',
    dotPatternClass: 'bg-[radial-gradient(rgba(79,70,229,0.12)_1px,transparent_1px)]',
    scopePillClass: 'bg-white/80 text-slate-700 border-indigo-200/70',
    scopeDividerClass: 'text-indigo-300',
    roleBadgeClass: 'bg-white/90 text-indigo-700 border-indigo-200/80',
    descClass: 'text-slate-600',
    primaryBtnClass:
      'bg-gradient-to-r from-indigo-600 via-brand-600 to-blue-600 hover:from-indigo-500 hover:via-brand-500 hover:to-blue-500 text-white shadow-[0_6px_18px_-4px_rgba(79,70,229,0.42),inset_0_1px_0_rgba(255,255,255,0.22)] border border-indigo-500/30',
    secondaryBtnClass:
      'bg-white/90 hover:bg-white text-slate-700 border-indigo-200/75 hover:border-indigo-300 shadow-[0_2px_6px_-1px_rgba(15,23,42,0.05)]',
    importIconClass: 'text-indigo-600',
    excelTagClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/60',
    pdfTagClass: 'bg-amber-50 text-amber-700 border-amber-200/60',
  },
];

export function buildCustomHeroPreset(
  customBgHex?: string | null,
  customTextHex?: string | null
): HeroBannerPreset {
  const safeBg = normalizeHex(customBgHex) || '#132238';
  const baseRgb = hexToRgb(safeBg);
  const bgLum = getHexLuminance(safeBg);
  const isDark = bgLum < 0.36;

  const safeText = normalizeHex(customTextHex) || (isDark ? '#ffffff' : '#0f172a');
  const textRgb = hexToRgb(safeText);
  const textMutedRgba = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, 0.78)`;
  const textSubtleBorderRgba = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, 0.22)`;
  const textPillBgRgba = isDark
    ? `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, 0.1)`
    : 'rgba(255, 255, 255, 0.85)';

  const stop1 = rgbToHex(mixRgb(baseRgb, { r: 6, g: 9, b: 18 }, isDark ? 0.36 : 0.04));
  const stop2 = safeBg;
  const stop3 = rgbToHex(
    mixRgb(baseRgb, isDark ? { r: 30, g: 41, b: 82 } : { r: 255, g: 255, b: 255 }, isDark ? 0.25 : 0.28)
  );
  const accentBtnStart = isDark
    ? rgbToHex(mixRgb(baseRgb, { r: 255, g: 255, b: 255 }, 0.32))
    : rgbToHex(mixRgb(baseRgb, { r: 15, g: 23, b: 42 }, 0.65));
  const accentBtnEnd = isDark
    ? rgbToHex(mixRgb(baseRgb, { r: 99, g: 102, b: 241 }, 0.45))
    : rgbToHex(mixRgb(baseRgb, { r: 79, g: 70, b: 229 }, 0.55));
  const btnTextDark = isDark && getHexLuminance(accentBtnStart) > 0.48;

  return {
    id: 'custom',
    label: 'Custom',
    sub: safeBg.toUpperCase(),
    isDark,
    previewBg: `linear-gradient(135deg, ${stop1} 0%, ${stop2} 55%, ${stop3} 100%)`,
    previewBorder: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(15,23,42,0.16)',
    accentHex: safeBg,
    containerClass: isDark
      ? 'border shadow-[0_1px_0_rgba(255,255,255,0.08)_inset,0_20px_48px_-14px_rgba(2,6,23,0.65)]'
      : 'border shadow-[0_1px_0_rgba(255,255,255,0.85)_inset,0_12px_32px_-10px_rgba(15,23,42,0.12)]',
    containerStyle: {
      background: `linear-gradient(135deg, ${stop1} 0%, ${stop2} 55%, ${stop3} 100%)`,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)',
    },
    topHairlineClass: isDark ? 'via-white/30' : 'via-slate-400/35',
    glowPrimaryClass: isDark ? 'bg-white/10' : 'bg-white/40',
    glowSecondaryClass: isDark ? 'bg-white/[0.06]' : 'bg-white/30',
    dotPatternClass: isDark
      ? 'bg-[radial-gradient(rgba(255,255,255,0.14)_1px,transparent_1px)]'
      : 'bg-[radial-gradient(rgba(15,23,42,0.12)_1px,transparent_1px)]',
    scopePillClass: 'border',
    scopePillStyle: {
      backgroundColor: textPillBgRgba,
      color: safeText,
      borderColor: textSubtleBorderRgba,
    },
    scopeDividerClass: isDark ? 'text-white/45' : 'text-slate-400',
    roleBadgeClass: 'border',
    roleBadgeStyle: {
      backgroundColor: textPillBgRgba,
      color: safeText,
      borderColor: textSubtleBorderRgba,
    },
    descClass: '',
    descStyle: { color: textMutedRgba },
    eyebrowStyle: { color: textMutedRgba },
    titleStyle: { color: safeText },
    primaryBtnClass: btnTextDark
      ? 'text-slate-950 font-bold border border-white/40 shadow-[0_6px_18px_-4px_rgba(0,0,0,0.35)]'
      : 'text-white font-semibold border border-white/25 shadow-[0_6px_18px_-4px_rgba(0,0,0,0.35)]',
    primaryBtnStyle: {
      background: `linear-gradient(135deg, ${accentBtnStart} 0%, ${accentBtnEnd} 100%)`,
    },
    secondaryBtnClass: 'border transition-all',
    secondaryBtnStyle: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.9)',
      color: safeText,
      borderColor: textSubtleBorderRgba,
    },
    importIconClass: isDark ? 'text-white' : 'text-slate-800',
    excelTagClass: isDark
      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
      : 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
    pdfTagClass: isDark
      ? 'bg-amber-500/20 text-amber-200 border-amber-400/30'
      : 'bg-amber-50 text-amber-700 border-amber-200/70',
  };
}

export function getHeroBannerPreset(
  id?: string | null,
  customBgHex?: string | null,
  customTextHex?: string | null
): HeroBannerPreset {
  if (id === 'custom') {
    return buildCustomHeroPreset(customBgHex, customTextHex);
  }
  return HERO_BANNER_THEMES.find((p) => p.id === id) || HERO_BANNER_THEMES[0];
}

export type ThemeTransitionOrigin =
  | { x: number; y: number }
  | { clientX: number; clientY: number };

interface ThemeContextType {
  theme: Theme;
  themeMode: ThemeMode;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  setTheme: (theme: Theme, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  setSystemTheme: (origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  accentColor: string;
  setAccentColor: (color: string, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  customAccentHex: string;
  setCustomAccentHex: (hex: string, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  heroTheme: HeroBannerTheme;
  setHeroTheme: (heroTheme: HeroBannerTheme, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  heroCustomColor: string;
  setHeroCustomColor: (hex: string, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
  heroCustomTextColor: string;
  setHeroCustomTextColor: (hex: string, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => void;
}

const ACCENT_PALETTES: Record<string, Record<string, string>> = {
  indigo: {
    '--color-brand-50': '238 242 255',
    '--color-brand-100': '224 231 255',
    '--color-brand-200': '199 210 254',
    '--color-brand-300': '165 180 252',
    '--color-brand-400': '129 140 248',
    '--color-brand-500': '99 102 241',
    '--color-brand-600': '79 70 229',
    '--color-brand-700': '67 56 202',
    '--color-brand-800': '55 48 163',
    '--color-brand-900': '49 46 129',
    '--color-brand-950': '30 27 75',
    '--color-brand-primary': '#4f46e5',
  },
  cyan: {
    '--color-brand-50': '236 254 255',
    '--color-brand-100': '207 250 254',
    '--color-brand-200': '165 243 252',
    '--color-brand-300': '103 232 249',
    '--color-brand-400': '34 211 238',
    '--color-brand-500': '6 182 212',
    '--color-brand-600': '8 145 178',
    '--color-brand-700': '14 116 144',
    '--color-brand-800': '21 94 117',
    '--color-brand-900': '22 78 99',
    '--color-brand-950': '8 51 68',
    '--color-brand-primary': '#0891b2',
  },
  emerald: {
    '--color-brand-50': '236 253 245',
    '--color-brand-100': '209 250 229',
    '--color-brand-200': '167 243 208',
    '--color-brand-300': '110 231 183',
    '--color-brand-400': '52 211 153',
    '--color-brand-500': '16 185 129',
    '--color-brand-600': '5 150 105',
    '--color-brand-700': '4 120 87',
    '--color-brand-800': '6 95 70',
    '--color-brand-900': '6 78 59',
    '--color-brand-950': '2 44 34',
    '--color-brand-primary': '#059669',
  },
  violet: {
    '--color-brand-50': '245 243 255',
    '--color-brand-100': '237 233 254',
    '--color-brand-200': '221 214 254',
    '--color-brand-300': '196 181 253',
    '--color-brand-400': '167 139 250',
    '--color-brand-500': '139 92 246',
    '--color-brand-600': '124 58 237',
    '--color-brand-700': '109 40 217',
    '--color-brand-800': '91 33 182',
    '--color-brand-900': '76 29 149',
    '--color-brand-950': '46 16 101',
    '--color-brand-primary': '#7c3aed',
  },
  amber: {
    '--color-brand-50': '255 251 235',
    '--color-brand-100': '254 243 199',
    '--color-brand-200': '253 230 138',
    '--color-brand-300': '252 211 77',
    '--color-brand-400': '251 191 36',
    '--color-brand-500': '245 158 11',
    '--color-brand-600': '217 119 6',
    '--color-brand-700': '180 83 9',
    '--color-brand-800': '146 64 14',
    '--color-brand-900': '120 53 15',
    '--color-brand-950': '69 26 3',
    '--color-brand-primary': '#d97706',
  },
  rose: {
    '--color-brand-50': '255 241 242',
    '--color-brand-100': '255 228 230',
    '--color-brand-200': '254 205 211',
    '--color-brand-300': '253 164 175',
    '--color-brand-400': '251 113 133',
    '--color-brand-500': '244 63 94',
    '--color-brand-600': '225 29 72',
    '--color-brand-700': '190 18 60',
    '--color-brand-800': '159 18 57',
    '--color-brand-900': '136 19 55',
    '--color-brand-950': '76 5 25',
    '--color-brand-primary': '#e11d48',
  },
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function getInitialThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const explicitMode = localStorage.getItem('nec_theme_mode');
    if (explicitMode === 'dark' || explicitMode === 'light' || explicitMode === 'system') {
      return explicitMode;
    }
    const saved = localStorage.getItem('theme') as Theme | null;
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
    return 'system';
  } catch (_) {
    return 'dark';
  }
}

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const mode = getInitialThemeMode();
    if (mode === 'dark' || mode === 'light') {
      return mode;
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  } catch (_) {
    return 'dark';
  }
}

function getInitialAccentColor(): string {
  if (typeof window === 'undefined') return 'indigo';
  try {
    const saved = localStorage.getItem('nec_accent_color') || 'indigo';
    if (saved === 'custom') return 'custom';
    return ACCENT_PALETTES[saved] ? saved : 'indigo';
  } catch (_) {
    return 'indigo';
  }
}

function getInitialCustomAccentHex(): string {
  if (typeof window === 'undefined') return '#3b82f6';
  try {
    return normalizeHex(localStorage.getItem('nec_accent_custom_color')) || '#3b82f6';
  } catch (_) {
    return '#3b82f6';
  }
}

function getInitialHeroTheme(): HeroBannerTheme {
  if (typeof window === 'undefined') return 'obsidian';
  try {
    const saved = localStorage.getItem('nec_hero_theme') as HeroBannerTheme | null;
    if (saved === 'custom') return 'custom';
    if (saved && HERO_BANNER_THEMES.some((t) => t.id === saved)) {
      return saved;
    }
    return 'obsidian';
  } catch (_) {
    return 'obsidian';
  }
}

function getInitialHeroCustomColor(): string {
  if (typeof window === 'undefined') return '#132238';
  try {
    return normalizeHex(localStorage.getItem('nec_hero_custom_color')) || '#132238';
  } catch (_) {
    return '#132238';
  }
}

function getInitialHeroCustomTextColor(): string {
  if (typeof window === 'undefined') return '#ffffff';
  try {
    return normalizeHex(localStorage.getItem('nec_hero_custom_text')) || '#ffffff';
  } catch (_) {
    return '#ffffff';
  }
}

let themeSwitchOuterTimer: number | null = null;
let themeSwitchInnerTimer: number | null = null;

function withInstantPaint(fn: () => void) {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const root = window.document.documentElement;
  root.classList.add('theme-switching');
  fn();
  if (themeSwitchOuterTimer !== null) {
    window.cancelAnimationFrame(themeSwitchOuterTimer);
    themeSwitchOuterTimer = null;
  }
  if (themeSwitchInnerTimer !== null) {
    window.cancelAnimationFrame(themeSwitchInnerTimer);
    themeSwitchInnerTimer = null;
  }
  // Keep html.theme-switching active across the entire paint frame, then remove on the following frame
  themeSwitchOuterTimer = window.requestAnimationFrame(() => {
    themeSwitchOuterTimer = null;
    themeSwitchInnerTimer = window.requestAnimationFrame(() => {
      root.classList.remove('theme-switching');
      themeSwitchInnerTimer = null;
    });
  });
}

const BRAND_CSS_VARS = [
  '--color-brand-50',
  '--color-brand-100',
  '--color-brand-200',
  '--color-brand-300',
  '--color-brand-400',
  '--color-brand-500',
  '--color-brand-600',
  '--color-brand-700',
  '--color-brand-800',
  '--color-brand-900',
  '--color-brand-950',
  '--color-brand-primary',
  '--color-primary',
] as const;

function resolveOrigin(
  origin?: ThemeTransitionOrigin,
  fallbackPt?: { x: number; y: number } | null
): { x: number; y: number } {
  if (origin) {
    if ('x' in origin && typeof origin.x === 'number' && typeof origin.y === 'number') {
      return { x: origin.x, y: origin.y };
    }
    if ('clientX' in origin && typeof origin.clientX === 'number' && typeof origin.clientY === 'number') {
      return { x: origin.clientX, y: origin.clientY };
    }
  }
  if (fallbackPt) return fallbackPt;
  if (typeof window !== 'undefined') {
    return { x: Math.round(window.innerWidth * 0.5), y: Math.round(window.innerHeight * 0.2) };
  }
  return { x: 0, y: 0 };
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeMode, setThemeMode] = useState<ThemeMode>(getInitialThemeMode);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [accentColor, setAccentColor] = useState<string>(getInitialAccentColor);
  const [customAccentHex, setCustomAccentHexState] = useState<string>(getInitialCustomAccentHex);
  const [heroTheme, setHeroThemeState] = useState<HeroBannerTheme>(getInitialHeroTheme);
  const [heroCustomColor, setHeroCustomColorState] = useState<string>(getInitialHeroCustomColor);
  const [heroCustomTextColor, setHeroCustomTextColorState] = useState<string>(getInitialHeroCustomTextColor);

  const lastAppliedThemeRef = useRef<Theme | null>(null);
  const lastAppliedAccentKeyRef = useRef<string | null>(null);
  const customAccentHexRef = useRef<string>(customAccentHex);
  customAccentHexRef.current = customAccentHex;
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const activeViewTransitionRef = useRef<any>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const capturePointer = (e: PointerEvent) => {
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        lastPointerRef.current = { x: e.clientX, y: e.clientY };
      }
    };
    window.addEventListener('pointerdown', capturePointer, { capture: true, passive: true });
    return () => window.removeEventListener('pointerdown', capturePointer, { capture: true });
  }, []);

  // Telegram/Blinkit-style fluid GPU circular reveal transition without main-thread flushSync freezes
  const runInstantSwitch = useCallback((
    applyDomFn: () => void,
    commitStateFn: () => void,
    origin?: ThemeTransitionOrigin,
    skipTransition?: boolean
  ) => {
    if (typeof window === 'undefined') {
      commitStateFn();
      return;
    }

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startVT = (document as any).startViewTransition;

    if (skipTransition || prefersReducedMotion || typeof startVT !== 'function') {
      withInstantPaint(() => {
        applyDomFn();
        commitStateFn();
      });
      return;
    }

    // Cancel any in-flight reveal cleanly so rapid taps respond immediately
    if (activeViewTransitionRef.current) {
      try {
        activeViewTransitionRef.current.skipTransition?.();
      } catch (_) {}
      activeViewTransitionRef.current = null;
    }

    const pt = resolveOrigin(origin, lastPointerRef.current);
    const endRadius = Math.hypot(
      Math.max(pt.x, window.innerWidth - pt.x),
      Math.max(pt.y, window.innerHeight - pt.y)
    );

    const root = window.document.documentElement;
    root.classList.add('theme-switching');
    const safetyTimer = window.setTimeout(() => {
      activeViewTransitionRef.current = null;
      root.classList.remove('theme-switching');
    }, 650);

    try {
      const transition = startVT.call(document, () => {
        applyDomFn();
      });
      activeViewTransitionRef.current = transition;

      startTransition(() => {
        commitStateFn();
      });

      transition.ready
        .then(() => {
          root.animate(
            {
              clipPath: [
                `circle(0px at ${pt.x}px ${pt.y}px)`,
                `circle(${endRadius}px at ${pt.x}px ${pt.y}px)`,
              ],
            },
            {
              duration: 420,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            }
          );
        })
        .catch(() => {});

      transition.finished
        .catch(() => {})
        .finally(() => {
          window.clearTimeout(safetyTimer);
          if (activeViewTransitionRef.current === transition) {
            activeViewTransitionRef.current = null;
          }
          root.classList.remove('theme-switching');
        });
    } catch (_) {
      window.clearTimeout(safetyTimer);
      activeViewTransitionRef.current = null;
      withInstantPaint(() => {
        applyDomFn();
        commitStateFn();
      });
    }
  }, []);

  // Synchronous DOM applier for instant zero-delay theme & accent switching
  const applyThemeToDOM = useCallback((newTheme: Theme) => {
    if (typeof window === 'undefined' || lastAppliedThemeRef.current === newTheme) return;
    lastAppliedThemeRef.current = newTheme;
    const root = window.document.documentElement;
    const body = window.document.body;

    if (newTheme === 'dark') {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
      if (body) body.classList.add('dark');
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
      if (body) body.classList.remove('dark');
    }

    const themeColor = newTheme === 'dark' ? '#060813' : '#f8fafc';
    const metaTags = document.querySelectorAll('meta[name="theme-color"]');
    metaTags.forEach((metaTag) => {
      metaTag.setAttribute('content', themeColor);
    });
    const appleStatusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (appleStatusMeta) {
      appleStatusMeta.setAttribute('content', newTheme === 'dark' ? 'black' : 'default');
    }
    try {
      const nativeThemeBridge = (window as any).NecNativeTheme;
      if (nativeThemeBridge && typeof nativeThemeBridge.setDarkMode === 'function') {
        nativeThemeBridge.setDarkMode(newTheme === 'dark');
      }
    } catch (_) {}
  }, []);

  const applyAccentToDOM = useCallback((color: string, customHexOverride?: string) => {
    if (typeof window === 'undefined') return;
    const isCustom = color === 'custom';
    const safeColor = isCustom ? 'custom' : (ACCENT_PALETTES[color] ? color : 'indigo');
    const resolvedHex = isCustom ? (customHexOverride || customAccentHexRef.current) : '';
    const cacheKey = `${safeColor}:${resolvedHex}`;
    if (lastAppliedAccentKeyRef.current === cacheKey) return;
    lastAppliedAccentKeyRef.current = cacheKey;

    const root = window.document.documentElement;
    const body = window.document.body;
    // Ensure body never holds a stale data-accent that overrides html's CSS variables
    if (body && body.hasAttribute('data-accent')) {
      body.removeAttribute('data-accent');
    }
    root.setAttribute('data-accent', safeColor);

    if (isCustom) {
      const palette = buildCustomAccentPalette(resolvedHex);
      Object.entries(palette).forEach(([cssVar, val]) => {
        root.style.setProperty(cssVar, val);
      });
      root.style.setProperty('--color-primary', palette['--color-brand-primary']);
    } else {
      // Built-in presets are defined in CSS via [data-accent="..."]; clear any custom inline overrides
      for (let i = 0; i < BRAND_CSS_VARS.length; i++) {
        root.style.removeProperty(BRAND_CSS_VARS[i]);
      }
    }
  }, []);

  // Apply synchronously on mount / state sync without duplicating work already done in click handlers
  useLayoutEffect(() => {
    applyThemeToDOM(theme);
    try {
      localStorage.setItem('theme', theme);
    } catch (_) {}

    if (accentColor) {
      applyAccentToDOM(accentColor, customAccentHex);
      try {
        localStorage.setItem('nec_accent_color', accentColor);
        localStorage.setItem('nec_accent_custom_color', customAccentHex);
      } catch (_) {}
    }
  }, [theme, accentColor, customAccentHex, applyThemeToDOM, applyAccentToDOM]);

  const themeRef = useRef<Theme>(theme);
  themeRef.current = theme;
  const themeModeRef = useRef<ThemeMode>(themeMode);
  themeModeRef.current = themeMode;
  const accentColorRef = useRef<string>(accentColor);
  accentColorRef.current = accentColor;
  const heroThemeRef = useRef<HeroBannerTheme>(heroTheme);
  heroThemeRef.current = heroTheme;
  const heroCustomColorRef = useRef<string>(heroCustomColor);
  heroCustomColorRef.current = heroCustomColor;
  const heroCustomTextColorRef = useRef<string>(heroCustomTextColor);
  heroCustomTextColorRef.current = heroCustomTextColor;

  // Listen to mobile system dark mode preference changes ONLY when user explicitly chose 'system' mode
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      if (themeModeRef.current !== 'system') return;
      const nextTheme: Theme = e.matches ? 'dark' : 'light';
      withInstantPaint(() => applyThemeToDOM(nextTheme));
      setTheme(nextTheme);
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleSystemThemeChange);
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
    } else if ((mediaQuery as any).addListener) {
      (mediaQuery as any).addListener(handleSystemThemeChange);
      return () => (mediaQuery as any).removeListener(handleSystemThemeChange);
    }
  }, [applyThemeToDOM]);

  const markLocalAppearanceUpdated = useCallback(() => {
    try {
      localStorage.setItem('nec_appearance_updated_at', String(Date.now()));
    } catch (_) {}
  }, []);

  const toggleTheme = useCallback((origin?: ThemeTransitionOrigin) => {
    const next: Theme = themeRef.current === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('theme', next);
      localStorage.setItem('nec_theme_mode', next);
      localStorage.setItem('theme_user_set', 'true');
    } catch (_) {}
    markLocalAppearanceUpdated();
    runInstantSwitch(
      () => applyThemeToDOM(next),
      () => {
        setThemeMode(next);
        setTheme(next);
      },
      origin,
      false
    );
  }, [applyThemeToDOM, markLocalAppearanceUpdated, runInstantSwitch]);

  const handleSetTheme = useCallback((newTheme: Theme, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => {
    try {
      localStorage.setItem('theme', newTheme);
      localStorage.setItem('nec_theme_mode', newTheme);
      localStorage.setItem('theme_user_set', 'true');
    } catch (_) {}
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (themeModeRef.current === newTheme && themeRef.current === newTheme) {
      applyThemeToDOM(newTheme);
      return;
    }
    runInstantSwitch(
      () => applyThemeToDOM(newTheme),
      () => {
        setThemeMode(newTheme);
        setTheme(newTheme);
      },
      origin,
      skipTransition
    );
  }, [applyThemeToDOM, markLocalAppearanceUpdated, runInstantSwitch]);

  const handleSetSystemTheme = useCallback((origin?: ThemeTransitionOrigin, skipTransition?: boolean) => {
    let sysTheme: Theme = 'dark';
    if (typeof window !== 'undefined' && window.matchMedia) {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
        sysTheme = 'dark';
      } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
        sysTheme = 'light';
      }
    }
    try {
      localStorage.setItem('nec_theme_mode', 'system');
      localStorage.setItem('theme_user_set', 'true');
      localStorage.setItem('theme', sysTheme);
    } catch (_) {}
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (themeModeRef.current === 'system' && themeRef.current === sysTheme) {
      applyThemeToDOM(sysTheme);
      return;
    }
    runInstantSwitch(
      () => applyThemeToDOM(sysTheme),
      () => {
        setThemeMode('system');
        setTheme(sysTheme);
      },
      origin,
      skipTransition
    );
  }, [applyThemeToDOM, markLocalAppearanceUpdated, runInstantSwitch]);

  const handleSetAccentColor = useCallback((color: string, origin?: ThemeTransitionOrigin, skipTransition?: boolean) => {
    const safeColor = color === 'custom' ? 'custom' : (ACCENT_PALETTES[color] ? color : 'indigo');
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_accent_color', safeColor);
      } catch (_) {}
    }
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (accentColorRef.current === safeColor) {
      applyAccentToDOM(safeColor);
      return;
    }
    runInstantSwitch(
      () => applyAccentToDOM(safeColor),
      () => {
        setAccentColor(safeColor);
      },
      origin,
      skipTransition
    );
  }, [applyAccentToDOM, markLocalAppearanceUpdated, runInstantSwitch]);

  const handleSetCustomAccentHex = useCallback((
    hex: string,
    _origin?: ThemeTransitionOrigin,
    skipTransition?: boolean
  ) => {
    const safeHex = normalizeHex(hex);
    if (!safeHex) return;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_accent_custom_color', safeHex);
        localStorage.setItem('nec_accent_color', 'custom');
      } catch (_) {}
    }
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (accentColorRef.current === 'custom' && customAccentHexRef.current === safeHex) {
      applyAccentToDOM('custom', safeHex);
      return;
    }
    withInstantPaint(() => {
      applyAccentToDOM('custom', safeHex);
      setCustomAccentHexState(safeHex);
      setAccentColor('custom');
    });
  }, [applyAccentToDOM, markLocalAppearanceUpdated]);

  const handleSetHeroTheme = useCallback((nextHero: HeroBannerTheme, _origin?: ThemeTransitionOrigin, skipTransition?: boolean) => {
    const safeHero: HeroBannerTheme =
      nextHero === 'custom' || HERO_BANNER_THEMES.some((t) => t.id === nextHero)
        ? nextHero
        : 'obsidian';
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_hero_theme', safeHero);
      } catch (_) {}
    }
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (heroThemeRef.current === safeHero) return;
    setHeroThemeState(safeHero);
  }, [markLocalAppearanceUpdated]);

  const handleSetHeroCustomColor = useCallback((
    hex: string,
    _origin?: ThemeTransitionOrigin,
    skipTransition?: boolean
  ) => {
    const safeHex = normalizeHex(hex);
    if (!safeHex) return;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_hero_custom_color', safeHex);
        localStorage.setItem('nec_hero_theme', 'custom');
      } catch (_) {}
    }
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (heroThemeRef.current === 'custom' && heroCustomColorRef.current === safeHex) return;
    setHeroCustomColorState(safeHex);
    setHeroThemeState('custom');
  }, [markLocalAppearanceUpdated]);

  const handleSetHeroCustomTextColor = useCallback((
    hex: string,
    _origin?: ThemeTransitionOrigin,
    skipTransition?: boolean
  ) => {
    const safeHex = normalizeHex(hex);
    if (!safeHex) return;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_hero_custom_text', safeHex);
        localStorage.setItem('nec_hero_theme', 'custom');
      } catch (_) {}
    }
    if (!skipTransition) {
      markLocalAppearanceUpdated();
    }
    if (heroThemeRef.current === 'custom' && heroCustomTextColorRef.current === safeHex) return;
    setHeroCustomTextColorState(safeHex);
    setHeroThemeState('custom');
  }, [markLocalAppearanceUpdated]);

  const contextValue = useMemo<ThemeContextType>(
    () => ({
      theme,
      themeMode,
      toggleTheme,
      setTheme: handleSetTheme,
      setSystemTheme: handleSetSystemTheme,
      accentColor,
      setAccentColor: handleSetAccentColor,
      customAccentHex,
      setCustomAccentHex: handleSetCustomAccentHex,
      heroTheme,
      setHeroTheme: handleSetHeroTheme,
      heroCustomColor,
      setHeroCustomColor: handleSetHeroCustomColor,
      heroCustomTextColor,
      setHeroCustomTextColor: handleSetHeroCustomTextColor,
    }),
    [
      theme,
      themeMode,
      toggleTheme,
      handleSetTheme,
      handleSetSystemTheme,
      accentColor,
      handleSetAccentColor,
      customAccentHex,
      handleSetCustomAccentHex,
      heroTheme,
      handleSetHeroTheme,
      heroCustomColor,
      handleSetHeroCustomColor,
      heroCustomTextColor,
      handleSetHeroCustomTextColor,
    ]
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
};
