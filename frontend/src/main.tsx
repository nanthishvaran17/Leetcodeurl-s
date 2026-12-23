import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { ThemeProvider } from './context/ThemeContext'
import { AuthProvider } from './context/AuthContext'
import { NotificationProvider, useNotification } from './context/NotificationContext'
const loadNotificationCenter = () => import('./components/NotificationCenter').then(m => ({ default: m.NotificationCenter }))
const LazyNotificationCenter = React.lazy(loadNotificationCenter)

const ConditionalNotificationCenter: React.FC = () => {
  const { toasts, confirmDialogState } = useNotification()
  if ((!toasts || toasts.length === 0) && !confirmDialogState?.isOpen) return null
  return (
    <React.Suspense fallback={null}>
      <LazyNotificationCenter />
    </React.Suspense>
  )
}
import { GlobalDataProvider } from './context/GlobalDataContext'
import { FilterProvider } from './context/FilterContext'
import { GlobalNotificationProvider } from './context/GlobalNotificationContext'
import { GlobalWebSocketProvider } from './context/GlobalWebSocketProvider'
import { KeyboardShortcutsProvider } from './context/KeyboardContext'
import { DepartmentProvider } from './contexts/DepartmentContext'
import './index.css'

import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './lib/react-query'

import { startSafeHeartbeat } from './services/heartbeat'

// Safe Cold-Start Mitigation & Health Heartbeat
// On Web, skip initial ping because index.html just hit the origin; keep periodic interval active.
if (typeof window !== 'undefined') {
  const isNative = Boolean((window as any).Capacitor?.isNativePlatform?.());
  const win = window as any;
  if (win && typeof win['requestIdleCallback'] === 'function') {
    win['requestIdleCallback'](() => startSafeHeartbeat(!isNative), { timeout: 3000 });
  } else {
    setTimeout(() => startSafeHeartbeat(!isNative), 600);
  }
}

if (typeof window !== 'undefined') {
  try {
    const p = window.location.pathname || '/';
    const h = window.location.hash || '';
    const isAdminOrVerify = p.startsWith('/admin') || p.startsWith('/verify') || h.includes('dev-studio');
    const hasToken = Boolean(localStorage.getItem('token'));
    if (!hasToken && !isAdminOrVerify) {
      void import('./pages/LoginPage');
    } else if (hasToken && !isAdminOrVerify) {
      // Preload core authenticated shell & role landing page in parallel with stylesheet load (zero waterfall)
      void import('./components/Navbar');
      void import('./components/Sidebar');
      try {
        const rawUser = localStorage.getItem('user');
        const parsed = rawUser ? JSON.parse(rawUser) : null;
        const roleClean = String(parsed?.role || '').trim().toLowerCase();
        if (['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean)) {
          void import('./pages/FacultyActionCenter');
          void import('./pages/StaffDashboardView');
        } else if (roleClean === 'student') {
          void import('./pages/StudentDashboardView');
        } else {
          void import('./pages/DashboardPage');
        }
      } catch {
        void import('./pages/DashboardPage');
      }
    }
  } catch { }
}

// Wait for the async main stylesheet before mounting so Tailwind styles apply with zero FOUC/CLS
async function waitForMainStylesheet(): Promise<void> {
  if (typeof document === 'undefined') return;
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[data-main-css]'));
  const pending = links.filter((el) => el.media === 'print' && !el.sheet);
  if (pending.length === 0) {
    links.forEach((el) => {
      if (el.media === 'print') el.media = 'all';
    });
    return;
  }
  await Promise.race([
    Promise.all(
      pending.map(
        (el) =>
          new Promise<void>((resolve) => {
            const finish = () => {
              el.media = 'all';
              resolve();
            };
            el.addEventListener('load', finish, { once: true });
            el.addEventListener('error', finish, { once: true });
          })
      )
    ),
    new Promise<void>((resolve) =>
      setTimeout(() => {
        pending.forEach((el) => {
          el.media = 'all';
        });
        resolve();
      }, 150)
    ),
  ]);
}

waitForMainStylesheet().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <GlobalWebSocketProvider>
                <DepartmentProvider>
                  <GlobalDataProvider>
                    <FilterProvider>
                      <NotificationProvider>
                        <GlobalNotificationProvider>
                          <KeyboardShortcutsProvider>
                            <App />
                            <ConditionalNotificationCenter />
                          </KeyboardShortcutsProvider>
                        </GlobalNotificationProvider>
                      </NotificationProvider>
                    </FilterProvider>
                  </GlobalDataProvider>
                </DepartmentProvider>
              </GlobalWebSocketProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
