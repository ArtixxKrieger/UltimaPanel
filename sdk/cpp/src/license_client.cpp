#include "ultima/license_client.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <climits>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <curl/curl.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <openssl/x509.h>

namespace ultima {
namespace {

constexpr std::size_t kMaxResponseBytes = 65'536;
constexpr std::size_t kMaxHeaderBytes = 65'536;
constexpr std::size_t kMaxJsonDepth = 32;

struct ResponseBuffer {
    std::string body;
    std::map<std::string, std::string> headers;
    std::size_t headerBytes = 0;
    bool tooLarge = false;
};

std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
    auto* buffer = static_cast<ResponseBuffer*>(output);
    if (count != 0 && size > kMaxResponseBytes / count) {
        buffer->tooLarge = true;
        return 0;
    }
    const std::size_t bytes = size * count;
    if (bytes > kMaxResponseBytes - buffer->body.size()) {
        buffer->tooLarge = true;
        return 0;
    }
    buffer->body.append(data, bytes);
    return bytes;
}

std::string trimHeaderValue(const std::string& value) {
    const auto first = value.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return {};
    const auto last = value.find_last_not_of(" \t\r\n");
    return value.substr(first, last - first + 1);
}

std::size_t appendHeader(char* data, std::size_t size, std::size_t count, void* output) {
    auto* buffer = static_cast<ResponseBuffer*>(output);
    if (count != 0 && size > kMaxHeaderBytes / count) {
        buffer->tooLarge = true;
        return 0;
    }
    const std::size_t bytes = size * count;
    if (bytes > kMaxHeaderBytes - buffer->headerBytes) {
        buffer->tooLarge = true;
        return 0;
    }
    buffer->headerBytes += bytes;
    const std::string line(data, bytes);
    const auto colon = line.find(':');
    if (colon != std::string::npos) {
        std::string name = line.substr(0, colon);
        std::transform(name.begin(), name.end(), name.begin(), [](unsigned char character) {
            return static_cast<char>(std::tolower(character));
        });
        buffer->headers[name] = trimHeaderValue(line.substr(colon + 1));
    }
    return bytes;
}

bool jsonDepthWithin(const std::string& text, std::size_t maxDepth) {
    std::size_t depth = 0;
    bool inString = false;
    bool escaped = false;
    for (char character : text) {
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (character == '\\') {
                escaped = true;
            } else if (character == '"') {
                inString = false;
            }
            continue;
        }
        if (character == '"') {
            inString = true;
        } else if (character == '{' || character == '[') {
            ++depth;
            if (depth > maxDepth) return false;
        } else if (character == '}' || character == ']') {
            if (depth == 0) return false;
            --depth;
        }
    }
    return !inString && depth == 0;
}

bool parseJsonLimited(const std::string& text, nlohmann::json& output) {
    if (!jsonDepthWithin(text, kMaxJsonDepth)) return false;
    try {
        output = nlohmann::json::parse(text);
        return true;
    } catch (const std::exception&) {
        return false;
    }
}

std::vector<unsigned char> fromHex(const std::string& value) {
    std::vector<unsigned char> output;
    if (value.size() % 2 != 0) return output;
    output.reserve(value.size() / 2);
    for (std::size_t index = 0; index < value.size(); index += 2) {
        try {
            output.push_back(static_cast<unsigned char>(std::stoul(value.substr(index, 2), nullptr, 16)));
        } catch (const std::exception&) {
            return {};
        }
    }
    return output;
}

std::string toHex(const unsigned char* data, std::size_t size) {
    std::ostringstream output;
    output << std::hex << std::setfill('0');
    for (std::size_t index = 0; index < size; ++index) {
        output << std::setw(2) << static_cast<unsigned int>(data[index]);
    }
    return output.str();
}

