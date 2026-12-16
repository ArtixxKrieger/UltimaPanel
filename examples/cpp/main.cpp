#include <curl/curl.h>

#include <iostream>
#include <string>

#include "ultima/license_client.hpp"

int main(int argc, char** argv) {
    if (argc < 3) {
        std::cerr << "Usage: ultima_example <license-key> <stable-device-id> [heartbeat]\n";
        return 1;
    }
    const std::string licenseKey = argv[1];
    const std::string stableHwid = argv[2];
    const bool heartbeat = argc > 3 && std::string(argv[3]) == "heartbeat";

    curl_global_init(CURL_GLOBAL_DEFAULT);
    int exitCode = 1;
    try {
        ultima::LicenseClientConfig config;
        config.validate_endpoint =
            "https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/validate";
        config.heartbeat_endpoint =
            "https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/heartbeat";
        config.product_slug = "APP_SLUG";
        config.app_version = "1.0.0";
        config.hmac_key_hex = "YOUR_64_HEX_HMAC_KEY";
        config.encryption_key_hex = "";
        config.response_public_key_spki = "YOUR_RESPONSE_PUBLIC_KEY";
        config.require_encryption = false;
        config.heartbeat_interval_seconds = 60;

        ultima::LicenseClient client(config);
        const ultima::ValidationResult result = heartbeat
            ? client.heartbeatLicense(licenseKey, stableHwid)
            : client.validateLicense(licenseKey, stableHwid);
        std::cout << "valid=" << (result.valid ? "true" : "false")
                  << "\ncode=" << result.code
                  << "\nmessage=" << result.message
                  << "\ncurrentVersion=" << result.currentVersion
                  << "\nheartbeatIntervalSeconds=" << result.heartbeatIntervalSeconds
                  << "\nlicense=" << result.license.dump()
                  << "\nremoteConfig=" << result.remoteConfig.dump() << "\n";
        exitCode = result.valid ? 0 : 2;
    } catch (const std::exception& error) {
        std::cerr << "SDK error: " << error.what() << "\n";
    }
    curl_global_cleanup();
    return exitCode;
}
