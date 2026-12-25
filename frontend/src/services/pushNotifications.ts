import { PushNotifications, Channel } from '@capacitor/push-notifications';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import api from './api';

const vapidKey = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_VAPID_KEY) || undefined;

export const isNativeMobile = () => Capacitor.isNativePlatform();

export const isIOS = () => {
  const userAgent = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(userAgent);
};

export const isStandalonePWA = () => {
  return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
};

// ============================================================================
// ANDROID NOTIFICATION CHANNELS (Android 8.0+ / Oreo+)
// ============================================================================

export const ANDROID_CHANNELS: Channel[] = [
  {
    id: 'messages_channel',
    name: 'Messages & Chat',
    description: 'Real-time direct messages, staff discussions, and student chat alerts',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1, // Public on Lock Screen
    sound: 'default',
    vibration: true,
  },
  {
    id: 'account_security',
    name: 'Account & Security',
    description: 'Critical security alerts, password changes, and account activity',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1, // Public on Lock Screen
    sound: 'default',
    vibration: true,
  },
  {
    id: 'contest_updates',
    name: 'Contest Updates',
    description: 'Live contest alerts, reminders, and contest result announcements',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
  {
    id: 'weekly_reports',
    name: 'Weekly Performance Reports',
    description: 'Weekly student performance reports and analytical summaries',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
  {
    id: 'performance_updates',
    name: 'Performance Milestones',
    description: 'Rating changes, milestones, and performance velocity updates',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
  {
    id: 'academic_announcements',
    name: 'Academic Announcements',
    description: 'Institutional, department, and academic announcements',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
  {
    id: 'system_status',
    name: 'System Status',
    description: 'Maintenance schedules and system status updates',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
  {
    id: 'leetcode_intelligence_channel',
    name: 'LeetCode General Alerts',
    description: 'General system alerts, role updates, and real-time announcements',
    importance: 5, // High / Urgent Heads-Up
    visibility: 1,
    sound: 'default',
    vibration: true,
  },
];

export const createAndroidChannels = async () => {
  if (!isNativeMobile() || Capacitor.getPlatform() !== 'android') return;
  try {
    if (localStorage.getItem('nec_push_channels_v') === '4.9.5') return;
    await Promise.all(ANDROID_CHANNELS.map((channel) => PushNotifications.createChannel(channel)));
    localStorage.setItem('nec_push_channels_v', '4.9.5');
    console.log('[Push] Native Android Notification Channels configured.');
  } catch (err) {
    console.warn('[Push] Android channel setup note:', err);
  }
};

// ============================================================================
// TOKEN MANAGEMENT & REGISTRATION
// ============================================================================

let currentTargetUserId: string | null = null;
let nativeListenersConfigured = false;

export const syncTokenToBackend = async (deviceToken: string, userEmailOrId?: string) => {
  if (!deviceToken) return false;
  try {
    if (!userEmailOrId) {
      userEmailOrId = currentTargetUserId || localStorage.getItem('fcm_target_user_id') || undefined;
    }
    if (!userEmailOrId) {
      try {
        const storedUser = localStorage.getItem('user');
        if (storedUser) {
          const u = JSON.parse(storedUser);
          const isStudent = Boolean(u.reg_no || u.registerNo || String(u.role || '').toLowerCase().includes('student'));
          userEmailOrId =
            u.email ||
            u.reg_no ||
            u.registerNo ||
            u.username ||
            (u.id ? (isStudent ? `STUDENT_${u.id}` : `STAFF_${u.id}`) : undefined) ||
            u.uid;
        }
      } catch (_e) {}
    }

    // Never register an anonymous device before a user is authenticated
    const hasAuthToken = Boolean(typeof window !== 'undefined' && localStorage.getItem('token'));
    if (!userEmailOrId && !hasAuthToken) {
      return false;
    }

    let platform = 'android';
    if (isNativeMobile()) {
      platform = Capacitor.getPlatform() || 'android';
    } else if (isIOS()) {
      platform = 'ios-pwa';
    } else if (/android/i.test(navigator.userAgent)) {
      platform = 'android-web';
    } else {
      platform = 'web';
    }

    try {
      localStorage.setItem('fcm_device_token', deviceToken);
      localStorage.setItem('fcm_platform', platform);
      if (userEmailOrId) {
        localStorage.setItem('fcm_target_user_id', userEmailOrId);
      }
    } catch (_e) {}

    await api.post('/notifications/register-device', {
      user_id: userEmailOrId || undefined,
      device_token: deviceToken,
      platform: platform,
      app_version: '4.9.5',
      device_model: navigator.userAgent,
    }, {
      headers: {
        'X-Capacitor-Platform': platform,
        'X-App-Origin': 'capacitor://localhost'
      }
    });
    console.log(`[Push] FCM Device Token (${platform}) registered with backend server for user: ${userEmailOrId || 'current'}`);
    return true;
  } catch (err) {
    console.warn('[Push] Backend token registration note:', err);
    return false;
  }
};

export const requestPushPermissionAndSync = async (userEmailOrId: string) => {
  if (userEmailOrId) {
    currentTargetUserId = userEmailOrId;
    try {
      localStorage.setItem('fcm_target_user_id', userEmailOrId);
    } catch (_e) {}
  }

  // 1. Native Capacitor App (Android / iOS)
  if (isNativeMobile()) {
    try {
      listenForForegroundMessages();
      await createAndroidChannels();

      const permStatus = await PushNotifications.checkPermissions();
      let granted = permStatus.receive === 'granted';

      if (!granted) {
        const reqResult = await PushNotifications.requestPermissions();
        granted = reqResult.receive === 'granted';
      }

      if (granted) {
        await PushNotifications.register();
        try {
          const cachedToken = localStorage.getItem('fcm_device_token');
          if (cachedToken) {
            await syncTokenToBackend(cachedToken, userEmailOrId);
          }
        } catch (_e) {}
        return true;
      } else {
        console.warn('[Push] Native Push Notification permission denied.');
        return false;
      }
    } catch (err) {
      console.error('[Push] Native Push Notification registration error:', err);
      return false;
    }
  }

  // 2. Web Browser / PWA Mode
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }

  if (isIOS() && !isStandalonePWA()) {
    console.warn('[Push] iOS devices require PWA (Add to Home Screen) for Push Notifications.');
    return false;
  }

  try {
    const { isSupported, getMessaging, getToken } = await import('firebase/messaging');
    const supported = await isSupported();
    if (!supported) return false;

    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      let swReg: ServiceWorkerRegistration | undefined;
      try {
        swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
        await navigator.serviceWorker.ready;
      } catch (swErr) {
        console.warn('[Push] Explicit SW registration note:', swErr);
      }

      const { getOrInitApp } = await import('./firebase');
      const app = getOrInitApp();
      const messaging = getMessaging(app);
      
      const tokenOptions: any = swReg ? { serviceWorkerRegistration: swReg } : {};
      if (vapidKey) {
        tokenOptions.vapidKey = vapidKey;
      }

      const currentToken = await getToken(messaging, tokenOptions);
      if (currentToken) {
        return await syncTokenToBackend(currentToken, userEmailOrId);
      }
    }
    return false;
  } catch (err) {
    console.error('[Push] Web Push Notification error:', err);
    return false;
  }
};

export const unregisterDeviceOnLogout = async () => {
  try {
    const cachedToken = localStorage.getItem('fcm_device_token');
    const cachedUser = currentTargetUserId || localStorage.getItem('fcm_target_user_id') || undefined;
    currentTargetUserId = null;
    localStorage.removeItem('fcm_target_user_id');

    if (cachedToken) {
      await api.post('/notifications/unregister-device', {
        user_id: cachedUser,
        device_token: cachedToken,
      }).catch(() => {});
    }
  } catch (_e) {}
};

export const playNotificationChime = () => {
  try {
    const { playNotificationChime: playUnifiedChime } = require('../utils/audioChime');
    playUnifiedChime();
  } catch {
    // Audio synthesis context safety
  }
};

// ============================================================================
// FOREGROUND & BACKGROUND LISTENERS WITH DEEP LINKING
// ============================================================================

export const listenForForegroundMessages = () => {
  // 1. Native Capacitor Listeners
  if (isNativeMobile()) {
    try {
      if (nativeListenersConfigured) return;
      nativeListenersConfigured = true;

      // FCM Token registration listener
      PushNotifications.addListener('registration', (token) => {
        if (token.value) {
          const resolvedUser = currentTargetUserId || localStorage.getItem('fcm_target_user_id') || undefined;
          syncTokenToBackend(token.value, resolvedUser);
        }
      });

      PushNotifications.addListener('registrationError', (err) => {
        console.error('[Push] Native Registration Error:', err);
      });

      // App is OPEN & IN FOREGROUND
      PushNotifications.addListener('pushNotificationReceived', (notification) => {
        console.log('[Push] Native Push Received in Foreground:', notification);
        const event = new CustomEvent('fcm_foreground_message', {
          detail: {
            notification: {
              title: notification.title,
              body: notification.body,
            },
            data: notification.data || {},
          },
        });
        window.dispatchEvent(event);
      });

      // User TAPS on Notification (Background, Lock screen, or Foreground)
      PushNotifications.addListener('pushNotificationActionPerformed', (notificationAction) => {
        console.log('[Push] Notification Action Performed (Tapped):', notificationAction);
        const data = notificationAction.notification?.data || {};
        const route = data.actionRoute || data.route || '/dashboard';
        
        // Dispatch Deep Link Navigation Event
        const navEvent = new CustomEvent('navigate_to_route', {
          detail: { route, data },
        });
        window.dispatchEvent(navEvent);
      });
      // Re-sync cached/native token whenever user returns app to foreground
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) return;
        const resolvedUser = currentTargetUserId || localStorage.getItem('fcm_target_user_id');
        const hasAuthToken = Boolean(localStorage.getItem('token'));
        if (resolvedUser && hasAuthToken) {
          PushNotifications.checkPermissions().then((perm) => {
            if (perm.receive === 'granted') {
              PushNotifications.register().catch(() => {});
            }
          }).catch(() => {});
        }
      });
    } catch (err) {
      console.warn('[Push] Native listeners setup note:', err);
    }
    return;
  }

  // 2. Web Browser FCM Listener
  import('firebase/messaging').then(async ({ isSupported, getMessaging, onMessage }) => {
    const supported = await isSupported();
    if (supported) {
      try {
        const { getOrInitApp } = await import('./firebase');
        const app = getOrInitApp();
        const messaging = getMessaging(app);
        onMessage(messaging, (payload) => {
          console.log('[Push] FCM Web Message received in foreground:', payload);
          const event = new CustomEvent('fcm_foreground_message', { detail: payload });
          window.dispatchEvent(event);
        });
      } catch (err) {
        console.warn('[Push] Web FCM listener note:', err);
      }
    }
  }).catch(() => {});
};
