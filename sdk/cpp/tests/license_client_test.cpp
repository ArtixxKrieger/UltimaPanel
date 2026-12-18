#include "ultima/license_client.hpp"

#include <iostream>
#include <array>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/obj_mac.h>
#include <openssl/x509.h>
#include <stdexcept>
#include <string>
#include <vector>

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

std::string base64Url(const unsigned char* bytes, std::size_t size) {
    std::string output(4 * ((size + 2) / 3), '\0');
    const int written = EVP_EncodeBlock(reinterpret_cast<unsigned char*>(&output[0]), bytes, static_cast<int>(size));
    output.resize(static_cast<std::size_t>(written));
    for (char& value : output) {
        if (value == '+') value = '-';
        else if (value == '/') value = '_';
    }
    while (!output.empty() && output.back() == '=') output.pop_back();
    return output;
}

std::string sha256Hex(const std::string& value) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int size = 0;
    EVP_Digest(value.data(), value.size(), digest.data(), &size, EVP_sha256(), nullptr);
    static constexpr char digits[] = "0123456789abcdef";
    std::string output;
    for (unsigned int i = 0; i < size; ++i) {
        output.push_back(digits[digest[i] >> 4]);
        output.push_back(digits[digest[i] & 15]);
    }
    return output;
}

struct SignedTestVector { std::string publicKey; std::string signature; };

SignedTestVector signResponse(const std::string& path, const std::string& body, const std::string& timestamp,
                              const std::string& nonce, EVP_PKEY* privateKey) {
    const std::string canonical = "ultima-response-v1\nPOST\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
    EVP_MD_CTX* signer = EVP_MD_CTX_new();
    if (!signer || EVP_DigestSignInit(signer, nullptr, EVP_sha256(), nullptr, privateKey) != 1 ||
        EVP_DigestSignUpdate(signer, canonical.data(), canonical.size()) != 1) {
        if (signer) EVP_MD_CTX_free(signer);
        throw std::runtime_error("Could not initialize response signature test vector.");
    }
    std::size_t signatureSize = 0;
    if (EVP_DigestSignFinal(signer, nullptr, &signatureSize) != 1) {
        EVP_MD_CTX_free(signer);
        throw std::runtime_error("Could not size response signature test vector.");
    }
    std::vector<unsigned char> signature(signatureSize);
    if (EVP_DigestSignFinal(signer, signature.data(), &signatureSize) != 1) {
        EVP_MD_CTX_free(signer);
        throw std::runtime_error("Could not sign response test vector.");
    }
    EVP_MD_CTX_free(signer);
    int publicSize = i2d_PUBKEY(privateKey, nullptr);
    std::vector<unsigned char> publicKey(static_cast<std::size_t>(publicSize));
    unsigned char* publicCursor = publicKey.data();
    i2d_PUBKEY(privateKey, &publicCursor);
    return {base64Url(publicKey.data(), publicKey.size()), base64Url(signature.data(), signatureSize)};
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
    EVP_PKEY_CTX* keyContext = EVP_PKEY_CTX_new_id(EVP_PKEY_EC, nullptr);
    EVP_PKEY* signingKey = nullptr;
    require(keyContext && EVP_PKEY_keygen_init(keyContext) == 1 &&
        EVP_PKEY_CTX_set_ec_paramgen_curve_nid(keyContext, NID_X9_62_prime256v1) == 1 &&
        EVP_PKEY_keygen(keyContext, &signingKey) == 1,
        "P-256 test signing key should be generated.");
    if (keyContext) EVP_PKEY_CTX_free(keyContext);
    if (signingKey) {
        const std::string path = "/api/v1/projects/p/applications/app/validate";
        const std::string body = "{\"valid\":true}";
        const std::string timestamp = "1790000000";
        const std::string nonce = "0123456789abcdefghijklmnop";
        const auto vector = signResponse(path, body, timestamp, nonce, signingKey);
        require(ultima::detail::hasResponseSignatureHeaders(timestamp, nonce, vector.signature),
            "complete response signature headers should be present.");
        require(ultima::detail::verifyResponseSignature(path, body, timestamp, nonce, vector.signature, nonce, vector.publicKey),
            "valid signed response should verify.");
        require(!ultima::detail::hasResponseSignatureHeaders(timestamp, nonce, ""), "missing signature should fail closed.");
        require(!ultima::detail::verifyResponseSignature(path, body + " ", timestamp, nonce, vector.signature, nonce, vector.publicKey),
            "tampered body should fail.");
        require(!ultima::detail::verifyResponseSignature(path, body, timestamp, nonce, vector.signature, nonce + "x", vector.publicKey),
            "wrong request nonce should fail.");
        require(!ultima::detail::verifyResponseSignature(path, body, timestamp + "x", nonce, vector.signature, nonce, vector.publicKey),
            "malformed response timestamp should fail.");
        require(!ultima::detail::verifyResponseSignature(path, body, "1790000001", nonce, vector.signature, nonce, vector.publicKey),
            "altered response timestamp should fail.");
        require(!ultima::detail::verifyResponseSignature(path + "/wrong", body, timestamp, nonce, vector.signature, nonce, vector.publicKey),
            "wrong response path should fail.");
        require(!ultima::detail::verifyResponseSignature(path, body, timestamp, nonce, "%%%", nonce, vector.publicKey),
            "malformed signature should fail.");
        EVP_PKEY_CTX* wrongContext = EVP_PKEY_CTX_new_id(EVP_PKEY_EC, nullptr);
        EVP_PKEY* wrongKey = nullptr;
        if (wrongContext && EVP_PKEY_keygen_init(wrongContext) == 1 &&
            EVP_PKEY_CTX_set_ec_paramgen_curve_nid(wrongContext, NID_X9_62_prime256v1) == 1) {
            EVP_PKEY_keygen(wrongContext, &wrongKey);
        }
        if (wrongContext) EVP_PKEY_CTX_free(wrongContext);
        if (wrongKey) {
            const auto wrongVector = signResponse(path, body, timestamp, nonce, wrongKey);
            require(!ultima::detail::verifyResponseSignature(path, body, timestamp, nonce, vector.signature, nonce, wrongVector.publicKey),
                "wrong public key should fail.");
            EVP_PKEY_free(wrongKey);
        } else {
            require(false, "second P-256 test key should be generated.");
        }
        EVP_PKEY_free(signingKey);
    }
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
