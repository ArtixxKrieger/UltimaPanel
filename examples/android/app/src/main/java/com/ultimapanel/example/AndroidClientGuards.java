package com.ultimapanel.example;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Debug;

import java.io.File;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Locale;

/** Optional local speed bumps. These checks are signals, not trusted attestation. */
final class AndroidClientGuards {
    private AndroidClientGuards() {}

    static boolean signingCertificateMatches(Context context, String expectedSha256) {
        if (expectedSha256 == null || expectedSha256.trim().isEmpty()) return true;
        try {
            PackageManager manager = context.getPackageManager();
            PackageInfo info;
            if (Build.VERSION.SDK_INT >= 28) {
                info = manager.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo == null) return false;
                android.content.pm.Signature[] signatures = info.signingInfo.getApkContentsSigners();
                if (signatures == null || signatures.length == 0) return false;
                for (android.content.pm.Signature signature : signatures) {
                    if (expectedSha256.equalsIgnoreCase(sha256(signature.toByteArray()))) return true;
                }
                return false;
            }
            //noinspection deprecation
            info = manager.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES);
            //noinspection deprecation
            if (info.signatures == null) return false;
            //noinspection deprecation
            for (android.content.pm.Signature signature : info.signatures) {
                if (expectedSha256.equalsIgnoreCase(sha256(signature.toByteArray()))) return true;
            }
        } catch (Exception ignored) {
            return false;
        }
        return false;
    }

    static boolean debuggerDetected() {
        return Debug.isDebuggerConnected() || Debug.waitingForDebugger();
    }

    static boolean rootIndicatorsDetected() {
        if (Build.TAGS != null && Build.TAGS.contains("test-keys")) return true;
        String[] paths = {"/system/bin/su", "/system/xbin/su", "/sbin/su", "/data/adb/magisk"};
        for (String path : paths) if (new File(path).exists()) return true;
        return false;
    }

    static boolean emulatorIndicatorsDetected() {
        String fingerprint = lower(Build.FINGERPRINT);
        String model = lower(Build.MODEL);
        String product = lower(Build.PRODUCT);
        String hardware = lower(Build.HARDWARE);
        return fingerprint.contains("generic") || fingerprint.contains("unknown") ||
            model.contains("emulator") || model.contains("android sdk built for") ||
            product.contains("sdk_gphone") || hardware.contains("goldfish") || hardware.contains("ranchu");
    }

    static boolean fridaIndicatorsDetected() {
        if (new File("/data/local/tmp/frida-server").exists()) return true;
        try (FileInputStream maps = new FileInputStream("/proc/self/maps")) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = maps.read(buffer)) >= 0) {
                String chunk = new String(buffer, 0, count, java.nio.charset.StandardCharsets.US_ASCII).toLowerCase(Locale.ROOT);
                if (chunk.contains("frida") || chunk.contains("gum-js-loop")) return true;
            }
        } catch (Exception ignored) {
            // Lack of access to process maps is not itself evidence of instrumentation.
        }
        return false;
    }

    private static String sha256(byte[] value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value);
        StringBuilder result = new StringBuilder(digest.length * 2);
        for (byte part : digest) result.append(String.format(Locale.ROOT, "%02X", part & 0xff));
        return result.toString();
    }

    private static String lower(String value) {
        return value == null ? "" : value.toLowerCase(Locale.ROOT);
    }
}
