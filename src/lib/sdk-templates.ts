export type SdkType = "json" | "kuro";
export type CodeFormat = "cpp" | "curl";
export type SdkProductOption = {
  id: string;
  name: string;
  slug: string;
  legacySecret: string;
  hmacKey: string;
  encryptionKey: string;
  currentVersion: string;
  heartbeatIntervalSeconds: number;
  requireHmac: boolean;
  requireEncryption: boolean;
  allowLegacyConnect: boolean;
  active: boolean;
};

export function jsonCppSdk(
  endpoint: string,
  heartbeatEndpoint: string,
  product: SdkProductOption,
) {
  const validatePath = new URL(endpoint).pathname;
  const heartbeatPath = new URL(heartbeatEndpoint).pathname;
  return `#pragma once
#include <curl/curl.h>
#include <array>
#include <chrono>
#include <climits>
#include <cstddef>
#include <iomanip>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <sstream>
#include <string>
#include <utility>
#include <vector>
#include "nlohmann/json.hpp"

namespace ultima {

inline constexpr char kValidateEndpoint[] = ${JSON.stringify(endpoint)};
inline constexpr char kHeartbeatEndpoint[] = ${JSON.stringify(heartbeatEndpoint)};
inline constexpr char kValidatePath[] = ${JSON.stringify(validatePath)};
inline constexpr char kHeartbeatPath[] = ${JSON.stringify(heartbeatPath)};
inline constexpr char kProductSlug[] = ${JSON.stringify(product.slug)};
inline constexpr char kClientVersion[] = ${JSON.stringify(product.currentVersion)};
inline constexpr char kHmacKeyHex[] = ${JSON.stringify(product.hmacKey)};
inline constexpr char kEncryptionKeyHex[] = ${JSON.stringify(product.encryptionKey)};
inline constexpr int kHeartbeatIntervalSeconds = ${product.heartbeatIntervalSeconds};
inline constexpr bool kRequireHmac = ${product.requireHmac ? "true" : "false"};
inline constexpr bool kRequireEncryption = ${product.requireEncryption ? "true" : "false"};

struct ValidationResult {
    bool valid = false;
    std::string code;
    std::string message;
    std::string currentVersion;
    std::string forceUpdateUrl;
    int heartbeatIntervalSeconds = kHeartbeatIntervalSeconds;
    nlohmann::json remoteConfig = nlohmann::json::object();
};

inline std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
    const auto bytes = size * count;
    static_cast<std::string*>(output)->append(data, bytes);
    return bytes;
}

inline std::vector<unsigned char> fromHex(const std::string& value) {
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

inline std::string toHex(const unsigned char* data, std::size_t size) {
    std::ostringstream output;
    output << std::hex << std::setfill('0');
    for (std::size_t index = 0; index < size; ++index) {
        output << std::setw(2) << static_cast<unsigned int>(data[index]);
    }
    return output.str();
}

inline std::string base64UrlEncode(const unsigned char* data, std::size_t size) {
    if (size > static_cast<std::size_t>(INT_MAX)) return {};
    std::string output(4 * ((size + 2) / 3) + 1, '\\0');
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

inline bool base64UrlDecode(const std::string& value, std::vector<unsigned char>& output) {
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

inline std::string sha256Hex(const std::string& value) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (EVP_Digest(value.data(), value.size(), digest.data(), &length, EVP_sha256(), nullptr) != 1) return {};
    return toHex(digest.data(), length);
}

inline std::string makeNonce() {
    std::array<unsigned char, 18> bytes{};
    if (RAND_bytes(bytes.data(), static_cast<int>(bytes.size())) != 1) return {};
    return base64UrlEncode(bytes.data(), bytes.size());
}

inline std::string makeSignature(
    const std::string& path,
    const std::string& timestamp,
    const std::string& nonce,
    const std::string& body
) {
    const auto key = fromHex(kHmacKeyHex);
    const std::string canonical =
        "POST\\n" + path + "\\n" + timestamp + "\\n" + nonce + "\\n" + sha256Hex(body);
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (key.empty() || !HMAC(EVP_sha256(), key.data(), static_cast<int>(key.size()),
        reinterpret_cast<const unsigned char*>(canonical.data()), canonical.size(), digest.data(), &length)) {
        return {};
    }
    return toHex(digest.data(), length);
}

inline std::string requestAad(const std::string& path, const std::string& direction) {
    return "POST\\n" + path + "\\n" + direction;
}

inline bool encryptBody(const std::string& plain, const std::string& path, std::string& output) {
    const auto key = fromHex(kEncryptionKeyHex);
    std::array<unsigned char, 12> iv{};
    std::array<unsigned char, 16> tag{};
    if (key.size() != 32 || RAND_bytes(iv.data(), static_cast<int>(iv.size())) != 1) return false;
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return false;
    const std::string aad = requestAad(path, "request");
    std::string ciphertext(plain.size() + 16, '\\0');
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

inline bool decryptBody(const std::string& encrypted, const std::string& path, std::string& output) {
    const auto envelope = nlohmann::json::parse(encrypted);
    if (!envelope.is_object() || envelope.value("v", 0) != 1) return false;
    std::vector<unsigned char> key = fromHex(kEncryptionKeyHex);
    std::vector<unsigned char> iv, ciphertext, tag;
    if (key.size() != 32 ||
        !base64UrlDecode(envelope.value("iv", std::string{}), iv) ||
        !base64UrlDecode(envelope.value("ciphertext", std::string{}), ciphertext) ||
        !base64UrlDecode(envelope.value("tag", std::string{}), tag) ||
        iv.size() != 12 || tag.size() != 16 || ciphertext.size() > 32768) return false;
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return false;
    const std::string aad = requestAad(path, "response");
    output.assign(ciphertext.size() + 16, '\\0');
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

inline ValidationResult requestLicense(
    const char* endpoint,
    const char* path,
    const std::string& key,
    const std::string& stableHwid
) {
    ValidationResult result;
    nlohmann::json payload{
        {"key", key},
        {"hwid", stableHwid},
        {"product", kProductSlug},
        {"appVersion", kClientVersion}
    };
    const std::string plainBody = payload.dump();
    std::string requestBody = plainBody;
    if (kRequireEncryption && !encryptBody(plainBody, path, requestBody)) {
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
    if (kRequireHmac) {
        const auto timestamp = std::to_string(
            std::chrono::duration_cast<std::chrono::seconds>(
                std::chrono::system_clock::now().time_since_epoch()
            ).count()
        );
        const auto nonce = makeNonce();
        const auto signature = makeSignature(path, timestamp, nonce, requestBody);
        if (nonce.empty() || signature.empty()) {
            curl_slist_free_all(headers);
            result.code = "client_error";
            result.message = "Could not create the request signature.";
            return result;
        }
        const auto appendHeader = [&headers](const std::string& value) {
            curl_slist* updated = curl_slist_append(headers, value.c_str());
            if (!updated) return false;
            headers = updated;
            return true;
        };
        if (!appendHeader("X-Ultima-Timestamp: " + timestamp) ||
            !appendHeader("X-Ultima-Nonce: " + nonce) ||
            !appendHeader("X-Ultima-Signature: " + signature)) {
            curl_slist_free_all(headers);
            result.code = "client_error";
            result.message = "Could not allocate signature headers.";
            return result;
        }
    }

    CURL* curl = curl_easy_init();
    if (!curl) {
        curl_slist_free_all(headers);
        result.code = "client_error";
        result.message = "Could not initialize libcurl.";
        return result;
    }
    std::string responseBody;
    curl_easy_setopt(curl, CURLOPT_URL, endpoint);
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, requestBody.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(requestBody.size()));
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 5L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 15L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, appendResponse);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &responseBody);
    const CURLcode networkResult = curl_easy_perform(curl);
    long httpStatus = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &httpStatus);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    if (networkResult != CURLE_OK) {
        result.code = "network_error";
        result.message = curl_easy_strerror(networkResult);
        return result;
    }

    try {
        nlohmann::json json = nlohmann::json::parse(responseBody);
        if (kRequireEncryption && json.is_object() && json.value("v", 0) == 1
            && json.contains("iv") && json.contains("ciphertext") && json.contains("tag")) {
            std::string decrypted;
            if (!decryptBody(responseBody, path, decrypted)) {
                result.code = "bad_response";
                result.message = "Could not decrypt the server response.";
                return result;
            }
            json = nlohmann::json::parse(decrypted);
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
        return result;
    } catch (const std::exception&) {
        result.code = "bad_response";
        result.message = "The server returned an invalid response.";
        return result;
    }
}

// Call curl_global_init(CURL_GLOBAL_DEFAULT) once during app startup.
// Call these blocking helpers off the UI/render thread; use the returned interval for heartbeat scheduling.
inline ValidationResult validateLicense(const std::string& key, const std::string& stableHwid) {
    return requestLicense(kValidateEndpoint, kValidatePath, key, stableHwid);
}

inline ValidationResult heartbeatLicense(const std::string& key, const std::string& stableHwid) {
    return requestLicense(kHeartbeatEndpoint, kHeartbeatPath, key, stableHwid);
}

} // namespace ultima
`;
}

