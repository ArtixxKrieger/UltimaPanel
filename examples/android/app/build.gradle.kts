plugins {
    id("com.android.application")
}

fun prop(name: String, fallback: String): String = (project.findProperty(name) as String?) ?: fallback

fun quote(value: String): String = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.ultimapanel.example"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ultimapanel.example"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
        buildConfigField(
            "String",
            "ULTIMA_VALIDATE_ENDPOINT",
            quote(prop(
                "ultimaValidateEndpoint",
                "https://your-panel.example.com/api/v1/projects/PROJECT_ID/applications/APP_SLUG/validate",
            )),
        )
        buildConfigField(
            "String",
            "ULTIMA_HEARTBEAT_ENDPOINT",
            quote(prop(
                "ultimaHeartbeatEndpoint",
                "https://your-panel.example.com/api/v1/projects/PROJECT_ID/applications/APP_SLUG/heartbeat",
            )),
        )
        buildConfigField("String", "ULTIMA_PRODUCT_SLUG", quote(prop("ultimaProductSlug", "APP_SLUG")))
        buildConfigField("String", "ULTIMA_APP_VERSION", quote(prop("ultimaAppVersion", "1.0.0")))
        buildConfigField(
            "String",
            "ULTIMA_HMAC_KEY_HEX",
            quote(prop("ultimaHmacKeyHex", "0000000000000000000000000000000000000000000000000000000000000000")),
        )
        buildConfigField("String", "ULTIMA_ENCRYPTION_KEY_HEX", quote(prop("ultimaEncryptionKeyHex", "")))
        buildConfigField(
            "String",
            "ULTIMA_RESPONSE_PUBLIC_KEY_SPKI",
            quote(prop("ultimaResponsePublicKeySpki", "REPLACE_WITH_RESPONSE_PUBLIC_KEY")),
        )
        buildConfigField("boolean", "ULTIMA_REQUIRE_ENCRYPTION", prop("ultimaRequireEncryption", "false"))
        buildConfigField("int", "ULTIMA_HEARTBEAT_SECONDS", prop("ultimaHeartbeatSeconds", "60"))
        buildConfigField(
            "String",
            "ULTIMA_EXPECTED_SIGNING_CERT_SHA256",
            quote(prop("ultimaExpectedSigningCertSha256", "")),
        )
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

dependencies {
    implementation("com.ultimapanel:ultima-license-sdk:1.0.0")
}
