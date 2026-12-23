import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.nandhaengg.leetcodesync',
  appName: 'Nandha LeetCode Tracker',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchShowDuration: 150,
      launchFadeOutDuration: 150,
      launchAutoHide: true,
      backgroundColor: "#ffffff",
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER_CROP",
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
    CapacitorHttp: {
      enabled: false,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"]
    }
  },
  // NO server.url — app loads from bundled assets inside APK
  // API calls use VITE_API_URL baked into the build
  server: {
    androidScheme: 'https'
  }
};

export default config;