std::string base64UrlEncode(const unsigned char* data, std::size_t size) {
    if (size > static_cast<std::size_t>(INT_MAX)) return {};
    std::string output(4 * ((size + 2) / 3) + 1, '\0');
    const int written = EVP_EncodeBlock(
        reinterpret_cast<unsigned char*>(output.data()), data, static_cast<int>(size)
    );
    if (written < 0) return {};
    output.resize(static_cast<std::size_t>(written));
    while (!output.empty() && output.back() == '=') output.pop_back();
    for (char& value : output) {
        if (value == '+') value = '-';
        else if (value == '/') value = '_';
    }
    return output;
}

bool base64UrlDecode(const std::string& value, std::vector<unsigned char>& output) {
    std::string encoded = value;
    for (char& character : encoded) {
        if (character == '-') character = '+';
        else if (character == '_') character = '/';
    }
    if (encoded.size() % 4 == 1 || encoded.size() > 65536) return false;
    const std::size_t padding = (4 - encoded.size() % 4) % 4;
    encoded.append(padding, '=');
    output.resize((encoded.size() / 4) * 3);
    const int written = EVP_DecodeBlock(
        output.data(), reinterpret_cast<const unsigned char*>(encoded.data()), static_cast<int>(encoded.size())
    );
    if (written < 0 || static_cast<std::size_t>(written) < padding) return false;
    output.resize(static_cast<std::size_t>(written) - padding);
    return true;
}

std::string sha256Hex(const std::string& value) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (EVP_Digest(value.data(), value.size(), digest.data(), &length, EVP_sha256(), nullptr) != 1) return {};
    return toHex(digest.data(), length);
}

std::string makeNonce() {
    std::array<unsigned char, 18> bytes{};
    if (RAND_bytes(bytes.data(), static_cast<int>(bytes.size())) != 1) return {};
    return base64UrlEncode(bytes.data(), bytes.size());
}

bool verifyResponseSignatureInternal(
    const std::string& path,
    const std::string& body,
    const std::map<std::string, std::string>& headers,
    const std::string& requestNonce,
    const LicenseClientConfig& config
) {
    const auto timestampIter = headers.find("x-ultima-response-timestamp");
    const auto nonceIter = headers.find("x-ultima-response-nonce");
    const auto signatureIter = headers.find("x-ultima-response-signature");
    if (timestampIter == headers.end() || nonceIter == headers.end() || signatureIter == headers.end()) return false;
    const std::string& timestamp = timestampIter->second;
    const std::string& nonce = nonceIter->second;
    if (timestamp.empty() || timestamp.size() > 16 || nonce != requestNonce) return false;
    for (char character : timestamp) {
        if (!std::isdigit(static_cast<unsigned char>(character))) return false;
    }
    std::vector<unsigned char> signature;
    std::vector<unsigned char> publicKey;
    if (!base64UrlDecode(signatureIter->second, signature) ||
        !base64UrlDecode(config.response_public_key_spki, publicKey)) return false;
    if (signature.empty() || signature.size() > 256 || publicKey.empty() || publicKey.size() > 1024) return false;
    const std::string canonical =
        "ultima-response-v1\nPOST\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
    const unsigned char* keyBytes = publicKey.data();
    EVP_PKEY* key = d2i_PUBKEY(nullptr, &keyBytes, static_cast<long>(publicKey.size()));
    if (!key) return false;
    EVP_MD_CTX* context = EVP_MD_CTX_new();
    bool verified = false;
    if (context) {
        verified =
            EVP_DigestVerifyInit(context, nullptr, EVP_sha256(), nullptr, key) == 1 &&
            EVP_DigestVerify(
                context,
                signature.data(),
                signature.size(),
                reinterpret_cast<const unsigned char*>(canonical.data()),
                canonical.size()
            ) == 1;
        EVP_MD_CTX_free(context);
    }
    EVP_PKEY_free(key);
    return verified;
}

std::string makeSignature(
    const std::string& path,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& body,
    const LicenseClientConfig& config
) {
    const auto key = fromHex(config.hmac_key_hex);
    const std::string canonical =
        "POST\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (key.empty() || !HMAC(EVP_sha256(), key.data(), static_cast<int>(key.size()),
        reinterpret_cast<const unsigned char*>(canonical.data()), canonical.size(), digest.data(), &length)) {
        return {};
    }
    return toHex(digest.data(), length);
}

