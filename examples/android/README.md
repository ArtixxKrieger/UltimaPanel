# Android sample app

Minimal Android app showing how to consume `com.ultimapanel:ultima-license-sdk` from Gradle.

1. Publish the Java SDK to your local Maven repository:

   ```bash
   cd sdk/java
   mvn -q -DskipTests install
   ```

   Or publish/deploy it to GitHub Packages and add that Maven repository to
   `examples/android/settings.gradle.kts`.

2. Get the values from **Ultima Panel → SDK & API → Generic SDK config** and pass them as Gradle
   properties (for example in `~/.gradle/gradle.properties` or with `-P` flags):

   ```properties
   ultimaValidateEndpoint=https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/validate
   ultimaHeartbeatEndpoint=https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/heartbeat
   ultimaProductSlug=APP_SLUG
   ultimaAppVersion=1.0.0
   ultimaHmacKeyHex=YOUR_64_HEX_HMAC_KEY
   ultimaEncryptionKeyHex=
   ultimaResponsePublicKeySpki=YOUR_RESPONSE_PUBLIC_KEY
   ultimaRequireEncryption=false
   ultimaHeartbeatSeconds=60
# Optional: 64-character SHA-256 of the APK signing certificate; empty disables the pin.
ultimaExpectedSigningCertSha256=
   ```

3. Open `examples/android` in Android Studio, sync Gradle, and run the app on a device/emulator.

The sample stores only a random stable installation ID in `SharedPreferences`; it does not persist
the entered license key. Do not store license keys in plain `SharedPreferences` or logs. If an app
must remember a key, keep it private to the app and protect it with Android Keystore-backed storage
(or require the user to enter it again). The sample calls `validateLicense(...)` /
`heartbeatLicense(...)` off the UI thread. It uses plain framework
`android.app.Activity` views so it has no AndroidX dependency beyond the Android Gradle Plugin.
The optional certificate pin fails closed when configured and mismatched. Debugger, root, emulator,
and Frida indicators are displayed as local risk signals; they are not proof of a clean device and
can be bypassed by patching the app. Refresh the certificate pin whenever the release signing key
changes.

**Security note:** endpoint obfuscation and embedded HMAC/AES keys are recoverable from a distributed
app; HMAC does not prove that a request came from the official app. ECDSA response verification can
reject a simple fake server only while the client is unpatched and its verifier is intact. Keep
authorization server-side. Rotate application secrets and regenerate clients if an app build leaks.
