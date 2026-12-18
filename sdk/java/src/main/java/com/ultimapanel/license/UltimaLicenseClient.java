package com.ultimapanel.license;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Reusable Ultima API (HTTPS / JSON) license client for Java 8+ and Android.
 *
 * <p>Configure it with the values shown in Ultima Panel &rarr; SDK &amp; API &rarr; Generic SDK config,
 * or from a generated config file / BuildConfig fields. Calls are blocking; run them off the UI thread.</p>
 */
public final class UltimaLicenseClient {
    private static final int MAX_RESPONSE_BYTES = 65536;
    private static final int MAX_CIPHERTEXT_BYTES = 32768;
    private static final SecureRandom RANDOM = new SecureRandom();

    /** Immutable client configuration. Build with {@link Config#builder()}. */
    public static final class Config {
        public final String validateEndpoint;
        public final String heartbeatEndpoint;
        public final String productSlug;
        public final String appVersion;
        public final String hmacKeyHex;
        public final String encryptionKeyHex;
        public final String responsePublicKeySpki;
        public final boolean requireEncryption;
        public final int heartbeatIntervalSeconds;
        public final int connectTimeoutMs;
        public final int readTimeoutMs;

        private Config(Builder builder) {
            this.validateEndpoint = builder.validateEndpoint.trim();
            this.heartbeatEndpoint = builder.heartbeatEndpoint.trim();
            this.productSlug = builder.productSlug.trim();
            this.appVersion = builder.appVersion.trim();
            this.hmacKeyHex = builder.hmacKeyHex.trim().toLowerCase();
            this.encryptionKeyHex = builder.encryptionKeyHex == null ? "" : builder.encryptionKeyHex.trim().toLowerCase();
            this.responsePublicKeySpki = builder.responsePublicKeySpki.trim();
            this.requireEncryption = builder.requireEncryption;
            this.heartbeatIntervalSeconds = builder.heartbeatIntervalSeconds;
            this.connectTimeoutMs = builder.connectTimeoutMs;
            this.readTimeoutMs = builder.readTimeoutMs;
        }

        public static Builder builder() {
            return new Builder();
        }

        public static final class Builder {
            private String validateEndpoint;
            private String heartbeatEndpoint;
            private String productSlug;
            private String appVersion = "1.0.0";
            private String hmacKeyHex;
            private String encryptionKeyHex = "";
            private String responsePublicKeySpki;
            private boolean requireEncryption = false;
            private int heartbeatIntervalSeconds = 60;
            private int connectTimeoutMs = 5000;
            private int readTimeoutMs = 15000;

            public Builder validateEndpoint(String value) { this.validateEndpoint = value; return this; }
            public Builder heartbeatEndpoint(String value) { this.heartbeatEndpoint = value; return this; }
            public Builder productSlug(String value) { this.productSlug = value; return this; }
            public Builder appVersion(String value) { this.appVersion = value; return this; }
            public Builder hmacKeyHex(String value) { this.hmacKeyHex = value; return this; }
            public Builder encryptionKeyHex(String value) { this.encryptionKeyHex = value; return this; }
            public Builder responsePublicKeySpki(String value) { this.responsePublicKeySpki = value; return this; }
            public Builder requireEncryption(boolean value) { this.requireEncryption = value; return this; }
            public Builder heartbeatIntervalSeconds(int value) { this.heartbeatIntervalSeconds = value; return this; }
            public Builder connectTimeoutMs(int value) { this.connectTimeoutMs = value; return this; }
            public Builder readTimeoutMs(int value) { this.readTimeoutMs = value; return this; }

