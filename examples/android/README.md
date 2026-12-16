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
   ```

3. Open `examples/android` in Android Studio, sync Gradle, and run the app on a device/emulator.

The sample stores a random stable installation ID in `SharedPreferences` and calls
`validateLicense(...)` / `heartbeatLicense(...)` off the UI thread. It uses plain framework
`android.app.Activity` views so it has no AndroidX dependency beyond the Android Gradle Plugin.

**Security note:** any HMAC/encryption key embedded in the app can be extracted; keep valuable
checks server-side where possible.
