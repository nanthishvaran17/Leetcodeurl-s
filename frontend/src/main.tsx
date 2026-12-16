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
  React.useEffect(() => {
    const win = window as any
    if (win && typeof win['requestIdleCallback'] === 'function') {
      const id = win['requestIdleCallback'](() => { void loadNotificationCenter() }, { timeout: 2500 })
      return () => win['cancelIdleCallback']?.(id)
    }
    const timer = setTimeout(() => { void loadNotificationCenter() }, 1200)
    return () => clearTimeout(timer)
  }, [])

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
    if (!localStorage.getItem('token') && !isAdminOrVerify) {
      void import('./pages/LoginPage');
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
      }, 1500)
    ),
  ]);
}

waitForMainStylesheet().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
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
                          <ErrorBoundary>
                            <App />
                            <ConditionalNotificationCenter />
                          </ErrorBoundary>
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
    </React.StrictMode>,
  );
});