std::string requestAad(const std::string& path, const std::string& direction) {
    return "POST\n" + path + "\n" + direction;
}

bool encryptBody(const std::string& plain, const std::string& path, const LicenseClientConfig& config, std::string& output) {
    const auto key = fromHex(config.encryption_key_hex);
    std::array<unsigned char, 12> iv{};
    std::array<unsigned char, 16> tag{};
    if (key.size() != 32 || RAND_bytes(iv.data(), static_cast<int>(iv.size())) != 1) return false;
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return false;
    const std::string aad = requestAad(path, "request");
    std::string ciphertext(plain.size() + 16, '\0');
    int length = 0;
    int total = 0;
    bool ok = EVP_EncryptInit_ex(context, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_IVLEN, static_cast<int>(iv.size()), nullptr) == 1 &&
        EVP_EncryptInit_ex(context, nullptr, nullptr, key.data(), iv.data()) == 1 &&
        EVP_EncryptUpdate(context, nullptr, &length,
            reinterpret_cast<const unsigned char*>(aad.data()), static_cast<int>(aad.size())) == 1 &&
        EVP_EncryptUpdate(context, reinterpret_cast<unsigned char*>(ciphertext.data()), &length,
            reinterpret_cast<const unsigned char*>(plain.data()), static_cast<int>(plain.size())) == 1;
    total = length;
    if (ok) ok = EVP_EncryptFinal_ex(context,
        reinterpret_cast<unsigned char*>(ciphertext.data()) + total, &length) == 1;
    total += length;
    if (ok) ok = EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_GET_TAG, static_cast<int>(tag.size()), tag.data()) == 1;
    EVP_CIPHER_CTX_free(context);
    if (!ok) return false;
    ciphertext.resize(static_cast<std::size_t>(total));
    output = nlohmann::json{
        {"v", 1},
        {"iv", base64UrlEncode(iv.data(), iv.size())},
        {"ciphertext", base64UrlEncode(reinterpret_cast<const unsigned char*>(ciphertext.data()), ciphertext.size())},
        {"tag", base64UrlEncode(tag.data(), tag.size())}
    }.dump();
    return true;
}

bool decryptBody(const std::string& encrypted, const std::string& path, const LicenseClientConfig& config, std::string& output) {
    nlohmann::json envelope;
    if (!parseJsonLimited(encrypted, envelope)) return false;
    if (!envelope.is_object() || envelope.value("v", 0) != 1) return false;
    std::vector<unsigned char> key = fromHex(config.encryption_key_hex);
    std::vector<unsigned char> iv, ciphertext, tag;
    if (key.size() != 32 ||
        !base64UrlDecode(envelope.value("iv", std::string{}), iv) ||
        !base64UrlDecode(envelope.value("ciphertext", std::string{}), ciphertext) ||
        !base64UrlDecode(envelope.value("tag", std::string{}), tag) ||
        iv.size() != 12 || tag.size() != 16 || ciphertext.size() > 32768) return false;
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return false;
    const std::string aad = requestAad(path, "response");
    output.assign(ciphertext.size() + 16, '\0');
    int length = 0;
    int total = 0;
    bool ok = EVP_DecryptInit_ex(context, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_IVLEN, static_cast<int>(iv.size()), nullptr) == 1 &&
        EVP_DecryptInit_ex(context, nullptr, nullptr, key.data(), iv.data()) == 1 &&
        EVP_DecryptUpdate(context, nullptr, &length,
            reinterpret_cast<const unsigned char*>(aad.data()), static_cast<int>(aad.size())) == 1 &&
        EVP_DecryptUpdate(context, reinterpret_cast<unsigned char*>(output.data()), &length,
            ciphertext.data(), static_cast<int>(ciphertext.size())) == 1;
    total = length;
    if (ok) ok = EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_TAG, static_cast<int>(tag.size()), tag.data()) == 1;
    if (ok) ok = EVP_DecryptFinal_ex(context,
        reinterpret_cast<unsigned char*>(output.data()) + total, &length) == 1;
    total += length;
    EVP_CIPHER_CTX_free(context);
    if (!ok) return false;
    output.resize(static_cast<std::size_t>(total));
    return true;
}