            public Config build() {
                checkedHttpsUri(validateEndpoint, "validateEndpoint");
                checkedHttpsUri(heartbeatEndpoint, "heartbeatEndpoint");
                if (productSlug == null || productSlug.trim().isEmpty()) {
                    throw new IllegalArgumentException("productSlug is required.");
                }
                if (appVersion == null || appVersion.trim().isEmpty()) {
                    throw new IllegalArgumentException("appVersion is required.");
                }
                if (!isHexKey(hmacKeyHex)) {
                    throw new IllegalArgumentException("hmacKeyHex must be 64 hex characters.");
                }
                if (requireEncryption && !isHexKey(encryptionKeyHex)) {
                    throw new IllegalArgumentException("encryptionKeyHex must be 64 hex characters when requireEncryption is true.");
                }
                if (!requireEncryption && encryptionKeyHex != null && !encryptionKeyHex.trim().isEmpty()
                        && !isHexKey(encryptionKeyHex)) {
                    throw new IllegalArgumentException("encryptionKeyHex must be empty or 64 hex characters.");
                }
                if (responsePublicKeySpki == null || responsePublicKeySpki.trim().isEmpty()) {
                    throw new IllegalArgumentException("responsePublicKeySpki is required.");
                }
                if (heartbeatIntervalSeconds <= 0) {
                    throw new IllegalArgumentException("heartbeatIntervalSeconds must be positive.");
                }
                if (connectTimeoutMs <= 0 || readTimeoutMs <= 0) {
                    throw new IllegalArgumentException("Timeouts must be positive.");
                }
                return new Config(this);
            }
        }
    }

    public static final class ValidationResult {
        public boolean valid = false;
        public String code = "unknown";
        public String message = "No response message.";
        public String currentVersion;
        public String forceUpdateUrl = "";
        public int heartbeatIntervalSeconds;
        public Map<String, Object> remoteConfig = new LinkedHashMap<>();
        public Map<String, Object> license = new LinkedHashMap<>();

        ValidationResult(String defaultVersion, int defaultHeartbeatIntervalSeconds) {
            this.currentVersion = defaultVersion;
            this.heartbeatIntervalSeconds = defaultHeartbeatIntervalSeconds;
        }
    }

    private final Config config;
    private final URI validateUri;
    private final URI heartbeatUri;
    private final String validatePath;
    private final String heartbeatPath;
    private volatile long serverTimeOffsetSeconds = 0L;

    public UltimaLicenseClient(Config config) {
        if (config == null) throw new IllegalArgumentException("config is required.");
        this.config = config;
        this.validateUri = checkedHttpsUri(config.validateEndpoint, "validateEndpoint");
        this.heartbeatUri = checkedHttpsUri(config.heartbeatEndpoint, "heartbeatEndpoint");
        this.validatePath = this.validateUri.getRawPath();
        this.heartbeatPath = this.heartbeatUri.getRawPath();
    }

    public ValidationResult validateLicense(String key, String stableHwid) {
        return requestLicense(validateUri, validatePath, key, stableHwid);
    }

    public ValidationResult heartbeatLicense(String key, String stableHwid) {
        return requestLicense(heartbeatUri, heartbeatPath, key, stableHwid);
    }

    private static URI checkedHttpsUri(String value, String label) {
        if (value == null || value.trim().isEmpty()) {
            throw new IllegalArgumentException(label + " is required.");
        }
        URI uri;
        try {
            uri = new URI(value.trim());
        } catch (Exception error) {
            throw new IllegalArgumentException(label + " is not a valid URL.");
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null) {
            throw new IllegalArgumentException(label + " must be an HTTPS URL without embedded credentials.");
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException(label + " must not include a query string or fragment.");
        }
        String path = uri.getRawPath();
        if (path == null || path.isEmpty() || "/".equals(path)) {
            throw new IllegalArgumentException(label + " must include an API path.");
        }
        return uri;
    }

    private static boolean isHexKey(String value) {
        if (value == null) return false;
        String trimmed = value.trim();
        if (trimmed.length() != 64) return false;
        for (int index = 0; index < trimmed.length(); index++) {
            if (Character.digit(trimmed.charAt(index), 16) < 0) return false;
        }
        return true;
    }

