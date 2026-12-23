package org.nandhaengg.leetcodesync;

import android.app.Activity;
import android.os.Build;
import android.util.Log;
import android.view.autofill.AutofillManager;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePasswordRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPasswordOption;
import androidx.credentials.PasswordCredential;
import androidx.credentials.exceptions.CreateCredentialCancellationException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Google Password Manager / Android Credential Manager bridge for Capacitor.
 * Triggers Android's native Save Password sheet (showing app icon + name) and
 * one-tap saved account selector on login.
 */
@CapacitorPlugin(name = "CredentialManager")
public class CredentialManagerPlugin extends Plugin {
    private static final String TAG = "CredentialManagerPlugin";

    @PluginMethod
    public void savePassword(PluginCall call) {
        final String username = call.getString("username", "").trim();
        final String password = call.getString("password", "");
        if (username.isEmpty() || password.isEmpty()) {
            JSObject res = new JSObject();
            res.put("saved", false);
            res.put("reason", "empty_credentials");
            call.resolve(res);
            return;
        }

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            JSObject res = new JSObject();
            res.put("saved", false);
            res.put("reason", "no_activity");
            call.resolve(res);
            return;
        }

        try {
            CredentialManager credentialManager = CredentialManager.create(activity);
            CreatePasswordRequest request = new CreatePasswordRequest(username, password);
            credentialManager.createCredentialAsync(
                activity,
                request,
                null,
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse result) {
                        JSObject res = new JSObject();
                        res.put("saved", true);
                        call.resolve(res);
                    }

                    @Override
                    public void onError(@NonNull CreateCredentialException e) {
                        JSObject res = new JSObject();
                        res.put("saved", false);
                        res.put("cancelled", e instanceof CreateCredentialCancellationException);
                        res.put("message", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                        Log.d(TAG, "savePassword notice: " + res.getString("message"));
                        call.resolve(res);
                    }
                }
            );
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("saved", false);
            res.put("message", e.getMessage() != null ? e.getMessage() : "exception");
            call.resolve(res);
        }
    }

    @PluginMethod
    public void getSavedPassword(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            JSObject res = new JSObject();
            res.put("found", false);
            call.resolve(res);
            return;
        }

        try {
            CredentialManager credentialManager = CredentialManager.create(activity);
            GetPasswordOption passwordOption = new GetPasswordOption();
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(passwordOption)
                .build();

            credentialManager.getCredentialAsync(
                activity,
                request,
                null,
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        Credential credential = result.getCredential();
                        JSObject res = new JSObject();
                        if (credential instanceof PasswordCredential) {
                            PasswordCredential pw = (PasswordCredential) credential;
                            res.put("found", true);
                            res.put("username", pw.getId());
                            res.put("password", pw.getPassword());
                        } else {
                            res.put("found", false);
                        }
                        call.resolve(res);
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        JSObject res = new JSObject();
                        res.put("found", false);
                        res.put("cancelled", e instanceof GetCredentialCancellationException);
                        res.put("noCredential", e instanceof NoCredentialException);
                        res.put("message", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                        Log.d(TAG, "getSavedPassword notice: " + res.getString("message"));
                        call.resolve(res);
                    }
                }
            );
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("found", false);
            res.put("message", e.getMessage() != null ? e.getMessage() : "exception");
            call.resolve(res);
        }
    }

    @PluginMethod
    public void requestAutofill(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null && getBridge() != null && getBridge().getWebView() != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.runOnUiThread(() -> {
                try {
                    AutofillManager afm = activity.getSystemService(AutofillManager.class);
                    if (afm != null && afm.isEnabled()) {
                        afm.requestAutofill(getBridge().getWebView());
                    }
                } catch (Exception ignored) { }
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void commitAutofill(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                AutofillManager afm = activity.getSystemService(AutofillManager.class);
                if (afm != null && afm.isEnabled()) {
                    afm.commit();
                }
            } catch (Exception ignored) { }
        }
        call.resolve();
    }
}
