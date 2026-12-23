package org.nandhaengg.leetcodesync;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "MainActivity";
    private static final String THEME_PREFS = "nec_theme_prefs";
    private static final String KEY_DARK_MODE = "is_dark_mode";
    public static volatile boolean isAppInForeground = false;
    private volatile boolean currentDarkMode = true;
    private volatile boolean customBarsActive = false;
    private volatile String customStatusHex = "#071324";
    private volatile String customNavHex = "#002B49";
    private volatile boolean customLightIcons = false;

    @Override
    public void onResume() {
        super.onResume();
        isAppInForeground = true;
        ensureSystemBarsVisibleAndSafe();
    }

    @Override
    public void onPause() {
        isAppInForeground = false;
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            ensureSystemBarsVisibleAndSafe();
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DocumentOpenerPlugin.class);
        registerPlugin(CredentialManagerPlugin.class);
        super.onCreate(savedInstanceState);
        SharedPreferences prefs = getSharedPreferences(THEME_PREFS, MODE_PRIVATE);
        if (prefs.contains(KEY_DARK_MODE)) {
            currentDarkMode = prefs.getBoolean(KEY_DARK_MODE, true);
        } else {
            int nightFlags = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            currentDarkMode = (nightFlags == Configuration.UI_MODE_NIGHT_YES);
        }
        configureEdgeToEdgeStatusBar();
        configureWebViewPerformance();
        createNotificationChannels();
        handleNotificationAction(getIntent());
    }

    private void configureWebViewPerformance() {
        try {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DISPLAY);
            if (getBridge() != null && getBridge().getWebView() != null) {
                android.webkit.WebView webView = getBridge().getWebView();
                android.webkit.WebSettings settings = webView.getSettings();
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
                settings.setUseWideViewPort(true);
                settings.setLoadWithOverviewMode(true);
                // Let Chromium's native GPU compositor render directly without an extra View offscreen FBO layer
                webView.setLayerType(android.view.View.LAYER_TYPE_NONE, null);
                webView.setOverScrollMode(android.view.View.OVER_SCROLL_IF_CONTENT_SCROLLS);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    webView.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_YES);
                }
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                    settings.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                    android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
                }
                webView.addJavascriptInterface(new NecNativeThemeBridge(), "NecNativeTheme");
            }
        } catch (Exception e) {
            Log.w(TAG, "WebView performance configuration note: " + e.getMessage());
        }
    }

    private final class NecNativeThemeBridge {
        @JavascriptInterface
        public void setDarkMode(final boolean isDark) {
            currentDarkMode = isDark;
            customBarsActive = false;
            try {
                getSharedPreferences(THEME_PREFS, MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_DARK_MODE, isDark)
                    .apply();
            } catch (Exception ignored) {}
            runOnUiThread(() -> applyStatusBarThemeColors(isDark));
        }

        @JavascriptInterface
        public void setSystemBarsColor(final String statusHex, final String navHex, final boolean lightIcons) {
            customStatusHex = statusHex;
            customNavHex = navHex;
            customLightIcons = lightIcons;
            customBarsActive = true;
            runOnUiThread(() -> applyCustomSystemBarColors(statusHex, navHex, lightIcons));
        }
    }

    private void applyCustomSystemBarColors(String statusHex, String navHex, boolean lightIcons) {
        try {
            Window window = getWindow();
            if (window == null) return;
            int statusColor = Color.parseColor(statusHex);
            int navColor = Color.parseColor(navHex);
            View contentRoot = findViewById(android.R.id.content);
            if (contentRoot != null) {
                contentRoot.setBackgroundColor(statusColor);
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                window.setStatusBarColor(statusColor);
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                window.setNavigationBarColor(navColor);
            }
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(lightIcons);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    controller.setAppearanceLightNavigationBars(lightIcons);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Custom system bar color sync note: " + e.getMessage());
        }
    }

    private void configureEdgeToEdgeStatusBar() {
        Window window = getWindow();
        if (window == null) return;

        window.setFlags(
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        );

        // Enforce Edge-to-Edge with explicit WindowInsets padding on android.R.id.content
        // so the WebView is always positioned strictly below the system status bar (clock/net/battery)
        // across Android 7 through Android 16 (API 36), regardless of page headers or modals.
        WindowCompat.setDecorFitsSystemWindows(window, false);
        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomInset = Math.max(bars.bottom, ime.bottom);
                view.setPadding(bars.left, bars.top, bars.right, bottomInset);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        ensureSystemBarsVisibleAndSafe();
    }

    private void ensureSystemBarsVisibleAndSafe() {
        try {
            Window window = getWindow();
            if (window == null) return;

            window.clearFlags(
                WindowManager.LayoutParams.FLAG_FULLSCREEN
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION
            );
            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

            View decorView = window.getDecorView();
            int vis = decorView.getSystemUiVisibility();
            vis &= ~(View.SYSTEM_UI_FLAG_FULLSCREEN
                   | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                   | View.SYSTEM_UI_FLAG_IMMERSIVE
                   | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                   | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                   | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            decorView.setSystemUiVisibility(vis);

            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.show(
                    WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars()
                );
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
            }

            if (customBarsActive) {
                applyCustomSystemBarColors(customStatusHex, customNavHex, customLightIcons);
            } else {
                applyStatusBarThemeColors(currentDarkMode);
            }

            View contentRoot = findViewById(android.R.id.content);
            if (contentRoot != null) {
                ViewCompat.requestApplyInsets(contentRoot);
            }
        } catch (Exception e) {
            Log.w(TAG, "System bar visibility guard note: " + e.getMessage());
        }
    }

    private void applyStatusBarThemeColors(boolean isDark) {
        try {
            Window window = getWindow();
            if (window == null) return;

            int barColor = Color.parseColor(isDark ? "#060813" : "#FFFFFF");
            View contentRoot = findViewById(android.R.id.content);
            if (contentRoot != null) {
                contentRoot.setBackgroundColor(barColor);
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                window.setStatusBarColor(barColor);
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                window.setNavigationBarColor(barColor);
            }

            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!isDark);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    controller.setAppearanceLightNavigationBars(!isDark);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Status bar theme color sync note: " + e.getMessage());
        }
    }

    private void createNotificationChannels() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            android.app.NotificationManager notificationManager = getSystemService(android.app.NotificationManager.class);
            if (notificationManager == null) return;

            String[][] channels = {
                {"messages_channel", "Messages & Chat", "Real-time direct messages, staff discussions, and student chat alerts"},
                {"account_security", "Account & Security", "Critical security alerts, password changes, and account activity"},
                {"contest_updates", "Contest Updates", "Live contest alerts, reminders, and contest result announcements"},
                {"weekly_reports", "Weekly Performance Reports", "Weekly student performance reports and analytical summaries"},
                {"performance_updates", "Performance Milestones", "Rating changes, milestones, and performance velocity updates"},
                {"academic_announcements", "Academic Announcements", "Institutional, department, and academic announcements"},
                {"system_status", "System Status", "Maintenance schedules and system status updates"},
                {"leetcode_intelligence_channel", "LeetCode General Alerts", "General system alerts, role updates, and real-time announcements"}
            };

            android.media.AudioAttributes audioAttributes = new android.media.AudioAttributes.Builder()
                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                .build();
            android.net.Uri defaultSoundUri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION);

            for (String[] ch : channels) {
                android.app.NotificationChannel channel = new android.app.NotificationChannel(
                    ch[0],
                    ch[1],
                    android.app.NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription(ch[2]);
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[]{0, 250, 150, 250});
                channel.enableLights(true);
                channel.setLightColor(android.graphics.Color.parseColor("#3b82f6"));
                channel.setSound(defaultSoundUri, audioAttributes);
                channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                channel.setBypassDnd(true);
                notificationManager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNotificationAction(intent);
    }

    private void handleNotificationAction(Intent intent) {
        if (intent == null) return;

        // 1. Handle Deep Linking / Route Navigation from FCM Push Notifications
        String actionRoute = intent.getStringExtra("actionRoute");
        if (actionRoute == null || actionRoute.isEmpty()) {
            actionRoute = intent.getStringExtra("route");
        }
        if (actionRoute != null && !actionRoute.isEmpty()) {
            final String targetRoute = actionRoute;
            Log.d(TAG, "Navigating to deep link route from notification: " + targetRoute);
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                try {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        String js = "window.location.hash = ''; " +
                                    "window.history.pushState({}, '', '" + targetRoute + "'); " +
                                    "window.dispatchEvent(new CustomEvent('nec_deep_link_navigate', { detail: { route: '" + targetRoute + "' } }));";
                        getBridge().getWebView().evaluateJavascript(js, null);
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Failed to navigate to deep link: " + e.getMessage());
                }
            }, 1200);
        }

        // 2. Resolve Action ID from all possible Intent extras
        String action = intent.getStringExtra("LocalNotificationUserAction");
        if (action == null || action.isEmpty()) {
            action = intent.getStringExtra("actionId");
        }
        if (action == null || action.isEmpty()) {
            action = intent.getStringExtra("action");
        }
        if (action == null || action.isEmpty()) {
            return;
        }

        Log.d(TAG, "Notification action received: " + action);

        // 2. Resolve Notification JSON
        // IMPORTANT: Capacitor's LocalNotificationManager has an internal typo in its key:
        // public static final String NOTIFICATION_OBJ_INTENT_KEY = "LocalNotficationObject";
        String notifObj = intent.getStringExtra("LocalNotficationObject");
        if (notifObj == null || notifObj.isEmpty()) {
            notifObj = intent.getStringExtra("LocalNotificationObject");
        }
        if (notifObj == null || notifObj.isEmpty()) {
            notifObj = intent.getStringExtra("notification");
        }

        String filename = "";
        String filePath = "";
        String mimeType = "";

        if (notifObj != null && !notifObj.isEmpty()) {
            try {
                JSONObject json = new JSONObject(notifObj);
                JSONObject extra = json.optJSONObject("extra");
                if (extra == null) {
                    extra = json.optJSONObject("data");
                }
                if (extra != null) {
                    filename = extra.optString("filename", "");
                    filePath = extra.optString("filePath", extra.optString("localFileUri", ""));
                    mimeType = extra.optString("mimeType", "");
                }
                if (filename.isEmpty()) {
                    filename = json.optString("body", json.optString("title", ""));
                }
                if (filePath.isEmpty()) {
                    filePath = json.optString("filePath", json.optString("localFileUri", ""));
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed to parse notification JSON: " + e.getMessage());
            }
        }

        // Direct intent extra fallbacks
        if (filename.isEmpty()) {
            filename = intent.getStringExtra("filename");
        }
        if (filePath.isEmpty()) {
            filePath = intent.getStringExtra("filePath");
            if (filePath == null || filePath.isEmpty()) {
                filePath = intent.getStringExtra("localFileUri");
            }
        }
        if (mimeType.isEmpty()) {
            mimeType = intent.getStringExtra("mimeType");
        }

        final String finalFilePath = filePath;
        final String finalFilename = filename != null ? filename : "";
        final String finalMimeType = mimeType != null ? mimeType : "";
        final String lowerAction = action.toLowerCase();

        Log.d(TAG, "Handling notification action: action=" + action + ", filename=" + finalFilename + ", filePath=" + finalFilePath);

        // Post to main looper to ensure activity window is attached and ready
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (lowerAction.contains("share")) {
                    Log.d(TAG, "Triggering DocumentOpenerPlugin.nativeShareFile");
                    DocumentOpenerPlugin.nativeShareFile(MainActivity.this, finalFilePath, finalFilename, finalMimeType);
                } else if (lowerAction.contains("open") || lowerAction.equals("tap")) {
                    Log.d(TAG, "Triggering DocumentOpenerPlugin.nativeOpenFile");
                    DocumentOpenerPlugin.nativeOpenFile(MainActivity.this, finalFilePath, finalFilename, finalMimeType);
                }
            } catch (Exception e) {
                Log.e(TAG, "Error executing notification action", e);
            }
        });
    }
}