    /**
     * Decode an endpoint or path protected by Ultima Panel's SDK string protection.
     * The profile token carries per-application key shares, mask, rotation, and KDF settings.
     * Returns null when the payload is invalid or tampered with.
     */
    public static String decodeProtectedEndpoint(
        String payload,
        String purpose,
        String profileToken,
        String productSlug
    ) {
        if (payload == null || payload.isEmpty() || profileToken == null || profileToken.isEmpty()) return null;
        try {
            byte[] profile = base64UrlDecode(profileToken);
            if (profile == null || profile.length != 99 || profile[0] != 1) return null;
            int kdfIndex = profile[1] & 0xff;
            int rotation = profile[2] & 7;
            if (kdfIndex > 2) return null;
            String label = toHex(Arrays.copyOfRange(profile, 3, 19));
            byte[] mask = Arrays.copyOfRange(profile, 19, 35);
            byte[] shareA = Arrays.copyOfRange(profile, 35, 67);
            byte[] shareB = Arrays.copyOfRange(profile, 67, 99);
            byte[] encoded = base64UrlDecode(payload);
            if (encoded == null || encoded.length < 29 || encoded.length > 4096) return null;
            byte[] blob = new byte[encoded.length];
            for (int index = 0; index < encoded.length; index++) {
                blob[index] = (byte) (
                    rotateRight(encoded[index] & 0xff, rotation) ^ (mask[index % 16] & 0xff)
                );
            }
            int ciphertextLength = blob.length - 12 - 16;
            if (ciphertextLength <= 0) return null;
            byte[] key = new byte[32];
            for (int index = 0; index < key.length; index++) {
                key[index] = (byte) (shareA[index] ^ shareB[index]);
            }
            String aad = "ultima-sdk-string:v2:" + label + ":" + (productSlug == null ? "" : productSlug) + ":" + purpose;
            String kdf = kdfIndex == 0 ? "HmacSHA256" : kdfIndex == 1 ? "HmacSHA384" : "HmacSHA512";
            Mac mac = Mac.getInstance(kdf);
            mac.init(new SecretKeySpec(key, kdf));
            byte[] derived = mac.doFinal(aad.getBytes(StandardCharsets.UTF_8));
            if (derived.length < 32) return null;
            byte[] aesKey = Arrays.copyOf(derived, 32);
            byte[] iv = Arrays.copyOfRange(blob, 0, 12);
            byte[] ciphertext = Arrays.copyOfRange(blob, 12, 12 + ciphertextLength);
            byte[] tag = Arrays.copyOfRange(blob, 12 + ciphertextLength, blob.length);
            byte[] combined = new byte[ciphertext.length + tag.length];
            System.arraycopy(ciphertext, 0, combined, 0, ciphertext.length);
            System.arraycopy(tag, 0, combined, ciphertext.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(aesKey, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(combined), StandardCharsets.UTF_8);
        } catch (Exception error) {
            return null;
        }
    }

    private static int rotateRight(int value, int amount) {
        int shift = amount & 7;
        return shift == 0
            ? value & 0xff
            : (((value & 0xff) >>> shift) | ((value & 0xff) << (8 - shift))) & 0xff;
    }

    private ValidationResult requestLicense(URI uri, String path, String key, String stableHwid) {
        ValidationResult result = new ValidationResult(config.appVersion, config.heartbeatIntervalSeconds);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("key", key == null ? "" : key);
        payload.put("hwid", stableHwid == null ? "" : stableHwid);
        payload.put("product", config.productSlug);
        payload.put("appVersion", config.appVersion);
        final String plainBody = Json.stringify(payload);

        try {
            if (!path.equals(uri.getRawPath())) throw new IOException("Endpoint path does not match the signing path.");
            for (int attempt = 0; attempt < 2; attempt++) {
                result = new ValidationResult(config.appVersion, config.heartbeatIntervalSeconds);
                String requestBody;
                if (config.requireEncryption) {
                    try {
                        requestBody = encryptBody(plainBody, path);
                    } catch (Exception error) {
                        result.code = "client_error";
                        result.message = "Could not encrypt the request.";
                        return result;
                    }
                } else {
                    requestBody = plainBody;
                }
                String timestamp = Long.toString(System.currentTimeMillis() / 1000L + serverTimeOffsetSeconds);
                String nonce = makeNonce();
                String signature = makeSignature(path, timestamp, nonce, requestBody);
                if (nonce == null || signature == null) {
                    result.code = "client_error";
                    result.message = "Could not create the request signature.";
                    return result;
                }

                HttpURLConnection connection = null;
                int httpStatus;
                String responseBody;
                String responseTimestamp = null;
                String responseNonce = null;
                String responseSignature = null;
                try {
                    connection = (HttpURLConnection) uri.toURL().openConnection();
                    connection.setRequestMethod("POST");
                    connection.setConnectTimeout(config.connectTimeoutMs);
                    connection.setReadTimeout(config.readTimeoutMs);
                    connection.setInstanceFollowRedirects(false);
                    connection.setUseCaches(false);
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setRequestProperty("Accept", "application/json");
                    connection.setRequestProperty("User-Agent", "UltimaSDK-Java/1.0");
                    connection.setRequestProperty("X-Ultima-Timestamp", timestamp);
                    connection.setRequestProperty("X-Ultima-Nonce", nonce);
                    connection.setRequestProperty("X-Ultima-Signature", signature);
                    byte[] requestBytes = requestBody.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(requestBytes);
                    }
                    httpStatus = connection.getResponseCode();
                    responseTimestamp = connection.getHeaderField("X-Ultima-Response-Timestamp");
                    responseNonce = connection.getHeaderField("X-Ultima-Response-Nonce");
                    responseSignature = connection.getHeaderField("X-Ultima-Response-Signature");
                    InputStream input = (httpStatus >= 200 && httpStatus < 300)
                        ? connection.getInputStream()
                        : connection.getErrorStream();
                    responseBody = readLimited(input);
                } catch (IOException error) {
                    result.code = "network_error";
                    result.message = error.getMessage() != null ? error.getMessage() : "Network request failed.";
                    return result;
                } finally {
                    if (connection != null) connection.disconnect();
                }

                boolean signedResponse = hasResponseSignatureHeaders(responseTimestamp, responseNonce, responseSignature);
                if (signedResponse) {
                    if (!verifyResponseSignature(path, responseBody, responseTimestamp, responseNonce, responseSignature, nonce)) {
                        result.code = "invalid_response_signature";
                        result.message = "The server response signature is invalid.";
                        return result;
                    }
                } else if (httpStatus >= 200 && httpStatus < 300) {
                    result.code = "invalid_response_signature";
                    result.message = "The server response signature is invalid.";
                    return result;
                }

                Map<String, Object> json;
                try {
                    json = parseResponse(responseBody, path, httpStatus);
                } catch (Json.ParseException error) {
                    result.code = "bad_response";
                    result.message = error.getMessage() != null
                        ? error.getMessage()
                        : "The server returned an invalid response.";
                    return result;
                }

                result.code = Json.string(json, "code", "unknown");
                result.message = Json.string(json, "message", "No response message.");
                result.valid = httpStatus >= 200 && httpStatus < 300 && Json.bool(json, "valid", false);
                Map<String, Object> application = Json.object(json.get("application"));
                if (application != null) {
                    result.currentVersion = Json.string(application, "currentVersion", result.currentVersion);
                    result.forceUpdateUrl = Json.string(application, "forceUpdateUrl", result.forceUpdateUrl);
                    result.heartbeatIntervalSeconds = Json.integer(
                        application, "heartbeatIntervalSeconds", result.heartbeatIntervalSeconds
                    );
                    Map<String, Object> remoteConfig = Json.object(application.get("remoteConfig"));
                    if (remoteConfig != null) result.remoteConfig = remoteConfig;
                }
                Map<String, Object> license = Json.object(json.get("license"));
                if (license != null) result.license = license;

                Long serverTime = Json.longValue(json, "serverTime");
                boolean clockSkew = result.code.equals("signature_required") || result.code.equals("invalid_signature");
                if (attempt == 0 && clockSkew && serverTime != null) {
                    long nowSeconds = System.currentTimeMillis() / 1000L;
                    serverTimeOffsetSeconds = serverTime.longValue() - nowSeconds;
                    continue;
                }
                return result;
            }
            return result;
        } catch (Exception error) {
            result.code = "client_error";
            result.message = error.getMessage() != null ? error.getMessage() : "Could not prepare the request.";
            return result;
        }
    }