export function kuroCppSdk(endpoint: string, product: SdkProductOption) {
  const game = product.slug.toUpperCase();
  return `#pragma once
#include <array>
#include <curl/curl.h>
#include <iomanip>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <sstream>
#include <string>
#include "nlohmann/json.hpp"

namespace ultima_kuro_legacy {

inline constexpr char kConnectEndpoint[] = ${JSON.stringify(endpoint)};
inline constexpr char kGame[] = ${JSON.stringify(game)};
inline constexpr char kCompatibilitySecret[] = ${JSON.stringify(product.legacySecret)};

struct ConnectResult {
    bool valid;
    std::string code;
    std::string message;
};

inline std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
    const auto bytes = size * count;
    static_cast<std::string*>(output)->append(data, bytes);
    return bytes;
}

inline std::string md5Hex(const std::string& value) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int digestSize = 0;
    if (EVP_Digest(value.data(), value.size(), digest.data(), &digestSize, EVP_md5(), nullptr) != 1 ||
        digestSize != 16) return {};

    std::ostringstream result;
    result << std::hex << std::setfill('0');
    for (unsigned int i = 0; i < digestSize; ++i) {
        result << std::setw(2) << static_cast<unsigned int>(digest[i]);
    }
    return result.str();
}

inline std::string trim(std::string value) {
    const auto first = value.find_first_not_of(" \\t\\r\\n");
    if (first == std::string::npos) return {};
    const auto last = value.find_last_not_of(" \\t\\r\\n");
    return value.substr(first, last - first + 1);
}

// Legacy compatibility only. The client secret is recoverable from a distributed binary.
// Call curl_global_init(CURL_GLOBAL_DEFAULT) once before using this SDK.
inline ConnectResult connect(const std::string& userKey, const std::string& serial) {
    CURL* curl = curl_easy_init();
    if (!curl) return {false, "client_error", "Could not initialize libcurl."};

    const std::string normalizedKey = trim(userKey);
    const std::string normalizedSerial = trim(serial);
    char* encodedGame = curl_easy_escape(curl, kGame, 0);
    char* encodedKey = curl_easy_escape(curl, normalizedKey.c_str(), static_cast<int>(normalizedKey.size()));
    char* encodedSerial = curl_easy_escape(curl, normalizedSerial.c_str(), static_cast<int>(normalizedSerial.size()));
    if (!encodedGame || !encodedKey || !encodedSerial) {
        if (encodedGame) curl_free(encodedGame);
        if (encodedKey) curl_free(encodedKey);
        if (encodedSerial) curl_free(encodedSerial);
        curl_easy_cleanup(curl);
        return {false, "client_error", "Could not encode form fields."};
    }

    const std::string requestBody =
        std::string("game=") + encodedGame +
        "&user_key=" + encodedKey +
        "&serial=" + encodedSerial;
    curl_free(encodedGame);
    curl_free(encodedKey);
    curl_free(encodedSerial);

    std::string responseBody;
    curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/x-www-form-urlencoded");
    if (!headers) {
        curl_easy_cleanup(curl);
        return {false, "client_error", "Could not allocate request headers."};
    }

    curl_easy_setopt(curl, CURLOPT_URL, kConnectEndpoint);
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, requestBody.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(requestBody.size()));
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 5L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 15L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, appendResponse);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &responseBody);

    const CURLcode result = curl_easy_perform(curl);
    long httpStatus = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &httpStatus);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    if (result != CURLE_OK) {
        return {false, "network_error", curl_easy_strerror(result)};
    }
    if (httpStatus < 200 || httpStatus >= 300) {
        return {false, "http_error", "The server rejected the request."};
    }

    try {
        const auto json = nlohmann::json::parse(responseBody);
        if (!json.value("status", false) || !json.contains("data") || !json["data"].is_object()) {
            return {
                false,
                json.value("code", std::string("invalid_license")),
                json.value("message", std::string("License validation failed."))
            };
        }

        const auto token = json["data"].value("token", std::string{});
        const auto expected = md5Hex(
            std::string(kGame) + "-" + normalizedKey + "-" + normalizedSerial + "-" + kCompatibilitySecret
        );
        if (expected.empty() || token.size() != expected.size() ||
            CRYPTO_memcmp(token.data(), expected.data(), expected.size()) != 0) {
            return {false, "bad_token", "The server response token did not match."};
        }
        return {true, "valid", json.value("message", std::string("License valid."))};
    } catch (const nlohmann::json::exception&) {
        return {false, "bad_response", "The server returned an invalid response."};
    }
}

} // namespace ultima_kuro_legacy
`;
}

export function curlExample(endpoint: string, product: SdkProductOption, sdkType: SdkType) {
  if (sdkType === "kuro") {
    return `curl --fail-with-body --request POST '${endpoint}' \\
  --header 'content-type: application/x-www-form-urlencoded' \\
  --data-urlencode 'game=${product.slug.toUpperCase()}' \\
    --data-urlencode 'user_key=YOUR-GENERATED-LICENSE-KEY' \\
  --data-urlencode 'serial=stable-install-id'`;
  }
  return `curl --fail-with-body --request POST '${endpoint}' \\
  --header 'content-type: application/json' \\
    --data '{"key":"YOUR-GENERATED-LICENSE-KEY","hwid":"stable-install-id","product":"${product.slug}","appVersion":"${product.currentVersion}"}'`;
}
