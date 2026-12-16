/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          50: 'rgb(var(--color-brand-50, 239 246 255) / <alpha-value>)',
          100: 'rgb(var(--color-brand-100, 219 234 254) / <alpha-value>)',
          200: 'rgb(var(--color-brand-200, 191 219 254) / <alpha-value>)',
          300: 'rgb(var(--color-brand-300, 147 197 253) / <alpha-value>)',
          400: 'rgb(var(--color-brand-400, 96 165 250) / <alpha-value>)',
          500: 'rgb(var(--color-brand-500, 59 130 246) / <alpha-value>)',
          600: 'rgb(var(--color-brand-600, 29 78 216) / <alpha-value>)',
          700: 'rgb(var(--color-brand-700, 30 64 175) / <alpha-value>)',
          800: 'rgb(var(--color-brand-800, 30 58 138) / <alpha-value>)',
          900: 'rgb(var(--color-brand-900, 23 37 84) / <alpha-value>)',
          950: 'rgb(var(--color-brand-950, 15 23 42) / <alpha-value>)',
        },
        navy: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#334155',
          800: '#1e293b',
          850: '#111827', // Deep slate navy surface
          900: '#0b0f19', // 2026 Deep OLED Surface
          950: '#070a12', // 2026 True Dark Void Background
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'Fira Code', 'Consolas', 'monospace'],
      },
      boxShadow: {
        'glass': '0 1px 3px 0 rgba(15, 23, 42, 0.08), 0 1px 2px -1px rgba(15, 23, 42, 0.05)',
        'glass-dark': '0 2px 6px 0 rgba(0, 0, 0, 0.35)',
        'glow-indigo': '0 1px 3px 0 rgba(29, 78, 216, 0.25)',
        'glow-emerald': '0 1px 3px 0 rgba(4, 120, 87, 0.25)',
        'glow-rose': '0 1px 3px 0 rgba(185, 28, 28, 0.25)',
        'subtle': '0 1px 3px 0 rgba(15, 23, 42, 0.06), 0 1px 2px -1px rgba(15, 23, 42, 0.04)',
      },
      keyframes: {
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'pulse-subtle': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
        'float-slow': {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-4px)' },
        }
      },
      animation: {
        'shimmer': 'shimmer 2s infinite',
        'pulse-subtle': 'pulse-subtle 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'float': 'float-slow 4s ease-in-out infinite',
      }
    },
  },
  plugins: [],
};

export default config;
