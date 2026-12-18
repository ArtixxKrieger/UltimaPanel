# Ultima License SDK — C++

Reusable C++17 client library for the Ultima Panel HTTPS/JSON license API.

It provides:

- HMAC-SHA256 request signing with clock-skew retry
- Optional AES-256-GCM request/response envelopes
- ECDSA P-256 signed-response verification
- HTTPS verification via libcurl, response size limits, and JSON parsing via `nlohmann/json`

## Build and install

Requirements: CMake 3.16+, a C++17 compiler, libcurl, OpenSSL, and `nlohmann_json`.

```bash
cmake -S sdk/cpp -B build/ultima-license -DCMAKE_BUILD_TYPE=Release
cmake --build build/ultima-license --parallel
cmake --install build/ultima-license --prefix /usr/local
```

Run the SDK tests with `-DULTIMA_LICENSE_BUILD_TESTS=ON` and `ctest --test-dir build/ultima-license --output-on-failure`.

CMake exports the target `ultima::license` and installs `find_package(UltimaLicense CONFIG REQUIRED)`.

```cmake
find_package(UltimaLicense CONFIG REQUIRED)
target_link_libraries(my_app PRIVATE ultima::license)
```

Or add this directory directly with `add_subdirectory(sdk/cpp)` and link `ultima::license`.

## Configure and call

Copy the values from **Ultima Panel → SDK & API → Generic SDK config**:

```cpp
#include <curl/curl.h>
#include "ultima/license_client.hpp"

int main() {
    curl_global_init(CURL_GLOBAL_DEFAULT);

    ultima::LicenseClientConfig config;
    config.validate_endpoint =
        "https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/validate";
    config.heartbeat_endpoint =
        "https://YOUR-PANEL-DOMAIN/api/v1/projects/PROJECT_ID/applications/APP_SLUG/heartbeat";
    config.product_slug = "APP_SLUG";
    config.app_version = "1.0.0";
    config.hmac_key_hex = "YOUR_64_HEX_HMAC_KEY";
    config.encryption_key_hex = ""; // required when require_encryption is true
    config.response_public_key_spki = "YOUR_RESPONSE_PUBLIC_KEY";
    config.require_encryption = false;
    config.heartbeat_interval_seconds = 60;

    ultima::LicenseClient client(config); // throws std::invalid_argument on bad config
    ultima::ValidationResult result = client.validateLicense(licenseKey, stableHwid);
    // result.valid, result.code, result.message, result.license, result.remoteConfig

    curl_global_cleanup();
}
```

Call the helpers off the UI/render thread. The panel's SDK generator also still provides a
standalone single-header file if you do not want to use the library dependency.

When the application has **Encrypt SDK endpoints and signing paths** enabled (default), the panel's
Generic SDK config snippet uses `ultima::decodeProtectedSdkString(...)` to decrypt the panel URL at
runtime. For example:

```cpp
config.product_slug = "APP_SLUG";
config.hmac_key_hex = "YOUR_64_HEX_HMAC_KEY";
config.validate_endpoint = ultima::decodeProtectedSdkString(
    "ENCRYPTED_ENDPOINT_PAYLOAD", "validate-url", "PROFILE_TOKEN", config.product_slug);
config.heartbeat_endpoint = ultima::decodeProtectedSdkString(
    "ENCRYPTED_HEARTBEAT_PAYLOAD", "heartbeat-url", "PROFILE_TOKEN", config.product_slug);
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