bool isHexKey(const std::string& value) {
    if (value.size() != 64) return false;
    for (char character : value) {
        if (!std::isxdigit(static_cast<unsigned char>(character))) return false;
    }
    return true;
}

std::string lowerCopy(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
        return static_cast<char>(std::tolower(character));
    });
    return value;
}

bool isHttpsUrl(const std::string& endpoint) {
    return endpoint.size() > 8 && lowerCopy(endpoint.substr(0, 8)) == "https://";
}

bool hasResponseSignature(const std::map<std::string, std::string>& headers) {
    const auto timestamp = headers.find("x-ultima-response-timestamp");
    const auto nonce = headers.find("x-ultima-response-nonce");
    const auto signature = headers.find("x-ultima-response-signature");
    return detail::hasResponseSignatureHeaders(
        timestamp == headers.end() ? "" : timestamp->second,
        nonce == headers.end() ? "" : nonce->second,
        signature == headers.end() ? "" : signature->second
    );
}

} // namespace

namespace detail {

std::string pathFromUrl(const std::string& endpoint) {
    if (!isHttpsUrl(endpoint)) {
        throw std::invalid_argument("Endpoint must be an HTTPS URL.");
    }
    if (endpoint.find('?') != std::string::npos || endpoint.find('#') != std::string::npos) {
        throw std::invalid_argument("Endpoint must not include a query string or fragment.");
    }
    for (char character : endpoint) {
        if (static_cast<unsigned char>(character) <= 0x20 || static_cast<unsigned char>(character) == 0x7f) {
            throw std::invalid_argument("Endpoint contains whitespace or control characters.");
        }
    }
    const auto pathStart = endpoint.find('/', 8);
    if (pathStart == std::string::npos) {
        throw std::invalid_argument("Endpoint must include an API path.");
    }
    const std::string authority = endpoint.substr(8, pathStart - 8);
    if (authority.empty() || authority.find('@') != std::string::npos) {
        throw std::invalid_argument("Endpoint must include a host without embedded credentials.");
    }
    const std::string path = endpoint.substr(pathStart);
    if (path.empty() || path == "/") {
        throw std::invalid_argument("Endpoint must include an API path.");
    }
    return path;
}

std::string requestCanonical(
    const std::string& path,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& body
) {
    return "POST\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
}

bool hasResponseSignatureHeaders(const std::string& timestamp, const std::string& nonce, const std::string& signature) {
    return !timestamp.empty() && !nonce.empty() && !signature.empty();
}

bool verifyResponseSignature(
    const std::string& path,
    const std::string& body,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& signature,
    const std::string& requestNonce,
    const std::string& responsePublicKeySpki
) {
    std::map<std::string, std::string> headers{
        {"x-ultima-response-timestamp", timestamp},
        {"x-ultima-response-nonce", nonce},
        {"x-ultima-response-signature", signature},
    };
    LicenseClientConfig config;
    config.response_public_key_spki = responsePublicKeySpki;
    return verifyResponseSignatureInternal(path, body, headers, requestNonce, config);
}

} // namespace detail

