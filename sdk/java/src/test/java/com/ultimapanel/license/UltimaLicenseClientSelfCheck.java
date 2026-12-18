package com.ultimapanel.license;

public final class UltimaLicenseClientSelfCheck {
    private static final String KEY_HEX =
        "0000000000000000000000000000000000000000000000000000000000000000";

    private UltimaLicenseClientSelfCheck() {}

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private static UltimaLicenseClient.Config.Builder validBuilder() {
        return UltimaLicenseClient.Config.builder()
            .validateEndpoint("https://panel.example.com/api/v1/projects/p/applications/app/validate")
            .heartbeatEndpoint("https://panel.example.com/api/v1/projects/p/applications/app/heartbeat")
            .productSlug("app")
            .appVersion("1.2.3")
            .hmacKeyHex(KEY_HEX)
            .responsePublicKeySpki("AAAA")
            .heartbeatIntervalSeconds(45);
    }

    private static void expectInvalid(UltimaLicenseClient.Config.Builder builder, String message) {
        try {
            builder.build();
        } catch (IllegalArgumentException expected) {
            return;
        }
        throw new AssertionError(message);
    }

    public static void main(String[] args) {
        UltimaLicenseClient.Config config = validBuilder().build();
        UltimaLicenseClient client = new UltimaLicenseClient(config);
        require(client != null, "client should construct from a valid config.");
        require(config.heartbeatIntervalSeconds == 45, "heartbeat interval should be preserved.");
        require(
            "https://panel.example.com/api/v1/projects/p/applications/app/validate".equals(
                UltimaLicenseClient.decodeProtectedEndpoint(
                    "Iwj4EeUwxb-IAEEj_8BAXuxYcpKtbdEJC3VZFRvjBqik9wOqlKDYgu099ChPNIAfrWGNCngqi0P2sAZWaDRnzRecQwT-1EnRSebRt9ZzoK-slNNNfmqRKks8yl2zqwJ2nQ",
                    "validate-url",
                    KEY_HEX,
                    "app"
                )
            ),
            "protected endpoint should decode."
        );
        require(
            UltimaLicenseClient.decodeProtectedEndpoint(
                "Iwj4EeUwxb-IAEEj_8BAXuxYcpKtbdEJC3VZFRvjBqik9wOqlKDYgu099ChPNIAfrWGNCngqi0P2sAZWaDRnzRecQwT-1EnRSebRt9ZzoK-slNNNfmqRKks8yl2zqwJ2nQ",
                "heartbeat-url",
                KEY_HEX,
                "app"
            ) == null,
            "protected strings should be bound to their purpose."
        );

        expectInvalid(validBuilder().validateEndpoint("http://panel.example.com/api/validate"), "HTTP endpoint should be rejected.");
        expectInvalid(validBuilder().validateEndpoint("https://panel.example.com/api/validate?x=1"), "query string should be rejected.");
        expectInvalid(validBuilder().validateEndpoint("https://user:pass@panel.example.com/api/validate"), "userinfo should be rejected.");
        expectInvalid(validBuilder().hmacKeyHex("abcd"), "short HMAC key should be rejected.");
        expectInvalid(validBuilder().requireEncryption(true), "encryption requires a 64-hex encryption key.");
        expectInvalid(validBuilder().responsePublicKeySpki(""), "response public key is required.");
        expectInvalid(validBuilder().productSlug(""), "product slug is required.");

        UltimaLicenseClient.Config encrypted = validBuilder()
            .requireEncryption(true)
            .encryptionKeyHex("1111111111111111111111111111111111111111111111111111111111111111")
            .build();
        require(encrypted.requireEncryption, "encrypted config should construct.");
        require(new UltimaLicenseClient(encrypted) != null, "encrypted client should construct.");

        System.out.println("UltimaLicenseClientSelfCheck passed");
    }
}
