#include "ultima/license_client.hpp"

#include <iostream>
#include <stdexcept>
#include <string>

namespace {

const char* kKeyHex = "0000000000000000000000000000000000000000000000000000000000000000";
const char* kProtectedToken =
    "AQAFBpWaQyDO-Viw8TRghKFnQuzs0XZ67II1EPB218WHtsLZi8waJsUo7fiTgs_g8YzkThFMS2XBXfa_B6XsGyviyyRHa7D2aSnUmdwrzAomky-bx0_hGmI8hVSM8tJvk04o";
const char* kProtectedEndpoint =
    "W4y1OY3lwHRkBEH5JbAK2m6hEB5qNX2JlsEK-s88Z9jZvY4u0oOumyeGm-cOmcCUPcPAX_uA6ZNXNtB62pm9STzHbG1XdsFxcmZ60gTvNhVGc9xcxV93iZQsd_KFrs_h7g";

int failures = 0;

void require(bool condition, const std::string& message) {
    if (!condition) {
        std::cerr << "FAIL: " << message << "\n";
        failures++;
    }
}

template <typename Function>
void expectInvalidArgument(Function function, const std::string& message) {
    try {
        function();
    } catch (const std::invalid_argument&) {
        return;
    }
    require(false, message);
}

ultima::LicenseClientConfig validConfig() {
    ultima::LicenseClientConfig config;
    config.validate_endpoint =
        "https://panel.example.com/api/v1/projects/p/applications/app/validate";
    config.heartbeat_endpoint =
        "https://panel.example.com/api/v1/projects/p/applications/app/heartbeat";
    config.product_slug = "app";
    config.app_version = "1.2.3";
    config.hmac_key_hex = kKeyHex;
    config.response_public_key_spki = "AAAA";
    config.heartbeat_interval_seconds = 45;
    return config;
}

} // namespace

int main() {
    require(
        ultima::detail::pathFromUrl("https://panel.example.com/api/v1/projects/p/validate") ==
            "/api/v1/projects/p/validate",
        "pathFromUrl should extract the pathname."
    );
    expectInvalidArgument(
        [] { ultima::detail::pathFromUrl("http://panel.example.com/api/validate"); },
        "http URL should be rejected."
    );
    expectInvalidArgument(
        [] { ultima::detail::pathFromUrl("https://user:pass@panel.example.com/api/validate"); },
        "URL with userinfo should be rejected."
    );
    expectInvalidArgument(
        [] { ultima::detail::pathFromUrl("https://panel.example.com/api/validate?x=1"); },
        "URL with query string should be rejected."
    );

    require(
        ultima::detail::requestCanonical("/api/validate", "123", "nonce", "") ==
            "POST\n/api/validate\n123\nnonce\n"
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "requestCanonical should sign path, timestamp, nonce, and body hash."
    );

    ultima::LicenseClient client(validConfig());
    require(client.config().product_slug == "app", "config should be preserved.");

    require(
        ultima::decodeProtectedSdkString(
            kProtectedEndpoint,
            "validate-url",
            kProtectedToken,
            "app"
        ) == "https://panel.example.com/api/v1/projects/p/applications/app/validate",
        "decodeProtectedSdkString should decode a panel-protected endpoint."
    );
    require(
        ultima::decodeProtectedSdkString(
            kProtectedEndpoint,
            "heartbeat-url",
            kProtectedToken,
            "app"
        ).empty(),
        "protected strings should be bound to their purpose."
    );
    require(
        ultima::decodeProtectedSdkString(
            kProtectedEndpoint,
            "validate-url",
            kKeyHex,
            "app"
        ).empty(),
        "a malformed protected profile should fail closed."
    );

    {
        auto config = validConfig();
        config.validate_endpoint = "http://panel.example.com/api/validate";
        expectInvalidArgument([&] { ultima::LicenseClient rejected(config); }, "HTTP endpoint should be rejected.");
    }
    {
        auto config = validConfig();
        config.hmac_key_hex = "abcd";
        expectInvalidArgument([&] { ultima::LicenseClient rejected(config); }, "Short HMAC key should be rejected.");
    }
    {
        auto config = validConfig();
        config.require_encryption = true;
        expectInvalidArgument([&] { ultima::LicenseClient rejected(config); }, "Encryption requires a 64-hex key.");
    }
    {
        auto config = validConfig();
        config.response_public_key_spki.clear();
        expectInvalidArgument([&] { ultima::LicenseClient rejected(config); }, "Response public key is required.");
    }

    if (failures == 0) {
        std::cout << "license_client_test passed\n";
        return 0;
    }
    return 1;
}