std::string decodeProtectedSdkString(
    const std::string& payload,
    const std::string& purpose,
    const std::string& profile_token,
    const std::string& product_slug
) {
    std::vector<unsigned char> profile;
    if (profile_token.empty() || !base64UrlDecode(profile_token, profile) || profile.size() != 99 || profile[0] != 1) {
        return {};
    }
    const int kdfIndex = profile[1];
    const int rotation = profile[2] & 7;
    if (kdfIndex > 2) return {};
    const std::string label = toHex(profile.data() + 3, 16);
    const unsigned char* mask = profile.data() + 19;
    const unsigned char* shareA = profile.data() + 35;
    const unsigned char* shareB = profile.data() + 67;
    const auto rotateRight = [rotation](unsigned char value) -> unsigned char {
        const int shift = rotation & 7;
        return shift == 0 ? value : static_cast<unsigned char>((value >> shift) | (value << (8 - shift)));
    };
    std::vector<unsigned char> encoded;
    if (payload.empty() || !base64UrlDecode(payload, encoded) || encoded.size() < 29 || encoded.size() > 4096) {
        return {};
    }
    std::vector<unsigned char> blob(encoded.size());
    for (std::size_t index = 0; index < encoded.size(); ++index) {
        blob[index] = static_cast<unsigned char>(rotateRight(encoded[index]) ^ mask[index % 16]);
    }
    const std::size_t ivSize = 12;
    const std::size_t tagSize = 16;
    if (blob.size() <= ivSize + tagSize) return {};
    const std::size_t ciphertextSize = blob.size() - ivSize - tagSize;
    std::array<unsigned char, 32> key{};
    for (std::size_t index = 0; index < key.size(); ++index) {
        key[index] = static_cast<unsigned char>(shareA[index] ^ shareB[index]);
    }
    const std::string aad = std::string("ultima-sdk-string:v2:") + label + ":" + product_slug + ":" + purpose;
    std::array<unsigned char, EVP_MAX_MD_SIZE> derived{};
    unsigned int derivedLength = 0;
    const EVP_MD* digest = kdfIndex == 0 ? EVP_sha256() : kdfIndex == 1 ? EVP_sha384() : EVP_sha512();
    if (HMAC(digest, key.data(), static_cast<int>(key.size()),
        reinterpret_cast<const unsigned char*>(aad.data()), aad.size(), derived.data(), &derivedLength) == nullptr ||
        derivedLength < 32) return {};
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return {};
    std::string plain(ciphertextSize + 16, '\0');
    int length = 0;
    int total = 0;
    bool ok = EVP_DecryptInit_ex(context, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_IVLEN, static_cast<int>(ivSize), nullptr) == 1 &&
        EVP_DecryptInit_ex(context, nullptr, nullptr, derived.data(), blob.data()) == 1 &&
        EVP_DecryptUpdate(context, nullptr, &length,
            reinterpret_cast<const unsigned char*>(aad.data()), static_cast<int>(aad.size())) == 1 &&
        EVP_DecryptUpdate(context, reinterpret_cast<unsigned char*>(&plain[0]), &length,
            blob.data() + ivSize, static_cast<int>(ciphertextSize)) == 1;
    total = length;
    if (ok) ok = EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_TAG, static_cast<int>(tagSize),
        const_cast<unsigned char*>(blob.data() + ivSize + ciphertextSize)) == 1;
    if (ok) ok = EVP_DecryptFinal_ex(context, reinterpret_cast<unsigned char*>(&plain[0]) + total, &length) == 1;
    total += length;
    EVP_CIPHER_CTX_free(context);
    if (!ok) return {};
    plain.resize(static_cast<std::size_t>(total));
    return plain;
}

LicenseClient::LicenseClient(LicenseClientConfig config) : config_(std::move(config)) {
    validate_path_ = detail::pathFromUrl(config_.validate_endpoint);
    heartbeat_path_ = detail::pathFromUrl(config_.heartbeat_endpoint);
    if (config_.product_slug.empty()) throw std::invalid_argument("product_slug is required.");
    if (config_.app_version.empty()) throw std::invalid_argument("app_version is required.");
    if (!isHexKey(config_.hmac_key_hex)) {
        throw std::invalid_argument("hmac_key_hex must be 64 hex characters.");
    }
    config_.hmac_key_hex = lowerCopy(config_.hmac_key_hex);
    if (config_.require_encryption) {
        if (!isHexKey(config_.encryption_key_hex)) {
            throw std::invalid_argument("encryption_key_hex must be 64 hex characters when require_encryption is true.");
        }
        config_.encryption_key_hex = lowerCopy(config_.encryption_key_hex);
    } else if (!config_.encryption_key_hex.empty()) {
        if (!isHexKey(config_.encryption_key_hex)) {
            throw std::invalid_argument("encryption_key_hex must be empty or 64 hex characters.");
        }
        config_.encryption_key_hex = lowerCopy(config_.encryption_key_hex);
    }
    if (config_.response_public_key_spki.empty()) {
        throw std::invalid_argument("response_public_key_spki is required.");
    }
    if (config_.heartbeat_interval_seconds <= 0) {
        throw std::invalid_argument("heartbeat_interval_seconds must be positive.");
    }
    if (config_.connect_timeout_seconds <= 0 || config_.request_timeout_seconds <= 0) {
        throw std::invalid_argument("Timeouts must be positive.");
    }
}

