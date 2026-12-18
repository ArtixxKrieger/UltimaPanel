# Ultima License SDK — Java / Android

Reusable Java 8+ / Android client for the Ultima Panel HTTPS/JSON license API. It handles:

- HMAC-SHA256 request signing, timestamps, nonces, and clock-skew retry
- Optional AES-256-GCM request/response envelopes
- ECDSA P-256 signed-response verification
- HTTPS enforcement, redirect blocking, response size limits, and JSON parsing with no third-party dependencies

## Install

From this directory, publish to your local Maven repository:

```bash
mvn -q -DskipTests install
```

Or publish to GitHub Packages (configure a `~/.m2/settings.xml` server with a GitHub token that has `write:packages`):

```bash
mvn -q -DskipTests deploy
```

Then add the dependency:

```kotlin
// Gradle
repositories {
    mavenLocal()
    maven {
        url = uri("https://maven.pkg.github.com/ArtixxKrieger/UltimaPanel")
        credentials {
            username = System.getenv("GITHUB_ACTOR")
            password = System.getenv("GITHUB_TOKEN")
        }
    }
}
dependencies {
    implementation("com.ultimapanel:ultima-license-sdk:1.0.0")
}
```

```xml
<dependency>
  <groupId>com.ultimapanel</groupId>
  <artifactId>ultima-license-sdk</artifactId>
  <version>1.0.0</version>
</dependency>
```

## Configure and call

Copy the values from **Ultima Panel → SDK & API → Generic SDK config** into your app configuration
(BuildConfig, resources, or a generated config file):

```java
UltimaLicenseClient client = new UltimaLicenseClient(
    UltimaLicenseClient.Config.builder()
        .validateEndpoint("https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/validate")
        .heartbeatEndpoint("https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/heartbeat")
        .productSlug("APP_SLUG")
        .appVersion("1.0.0")
        .hmacKeyHex("YOUR_64_HEX_HMAC_KEY")
        .encryptionKeyHex("") // required when requireEncryption is true
        .responsePublicKeySpki("YOUR_RESPONSE_PUBLIC_KEY")
        .requireEncryption(false)
        .heartbeatIntervalSeconds(60)
        .build()
);

// Blocking calls: run off the UI thread.
UltimaLicenseClient.ValidationResult result = client.validateLicense(licenseKey, stableHwid);
if (result.valid) {
    // license is valid
} else {
    // result.code and result.message describe the rejection
}
```

The same class is available as a standalone generated file from the panel's SDK generator if you
prefer zero build-system setup.

When the application has **Encrypt SDK endpoints and signing paths** enabled (default), the panel's
Generic SDK config snippet uses `UltimaLicenseClient.decodeProtectedEndpoint(...)` to decrypt the
panel URL at runtime. For example:

```java
String productSlug = "APP_SLUG";
String hmacKeyHex = "YOUR_64_HEX_HMAC_KEY";
String profileToken = "PROFILE_TOKEN";
UltimaLicenseClient client = new UltimaLicenseClient(
    UltimaLicenseClient.Config.builder()
        .validateEndpoint(UltimaLicenseClient.decodeProtectedEndpoint(
            "ENCRYPTED_ENDPOINT_PAYLOAD", "validate-url", profileToken, productSlug))
        .heartbeatEndpoint(UltimaLicenseClient.decodeProtectedEndpoint(
            "ENCRYPTED_HEARTBEAT_PAYLOAD", "heartbeat-url", profileToken, productSlug))
        .productSlug(productSlug)
        .hmacKeyHex(hmacKeyHex)
        // ... remaining config
        .build()
);
```

The encrypted strings use AES-256-GCM and a per-application protection profile carried by the
profile token. Because the decoder and profile ship in the client, a determined analyst can recover
the URL from a binary or at runtime. This only raises the cost of casual static inspection; it is
not a secrecy or client-authentication boundary. If the application disables this option, use plain
URL strings instead. Regenerate the snippet after toggling the option or rotating application
secrets.

**Security note:** any HMAC/encryption key embedded in a distributed app can be extracted. These
controls raise the cost of casual tampering; they are not a secret trust boundary.
HMAC does not prove the client is official. Response-signature verification rejects a simple fake
server only when the app and verifier have not been patched. Keep authorization server-side; rotate
application secrets and regenerate clients after a leak.
