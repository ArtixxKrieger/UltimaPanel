#pragma once

#include <string>

#include <nlohmann/json.hpp>

namespace ultima {

struct LicenseClientConfig {
    std::string validate_endpoint;
    std::string heartbeat_endpoint;
    std::string product_slug;
    std::string app_version = "1.0.0";
    std::string hmac_key_hex;
    std::string encryption_key_hex;
    std::string response_public_key_spki;
    bool require_encryption = false;
    int heartbeat_interval_seconds = 60;
    long connect_timeout_seconds = 5;
    long request_timeout_seconds = 15;
};

struct ValidationResult {
    bool valid = false;
    std::string code = "unknown";
    std::string message = "No response message.";
    std::string currentVersion;
    std::string forceUpdateUrl;
    int heartbeatIntervalSeconds = 60;
    nlohmann::json remoteConfig = nlohmann::json::object();
    nlohmann::json license = nlohmann::json::object();
};

namespace detail {
// Parse and validate an HTTPS endpoint, returning its URL pathname.
std::string pathFromUrl(const std::string& endpoint);
// Canonical request string signed by HMAC-SHA256: POST\n<path>\n<timestamp>\n<nonce>\n<sha256(body)>.
std::string requestCanonical(
    const std::string& path,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& body
);
bool hasResponseSignatureHeaders(const std::string& timestamp, const std::string& nonce, const std::string& signature);
bool verifyResponseSignature(
    const std::string& path,
    const std::string& body,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& signature,
    const std::string& request_nonce,
    const std::string& response_public_key_spki
);
} // namespace detail

// Decode an endpoint or string protected by Ultima Panel's SDK string protection.
// The profile token carries per-application key shares, mask, rotation, and KDF settings.
// Returns an empty string when the payload is invalid or tampered with.
std::string decodeProtectedSdkString(
    const std::string& payload,
    const std::string& purpose,
    const std::string& profile_token,
    const std::string& product_slug
);

// Reusable Ultima API (HTTPS / JSON) license client.
// Call curl_global_init(CURL_GLOBAL_DEFAULT) once during app startup.
// Calls are blocking; run them off the UI/render thread.
class LicenseClient {
public:
    // Throws std::invalid_argument when the configuration is invalid.
    explicit LicenseClient(LicenseClientConfig config);

    ValidationResult validateLicense(const std::string& key, const std::string& stableHwid) const;
    ValidationResult heartbeatLicense(const std::string& key, const std::string& stableHwid) const;
    const LicenseClientConfig& config() const { return config_; }

private:
    ValidationResult requestLicense(
        const std::string& endpoint,
        const std::string& path,
        const std::string& key,
        const std::string& stableHwid
    ) const;

    LicenseClientConfig config_;
    std::string validate_path_;
    std::string heartbeat_path_;
};

} // namespace ultima
