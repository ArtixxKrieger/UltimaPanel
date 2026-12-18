package com.ultimapanel.example;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.ultimapanel.license.UltimaLicenseClient;

import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private EditText keyInput;
    private TextView statusView;
    private Button validateButton;
    private Button heartbeatButton;
    private String hwid;
    private UltimaLicenseClient client;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        hwid = stableHwid();
        LinearLayout root = buildLayout();
        setContentView(root);

        try {
            if (!AndroidClientGuards.signingCertificateMatches(
                    this,
                    BuildConfig.ULTIMA_EXPECTED_SIGNING_CERT_SHA256
                )) {
                statusView.setText("The installed app signing certificate does not match the configured pin.");
                keyInput.setEnabled(false);
                validateButton.setEnabled(false);
                heartbeatButton.setEnabled(false);
                return;
            }
            client = new UltimaLicenseClient(
                UltimaLicenseClient.Config.builder()
                    .validateEndpoint(BuildConfig.ULTIMA_VALIDATE_ENDPOINT)
                    .heartbeatEndpoint(BuildConfig.ULTIMA_HEARTBEAT_ENDPOINT)
                    .productSlug(BuildConfig.ULTIMA_PRODUCT_SLUG)
                    .appVersion(BuildConfig.ULTIMA_APP_VERSION)
                    .hmacKeyHex(BuildConfig.ULTIMA_HMAC_KEY_HEX)
                    .encryptionKeyHex(BuildConfig.ULTIMA_ENCRYPTION_KEY_HEX)
                    .responsePublicKeySpki(BuildConfig.ULTIMA_RESPONSE_PUBLIC_KEY_SPKI)
                    .requireEncryption(BuildConfig.ULTIMA_REQUIRE_ENCRYPTION)
                    .heartbeatIntervalSeconds(BuildConfig.ULTIMA_HEARTBEAT_SECONDS)
                    .build()
            );
            keyInput.setEnabled(true);
            validateButton.setEnabled(true);
            heartbeatButton.setEnabled(true);
        } catch (IllegalArgumentException error) {
            statusView.setText("Invalid SDK config: " + error.getMessage());
            keyInput.setEnabled(false);
            validateButton.setEnabled(false);
            heartbeatButton.setEnabled(false);
        }
    }

    private LinearLayout buildLayout() {
        int padding = dp(20);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(padding, padding, padding, padding);

        TextView title = new TextView(this);
        title.setText("Ultima License SDK example");
        title.setTextSize(20f);
        root.addView(title, matchWidth());

        TextView configInfo = new TextView(this);
        configInfo.setText(
            "Product: " + BuildConfig.ULTIMA_PRODUCT_SLUG
                + "\nVersion: " + BuildConfig.ULTIMA_APP_VERSION
                + "\nHWID: " + hwid
                + "\nEncrypted: " + BuildConfig.ULTIMA_REQUIRE_ENCRYPTION
                + "\nDebugger indicator: " + AndroidClientGuards.debuggerDetected()
                + "\nRoot indicator: " + AndroidClientGuards.rootIndicatorsDetected()
                + "\nEmulator indicator: " + AndroidClientGuards.emulatorIndicatorsDetected()
                + "\nFrida indicator: " + AndroidClientGuards.fridaIndicatorsDetected()
        );
        configInfo.setPadding(0, dp(12), 0, dp(12));
        root.addView(configInfo, matchWidth());

        keyInput = new EditText(this);
        keyInput.setHint("Paste a license key");
        keyInput.setSingleLine(true);
        keyInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        keyInput.setEnabled(false);
        root.addView(keyInput, matchWidth());

        validateButton = new Button(this);
        validateButton.setText("Validate license");
        validateButton.setEnabled(false);
        validateButton.setOnClickListener(view -> runRequest(false));
        root.addView(validateButton, matchWidth());

        heartbeatButton = new Button(this);
        heartbeatButton.setText("Heartbeat");
        heartbeatButton.setEnabled(false);
        heartbeatButton.setOnClickListener(view -> runRequest(true));
        root.addView(heartbeatButton, matchWidth());

        statusView = new TextView(this);
        statusView.setPadding(0, dp(16), 0, 0);
        statusView.setText("Enter the config Gradle properties, then validate a key.");
        root.addView(statusView, matchWidth());
        return root;
    }

    private void runRequest(boolean heartbeat) {
        final String key = keyInput.getText().toString().trim();
        if (key.isEmpty()) {
            statusView.setText("Enter a license key first.");
            return;
        }
        validateButton.setEnabled(false);
        heartbeatButton.setEnabled(false);
        statusView.setText(heartbeat ? "Sending heartbeat…" : "Validating…");
        executor.execute(() -> {
            final String message;
            try {
                UltimaLicenseClient.ValidationResult result = heartbeat
                    ? client.heartbeatLicense(key, hwid)
                    : client.validateLicense(key, hwid);
                message = "valid=" + result.valid
                    + "\ncode=" + result.code
                    + "\nmessage=" + result.message
                    + "\nheartbeatIntervalSeconds=" + result.heartbeatIntervalSeconds
                    + "\nlicense=" + result.license;
            } catch (RuntimeException error) {
                message = "Unexpected error: " + error.getMessage();
            }
            mainHandler.post(() -> {
                statusView.setText(message);
                validateButton.setEnabled(true);
                heartbeatButton.setEnabled(true);
            });
        });
    }

    private String stableHwid() {
        // Only the installation ID is persisted here; never persist the license key.
        SharedPreferences preferences = getSharedPreferences("ultima_example", Context.MODE_PRIVATE);
        String existing = preferences.getString("hwid", null);
        if (existing != null && !existing.isEmpty()) return existing;
        String created = UUID.randomUUID().toString();
        preferences.edit().putString("hwid", created).apply();
        return created;
    }

    private LinearLayout.LayoutParams matchWidth() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        executor.shutdownNow();
    }
}