    static boolean hasResponseSignatureHeaders(String timestamp, String nonce, String signature) {
        return timestamp != null && !timestamp.isEmpty()
            && nonce != null && !nonce.isEmpty()
            && signature != null && !signature.isEmpty();
    }

    boolean verifyResponseSignature(
        String path,
        String body,
        String timestamp,
        String nonce,
        String signature,
        String requestNonce
    ) {
        try {
            if (timestamp == null || timestamp.isEmpty() || timestamp.length() > 16) return false;
            if (nonce == null || signature == null || requestNonce == null || !requestNonce.equals(nonce)) return false;
            for (int index = 0; index < timestamp.length(); index++) {
                if (!Character.isDigit(timestamp.charAt(index))) return false;
            }
            byte[] signatureBytes = base64UrlDecode(signature);
            byte[] publicKeyDer = base64UrlDecode(config.responsePublicKeySpki);
            if (signatureBytes == null || publicKeyDer == null) return false;
            PublicKey publicKey = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(publicKeyDer));
            String canonical = "ultima-response-v1\nPOST\n" + path + "\n" + timestamp + "\n" + nonce + "\n"
                + sha256Hex(body.getBytes(StandardCharsets.UTF_8));
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(publicKey);
            verifier.update(canonical.getBytes(StandardCharsets.UTF_8));
            return verifier.verify(signatureBytes);
        } catch (Exception error) {
            return false;
        }
    }

    private Map<String, Object> parseResponse(String responseBody, String path, int httpStatus)
        throws Json.ParseException {
        Object parsed = Json.parse(responseBody);
        Map<String, Object> json = Json.object(parsed);
        if (json == null) throw new Json.ParseException("The server returned an invalid response.");
        if (!config.requireEncryption) return json;

        Long version = Json.longValue(json, "v");
        String iv = Json.string(json, "iv", "");
        String ciphertext = Json.string(json, "ciphertext", "");
        String tag = Json.string(json, "tag", "");
        boolean envelope = version != null && version.longValue() == 1L
            && !iv.isEmpty() && !ciphertext.isEmpty() && !tag.isEmpty();
        if (!envelope) {
            if (httpStatus < 200 || httpStatus >= 300) return json;
            throw new Json.ParseException("Encrypted response envelope is missing.");
        }
        String decrypted = decryptBody(responseBody, path);
        if (decrypted == null) throw new Json.ParseException("Could not decrypt the server response.");
        Map<String, Object> inner = Json.object(Json.parse(decrypted));
        if (inner == null) throw new Json.ParseException("The decrypted response is invalid.");
        return inner;
    }

    private static String readLimited(InputStream stream) throws IOException {
        if (stream == null) return "";
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) throw new IOException("Response exceeds the size limit.");
                output.write(buffer, 0, read);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static byte[] hexToBytes(String value) {
        if (value == null || value.length() % 2 != 0) return new byte[0];
        byte[] output = new byte[value.length() / 2];
        for (int index = 0; index < output.length; index++) {
            int high = Character.digit(value.charAt(index * 2), 16);
            int low = Character.digit(value.charAt(index * 2 + 1), 16);
            if (high < 0 || low < 0) return new byte[0];
            output[index] = (byte) ((high << 4) | low);
        }
        return output;
    }

    private static String toHex(byte[] data) {
        StringBuilder builder = new StringBuilder(data.length * 2);
        for (byte value : data) {
            builder.append(Character.forDigit((value >>> 4) & 0x0f, 16));
            builder.append(Character.forDigit(value & 0x0f, 16));
        }
        return builder.toString();
    }

    private static final char[] BASE64_URL_ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();

    private static String base64UrlEncode(byte[] data) {
        StringBuilder builder = new StringBuilder((data.length * 4 + 2) / 3);
        for (int index = 0; index < data.length; index += 3) {
            int first = data[index] & 0xff;
            int second = index + 1 < data.length ? data[index + 1] & 0xff : 0;
            int third = index + 2 < data.length ? data[index + 2] & 0xff : 0;
            builder.append(BASE64_URL_ALPHABET[first >>> 2]);
            builder.append(BASE64_URL_ALPHABET[((first & 0x03) << 4) | (second >>> 4)]);
            if (index + 1 < data.length) {
                builder.append(BASE64_URL_ALPHABET[((second & 0x0f) << 2) | (third >>> 6)]);
            }
            if (index + 2 < data.length) builder.append(BASE64_URL_ALPHABET[third & 0x3f]);
        }
        return builder.toString();
    }

    private static byte[] base64UrlDecode(String value) {
        if (value == null || value.isEmpty() || value.length() % 4 == 1 || value.length() > 65536) return null;
        int outputLength = (value.length() * 3) / 4;
        byte[] output = new byte[outputLength];
        int buffer = 0;
        int bits = 0;
        int index = 0;
        for (int position = 0; position < value.length(); position++) {
            char current = value.charAt(position);
            int digit;
            if (current >= 'A' && current <= 'Z') digit = current - 'A';
            else if (current >= 'a' && current <= 'z') digit = current - 'a' + 26;
            else if (current >= '0' && current <= '9') digit = current - '0' + 52;
            else if (current == '-') digit = 62;
            else if (current == '_') digit = 63;
            else return null;
            buffer = (buffer << 6) | digit;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                if (index >= output.length) return null;
                output[index++] = (byte) ((buffer >>> bits) & 0xff);
            }
        }
        if (index != output.length || (bits > 0 && (buffer & ((1 << bits) - 1)) != 0)) return null;
        return output;
    }

    private static String sha256Hex(byte[] data) throws Exception {
        return toHex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    private static String makeNonce() {
        byte[] bytes = new byte[18];
        RANDOM.nextBytes(bytes);
        return base64UrlEncode(bytes);
    }

    private String makeSignature(String path, String timestamp, String nonce, String body) {
        try {
            byte[] key = hexToBytes(config.hmacKeyHex);
            if (key.length == 0) return null;
            String canonical = "POST\n" + path + "\n" + timestamp + "\n" + nonce + "\n"
                + sha256Hex(body.getBytes(StandardCharsets.UTF_8));
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return toHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            return null;
        }
    }

    private static String requestAad(String path, String direction) {
        return "POST\n" + path + "\n" + direction;
    }

    private String encryptBody(String plain, String path) throws Exception {
        byte[] key = hexToBytes(config.encryptionKeyHex);
        if (key.length != 32) throw new IOException("Invalid encryption key.");
        byte[] iv = new byte[12];
        RANDOM.nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(requestAad(path, "request").getBytes(StandardCharsets.UTF_8));
        byte[] sealed = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        if (sealed.length < 16) throw new IOException("Encryption failed.");
        byte[] ciphertext = Arrays.copyOfRange(sealed, 0, sealed.length - 16);
        byte[] tag = Arrays.copyOfRange(sealed, sealed.length - 16, sealed.length);
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("v", Integer.valueOf(1));
        envelope.put("iv", base64UrlEncode(iv));
        envelope.put("ciphertext", base64UrlEncode(ciphertext));
        envelope.put("tag", base64UrlEncode(tag));
        return Json.stringify(envelope);
    }

    private String decryptBody(String encrypted, String path) {
        try {
            Map<String, Object> envelope = Json.object(Json.parse(encrypted));
            if (envelope == null) return null;
            Long version = Json.longValue(envelope, "v");
            if (version == null || version.longValue() != 1L) return null;
            byte[] key = hexToBytes(config.encryptionKeyHex);
            if (key.length != 32) return null;
            byte[] iv = base64UrlDecode(Json.string(envelope, "iv", ""));
            byte[] ciphertext = base64UrlDecode(Json.string(envelope, "ciphertext", ""));
            byte[] tag = base64UrlDecode(Json.string(envelope, "tag", ""));
            if (iv == null || ciphertext == null || tag == null) return null;
            if (iv.length != 12 || tag.length != 16 || ciphertext.length > MAX_CIPHERTEXT_BYTES) return null;
            byte[] combined = new byte[ciphertext.length + tag.length];
            System.arraycopy(ciphertext, 0, combined, 0, ciphertext.length);
            System.arraycopy(tag, 0, combined, ciphertext.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(requestAad(path, "response").getBytes(StandardCharsets.UTF_8));
            byte[] plain = cipher.doFinal(combined);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception error) {
            return null;
        }
    }

    static final class Json {
        static final class ParseException extends Exception {
            private static final long serialVersionUID = 1L;

            ParseException(String message) {
                super(message);
            }
        }

        private final String input;
        private int index;
        private int depth;

        private Json(String input) {
            this.input = input;
        }

        static Object parse(String text) throws ParseException {
            if (text == null) throw new ParseException("Empty JSON response.");
            Json parser = new Json(text);
            Object value = parser.readValue();
            parser.skipWhitespace();
            if (parser.index != text.length()) throw new ParseException("Unexpected data after JSON value.");
            return value;
        }

        private void skipWhitespace() {
            while (index < input.length()) {
                char current = input.charAt(index);
                if (current == ' ' || current == '\n' || current == '\r' || current == '\t') {
                    index++;
                } else {
                    break;
                }
            }
        }

        private void enter() throws ParseException {
            depth++;
            if (depth > 32) throw new ParseException("JSON is nested too deeply.");
        }

        private Object readValue() throws ParseException {
            skipWhitespace();
            if (index >= input.length()) throw new ParseException("Unexpected end of JSON.");
            char current = input.charAt(index);
            if (current == '{') return readObject();
            if (current == '[') return readArray();
            if (current == '"') return readString();
            if (current == 't' && input.startsWith("true", index)) {
                index += 4;
                return Boolean.TRUE;
            }
            if (current == 'f' && input.startsWith("false", index)) {
                index += 5;
                return Boolean.FALSE;
            }
            if (current == 'n' && input.startsWith("null", index)) {
                index += 4;
                return null;
            }
            if (current == '-' || (current >= '0' && current <= '9')) return readNumber();
            throw new ParseException("Invalid JSON value.");
        }

        private Map<String, Object> readObject() throws ParseException {
            enter();
            index++;
            Map<String, Object> object = new LinkedHashMap<>();
            skipWhitespace();
            if (index < input.length() && input.charAt(index) == '}') {
                index++;
                depth--;
                return object;
            }
            while (true) {
                skipWhitespace();
                if (index >= input.length() || input.charAt(index) != '"') {
                    throw new ParseException("Expected a JSON object key.");
                }
                String key = readString();
                skipWhitespace();
                if (index >= input.length() || input.charAt(index) != ':') {
                    throw new ParseException("Expected ':' in JSON object.");
                }
                index++;
                Object value = readValue();
                object.put(key, value);
                skipWhitespace();
                if (index >= input.length()) throw new ParseException("Unterminated JSON object.");
                char next = input.charAt(index++);
                if (next == '}') {
                    depth--;
                    return object;
                }
                if (next != ',') throw new ParseException("Expected ',' or '}' in JSON object.");
            }
        }

        private List<Object> readArray() throws ParseException {
            enter();
            index++;
            List<Object> array = new ArrayList<>();
            skipWhitespace();
            if (index < input.length() && input.charAt(index) == ']') {
                index++;
                depth--;
                return array;
            }
            while (true) {
                array.add(readValue());
                skipWhitespace();
                if (index >= input.length()) throw new ParseException("Unterminated JSON array.");
                char next = input.charAt(index++);
                if (next == ']') {
                    depth--;
                    return array;
                }
                if (next != ',') throw new ParseException("Expected ',' or ']' in JSON array.");
            }
        }

        private String readString() throws ParseException {
            index++;
            StringBuilder builder = new StringBuilder();
            while (index < input.length()) {
                char current = input.charAt(index++);
                if (current == '"') return builder.toString();
                if (current < 0x20) throw new ParseException("Control character in JSON string.");
                if (current != '\\') {
                    builder.append(current);
                    continue;
                }
                if (index >= input.length()) throw new ParseException("Unterminated JSON escape.");
                char escape = input.charAt(index++);
                switch (escape) {
                    case '"': builder.append('"'); break;
                    case '\\': builder.append('\\'); break;
                    case '/': builder.append('/'); break;
                    case 'b': builder.append('\b'); break;
                    case 'f': builder.append('\f'); break;
                    case 'n': builder.append('\n'); break;
                    case 'r': builder.append('\r'); break;
                    case 't': builder.append('\t'); break;
                    case 'u': {
                        if (index + 4 > input.length()) throw new ParseException("Invalid unicode escape.");
                        int code = 0;
                        for (int digitIndex = 0; digitIndex < 4; digitIndex++) {
                            int digit = Character.digit(input.charAt(index++), 16);
                            if (digit < 0) throw new ParseException("Invalid unicode escape.");
                            code = (code << 4) | digit;
                        }
                        builder.append((char) code);
                        break;
                    }
                    default:
                        throw new ParseException("Invalid JSON escape.");
                }
            }
            throw new ParseException("Unterminated JSON string.");
        }

        private Number readNumber() throws ParseException {
            int start = index;
            if (input.charAt(index) == '-') index++;
            if (index >= input.length()) throw new ParseException("Invalid JSON number.");
            char first = input.charAt(index);
            if (first == '0') {
                index++;
            } else if (first >= '1' && first <= '9') {
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
            } else {
                throw new ParseException("Invalid JSON number.");
            }
            boolean floating = false;
            if (index < input.length() && input.charAt(index) == '.') {
                floating = true;
                index++;
                int fractionStart = index;
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
                if (index == fractionStart) throw new ParseException("Invalid JSON number.");
            }
            if (index < input.length() && (input.charAt(index) == 'e' || input.charAt(index) == 'E')) {
                floating = true;
                index++;
                if (index < input.length() && (input.charAt(index) == '+' || input.charAt(index) == '-')) index++;
                int exponentStart = index;
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
                if (index == exponentStart) throw new ParseException("Invalid JSON number.");
            }
            String token = input.substring(start, index);
            try {
                if (floating) {
                    double value = Double.parseDouble(token);
                    if (Double.isNaN(value) || Double.isInfinite(value)) throw new ParseException("Invalid JSON number.");
                    return Double.valueOf(value);
                }
                return Long.valueOf(Long.parseLong(token));
            } catch (NumberFormatException error) {
                try {
                    double value = Double.parseDouble(token);
                    if (Double.isNaN(value) || Double.isInfinite(value)) throw new ParseException("Invalid JSON number.");
                    return Double.valueOf(value);
                } catch (NumberFormatException ignored) {
                    throw new ParseException("Invalid JSON number.");
                }
            }
        }

        static String stringify(Object value) {
            StringBuilder builder = new StringBuilder();
            writeValue(builder, value);
            return builder.toString();
        }

        private static void writeValue(StringBuilder builder, Object value) {
            if (value == null) {
                builder.append("null");
            } else if (value instanceof String) {
                writeString(builder, (String) value);
            } else if (value instanceof Boolean) {
                builder.append(value.toString());
            } else if (value instanceof Number) {
                if (value instanceof Double || value instanceof Float) {
                    double number = ((Number) value).doubleValue();
                    builder.append(Double.isNaN(number) || Double.isInfinite(number) ? "null" : Double.toString(number));
                } else {
                    builder.append(value.toString());
                }
            } else if (value instanceof Map) {
                builder.append('{');
                boolean first = true;
                for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                    if (!first) builder.append(',');
                    first = false;
                    writeString(builder, String.valueOf(entry.getKey()));
                    builder.append(':');
                    writeValue(builder, entry.getValue());
                }
                builder.append('}');
            } else if (value instanceof List) {
                builder.append('[');
                boolean first = true;
                for (Object item : (List<?>) value) {
                    if (!first) builder.append(',');
                    first = false;
                    writeValue(builder, item);
                }
                builder.append(']');
            } else {
                writeString(builder, String.valueOf(value));
            }
        }

        private static void writeString(StringBuilder builder, String value) {
            builder.append('"');
            for (int index = 0; index < value.length(); index++) {
                char current = value.charAt(index);
                switch (current) {
                    case '"': builder.append("\\\""); break;
                    case '\\': builder.append("\\\\"); break;
                    case '\b': builder.append("\\b"); break;
                    case '\f': builder.append("\\f"); break;
                    case '\n': builder.append("\\n"); break;
                    case '\r': builder.append("\\r"); break;
                    case '\t': builder.append("\\t"); break;
                    default:
                        if (current < 0x20) {
                            builder.append(String.format("\\u%04x", (int) current));
                        } else {
                            builder.append(current);
                        }
                }
            }
            builder.append('"');
        }

        @SuppressWarnings("unchecked")
        static Map<String, Object> object(Object value) {
            return value instanceof Map ? (Map<String, Object>) value : null;
        }

        static String string(Map<String, Object> object, String key, String fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof String ? (String) value : fallback;
        }

        static boolean bool(Map<String, Object> object, String key, boolean fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof Boolean ? ((Boolean) value).booleanValue() : fallback;
        }

        static int integer(Map<String, Object> object, String key, int fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof Number ? ((Number) value).intValue() : fallback;
        }

        static Long longValue(Map<String, Object> object, String key) {
            if (object == null) return null;
            Object value = object.get(key);
            return value instanceof Number ? Long.valueOf(((Number) value).longValue()) : null;
        }
    }

}