ValidationResult LicenseClient::validateLicense(const std::string& key, const std::string& stableHwid) const {
    return requestLicense(config_.validate_endpoint, validate_path_, key, stableHwid);
}

ValidationResult LicenseClient::heartbeatLicense(const std::string& key, const std::string& stableHwid) const {
    return requestLicense(config_.heartbeat_endpoint, heartbeat_path_, key, stableHwid);
}

ValidationResult LicenseClient::requestLicense(
    const std::string& endpoint,
    const std::string& path,
    const std::string& key,
    const std::string& stableHwid
) const {
    ValidationResult result;
    result.currentVersion = config_.app_version;
    result.heartbeatIntervalSeconds = config_.heartbeat_interval_seconds;
    const nlohmann::json payload{
        {"key", key},
        {"hwid", stableHwid},
        {"product", config_.product_slug},
        {"appVersion", config_.app_version}
    };
    const std::string plainBody = payload.dump();
    std::int64_t serverTimeOffsetSeconds = 0;

    for (int attempt = 0; attempt < 2; ++attempt) {
        result = ValidationResult{};
        result.currentVersion = config_.app_version;
        result.heartbeatIntervalSeconds = config_.heartbeat_interval_seconds;
        std::string requestBody = plainBody;
        if (config_.require_encryption && !encryptBody(plainBody, path, config_, requestBody)) {
            result.code = "client_error";
            result.message = "Could not encrypt the request.";
            return result;
        }

        curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/json");
        if (!headers) {
            result.code = "client_error";
            result.message = "Could not allocate request headers.";
            return result;
        }
        const auto timestamp = std::to_string(
            std::chrono::duration_cast<std::chrono::seconds>(
                std::chrono::system_clock::now().time_since_epoch()
            ).count() + serverTimeOffsetSeconds
        );
        const auto nonce = makeNonce();
        const auto signature = makeSignature(path, timestamp, nonce, requestBody, config_);
        if (nonce.empty() || signature.empty()) {
            curl_slist_free_all(headers);
            result.code = "client_error";
            result.message = "Could not create the request signature.";
            return result;
        }
        const auto appendRequestHeader = [&headers](const std::string& value) {
            curl_slist* updated = curl_slist_append(headers, value.c_str());
            if (!updated) return false;
            headers = updated;
            return true;
        };
        if (!appendRequestHeader("X-Ultima-Timestamp: " + timestamp) ||
            !appendRequestHeader("X-Ultima-Nonce: " + nonce) ||
            !appendRequestHeader("X-Ultima-Signature: " + signature)) {
            curl_slist_free_all(headers);
            result.code = "client_error";
            result.message = "Could not allocate signature headers.";
            return result;
        }

        CURL* curl = curl_easy_init();
        if (!curl) {
            curl_slist_free_all(headers);
            result.code = "client_error";
            result.message = "Could not initialize libcurl.";
            return result;
        }
        ResponseBuffer response;
        curl_easy_setopt(curl, CURLOPT_URL, endpoint.c_str());
        curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
        curl_easy_setopt(curl, CURLOPT_POST, 1L);
        curl_easy_setopt(curl, CURLOPT_POSTFIELDS, requestBody.c_str());
        curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(requestBody.size()));
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
        curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, config_.connect_timeout_seconds);
        curl_easy_setopt(curl, CURLOPT_TIMEOUT, config_.request_timeout_seconds);
        curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, appendResponse);
        curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
        curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, appendHeader);
        curl_easy_setopt(curl, CURLOPT_HEADERDATA, &response);
        const CURLcode networkResult = curl_easy_perform(curl);
        long httpStatus = 0;
        curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &httpStatus);
        curl_slist_free_all(headers);
        curl_easy_cleanup(curl);
        if (response.tooLarge) {
            result.code = "response_too_large";
            result.message = "The server response exceeded the allowed size.";
            return result;
        }
        if (networkResult != CURLE_OK) {
            result.code = "network_error";
            result.message = curl_easy_strerror(networkResult);
            return result;
        }

        const bool signedResponse = hasResponseSignature(response.headers);
        if (signedResponse) {
            if (!verifyResponseSignatureInternal(path, response.body, response.headers, nonce, config_)) {
                result.code = "invalid_response_signature";
                result.message = "The server response signature is invalid.";
                return result;
            }
        } else if (httpStatus >= 200 && httpStatus < 300) {
            result.code = "invalid_response_signature";
            result.message = "The server response signature is invalid.";
            return result;
        }

        try {
            nlohmann::json json;
            if (!parseJsonLimited(response.body, json)) {
                result.code = "bad_response";
                result.message = "The server returned an invalid response.";
                return result;
            }
            const bool encryptedEnvelope = json.is_object() && json.value("v", 0) == 1 &&
                json.contains("iv") && json.contains("ciphertext") && json.contains("tag");
            if (httpStatus >= 200 && httpStatus < 300 && config_.require_encryption && !encryptedEnvelope) {
                result.code = "bad_response";
                result.message = "Could not decrypt the server response.";
                return result;
            }
            if (signedResponse && config_.require_encryption && encryptedEnvelope) {
                std::string decrypted;
                if (!decryptBody(response.body, path, config_, decrypted)) {
                    result.code = "bad_response";
                    result.message = "Could not decrypt the server response.";
                    return result;
                }
                if (!parseJsonLimited(decrypted, json)) {
                    result.code = "bad_response";
                    result.message = "The server returned an invalid response.";
                    return result;
                }
            }
            result.code = json.value("code", std::string("unknown"));
            result.message = json.value("message", std::string("No response message."));
            result.valid = httpStatus >= 200 && httpStatus < 300 && json.value("valid", false);
            if (json.contains("application") && json["application"].is_object()) {
                const auto& application = json["application"];
                if (application.contains("currentVersion") && application["currentVersion"].is_string()) {
                    result.currentVersion = application["currentVersion"].get<std::string>();
                }
                if (application.contains("forceUpdateUrl") && application["forceUpdateUrl"].is_string()) {
                    result.forceUpdateUrl = application["forceUpdateUrl"].get<std::string>();
                }
                if (application.contains("heartbeatIntervalSeconds") && application["heartbeatIntervalSeconds"].is_number_integer()) {
                    result.heartbeatIntervalSeconds = application["heartbeatIntervalSeconds"].get<int>();
                }
                if (application.contains("remoteConfig") && application["remoteConfig"].is_object()) {
                    result.remoteConfig = application["remoteConfig"];
                }
            }
            if (json.contains("license") && json["license"].is_object()) {
                result.license = json["license"];
            }
            const bool clockSkew = result.code == "signature_required" || result.code == "invalid_signature";
            if (attempt == 0 && clockSkew && json.contains("serverTime") && json["serverTime"].is_number_integer()) {
                const auto nowSeconds = std::chrono::duration_cast<std::chrono::seconds>(
                    std::chrono::system_clock::now().time_since_epoch()
                ).count();
                serverTimeOffsetSeconds = json["serverTime"].get<std::int64_t>() - static_cast<std::int64_t>(nowSeconds);
                continue;
            }
            return result;
        } catch (const std::exception&) {
            result.code = "bad_response";
            result.message = "The server returned an invalid response.";
            return result;
        }
    }
    return result;
}

} // namespace ultima
