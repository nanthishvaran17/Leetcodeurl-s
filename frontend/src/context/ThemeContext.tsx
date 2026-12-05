import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';

export type Theme = 'dark' | 'light';
export type ThemeMode = 'dark' | 'light' | 'system';

interface ThemeContextType {
  theme: Theme;
  themeMode: ThemeMode;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
  setSystemTheme: () => void;
  accentColor: string;
  setAccentColor: (color: string) => void;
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
  if (typeof window === 'undefined') return 'system';
  try {
    const saved = localStorage.getItem('theme') as Theme;
    const userSet = localStorage.getItem('theme_user_set');
    if (userSet && (saved === 'dark' || saved === 'light')) {
      return saved;
    }
    return 'system';
  } catch (_) {
    return 'system';
  }
}

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = localStorage.getItem('theme') as Theme;
    const userSet = localStorage.getItem('theme_user_set');
    if (userSet && (saved === 'dark' || saved === 'light')) {
      return saved;
    }
    // If not manually locked by user, check device system dark mode preference
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return saved === 'light' ? 'light' : 'dark';
  } catch (_) {
    return 'dark';
  }
}

function getInitialAccentColor(): string {
  if (typeof window === 'undefined') return 'indigo';
  try {
    const saved = localStorage.getItem('nec_accent_color') || 'indigo';
    return ACCENT_PALETTES[saved] ? saved : 'indigo';
  } catch (_) {
    return 'indigo';
  }
}

let themeSwitchTimer: number | null = null;

function withInstantPaint(fn: () => void) {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const root = window.document.documentElement;
  root.classList.add('theme-switching');
  fn();
  // Force synchronous style recalculation while transitions are paused, then re-enable next frame
  void root.offsetHeight;
  if (themeSwitchTimer !== null) {
    window.cancelAnimationFrame(themeSwitchTimer);
  }
  themeSwitchTimer = window.requestAnimationFrame(() => {
    root.classList.remove('theme-switching');
    themeSwitchTimer = null;
  });
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeMode, setThemeMode] = useState<ThemeMode>(getInitialThemeMode);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [accentColor, setAccentColor] = useState<string>(getInitialAccentColor);

  // Synchronous DOM applier for instant zero-delay theme & accent switching
  const applyThemeToDOM = (newTheme: Theme) => {
    if (typeof window === 'undefined') return;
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

    try {
      const themeColor = newTheme === 'dark' ? '#060813' : '#f8fafc';
      const metaTags = document.querySelectorAll('meta[name="theme-color"]');
      if (metaTags.length > 0) {
        metaTags.forEach(tag => tag.setAttribute('content', themeColor));
      }
    } catch (_) {}
  };

  const applyAccentToDOM = (color: string) => {
    if (typeof window === 'undefined') return;
    const safeColor = ACCENT_PALETTES[color] ? color : 'indigo';
    const root = window.document.documentElement;
    const body = window.document.body;
    root.setAttribute('data-accent', safeColor);
    if (body) body.setAttribute('data-accent', safeColor);

    const palette = ACCENT_PALETTES[safeColor];
    Object.entries(palette).forEach(([cssVar, val]) => {
      root.style.setProperty(cssVar, val);
    });
    root.style.setProperty('--color-primary', palette['--color-brand-primary']);
  };

  // Apply synchronously before paint so initial render & updates never flicker
  useLayoutEffect(() => {
    applyThemeToDOM(theme);
    try {
      localStorage.setItem('theme', theme);
    } catch (_) {}

    if (accentColor) {
      applyAccentToDOM(accentColor);
      try {
        localStorage.setItem('nec_accent_color', accentColor);
      } catch (_) {}
    }
  }, [theme, accentColor]);

  // Listen to mobile system dark mode preference changes in real-time
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      // Automatically adapt to phone system settings if user hasn't locked theme
      const isUserLocked = localStorage.getItem('theme_user_set');
      if (!isUserLocked) {
        const nextTheme: Theme = e.matches ? 'dark' : 'light';
        withInstantPaint(() => applyThemeToDOM(nextTheme));
        setThemeMode('system');
        setTheme(nextTheme);
      }
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleSystemThemeChange);
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
    } else if ((mediaQuery as any).addListener) {
      (mediaQuery as any).addListener(handleSystemThemeChange);
      return () => (mediaQuery as any).removeListener(handleSystemThemeChange);
    }
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    withInstantPaint(() => applyThemeToDOM(next));
    setThemeMode(next);
    setTheme(next);
    try {
      localStorage.setItem('theme', next);
      localStorage.setItem('theme_user_set', 'true');
    } catch (_) {}
  };

  const handleSetTheme = (newTheme: Theme) => {
    withInstantPaint(() => applyThemeToDOM(newTheme));
    setThemeMode(newTheme);
    setTheme(newTheme);
    try {
      localStorage.setItem('theme', newTheme);
      localStorage.setItem('theme_user_set', 'true');
    } catch (_) {}
  };

  const handleSetSystemTheme = () => {
    try {
      localStorage.removeItem('theme_user_set');
    } catch (_) {}
    const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const sysTheme: Theme = isDark ? 'dark' : 'light';
    withInstantPaint(() => applyThemeToDOM(sysTheme));
    setThemeMode('system');
    setTheme(sysTheme);
    try {
      localStorage.setItem('theme', sysTheme);
    } catch (_) {}
  };

  const handleSetAccentColor = (color: string) => {
    const safeColor = ACCENT_PALETTES[color] ? color : 'indigo';
    withInstantPaint(() => applyAccentToDOM(safeColor));
    setAccentColor(safeColor);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nec_accent_color', safeColor);
      } catch (_) {}
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, themeMode, toggleTheme, setTheme: handleSetTheme, setSystemTheme: handleSetSystemTheme, accentColor, setAccentColor: handleSetAccentColor }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
};
