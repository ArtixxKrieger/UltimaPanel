export type SdkType = "json" | "kuro";
export type CodeFormat = "cpp" | "curl" | "lua";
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

export function luaGameGuardianSdk(
  endpoint: string,
  heartbeatEndpoint: string,
  product: SdkProductOption,
  sdkType: SdkType,
) {
  const endpointPath = new URL(endpoint).pathname;
  const heartbeatPath = new URL(heartbeatEndpoint).pathname;
  const game = product.slug.toUpperCase();
  const safeName = product.name.replace(/[\r\n]+/g, " ");
  const hmacRequired = sdkType === "json" && product.requireHmac;

  const hmacHelpers = hmacRequired
    ? String.raw`
local function ultimaRotateRight(value, bits)
  return ((value >> bits) | (value << (32 - bits))) & 0xffffffff
end

local ULTIMA_SHA256_K = {
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
}

local function ultimaSha256Bytes(message)
  local bytes = {}
  for index = 1, #message do
    bytes[#bytes + 1] = message:byte(index)
  end
  local bitLength = #message * 8
  bytes[#bytes + 1] = 0x80
  while (#bytes % 64) ~= 56 do
    bytes[#bytes + 1] = 0
  end
  local high = bitLength // 0x100000000
  local low = bitLength & 0xffffffff
  for shift = 24, 0, -8 do
    bytes[#bytes + 1] = (high >> shift) & 0xff
  end
  for shift = 24, 0, -8 do
    bytes[#bytes + 1] = (low >> shift) & 0xff
  end

  local hash = {
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  }

  for chunkStart = 1, #bytes, 64 do
    local w = {}
    for index = 0, 15 do
      local position = chunkStart + index * 4
      w[index + 1] = (
        (bytes[position] << 24) |
        (bytes[position + 1] << 16) |
        (bytes[position + 2] << 8) |
        bytes[position + 3]
      ) & 0xffffffff
    end
    for index = 17, 64 do
      local previous15 = w[index - 15]
      local previous2 = w[index - 2]
      local sigma0 = ultimaRotateRight(previous15, 7) ~ ultimaRotateRight(previous15, 18) ~ (previous15 >> 3)
      local sigma1 = ultimaRotateRight(previous2, 17) ~ ultimaRotateRight(previous2, 19) ~ (previous2 >> 10)
      w[index] = (w[index - 16] + sigma0 + w[index - 7] + sigma1) & 0xffffffff
    end

    local a, b, c, d, e, f, g, h = hash[1], hash[2], hash[3], hash[4], hash[5], hash[6], hash[7], hash[8]
    for index = 1, 64 do
      local sum1 = ultimaRotateRight(e, 6) ~ ultimaRotateRight(e, 11) ~ ultimaRotateRight(e, 25)
      local choice = (e & f) ~ (((~e) & 0xffffffff) & g)
      local temp1 = (h + sum1 + choice + ULTIMA_SHA256_K[index] + w[index]) & 0xffffffff
      local sum0 = ultimaRotateRight(a, 2) ~ ultimaRotateRight(a, 13) ~ ultimaRotateRight(a, 22)
      local majority = (a & b) ~ (a & c) ~ (b & c)
      local temp2 = (sum0 + majority) & 0xffffffff
      h = g
      g = f
      f = e
      e = (d + temp1) & 0xffffffff
      d = c
      c = b
      b = a
      a = (temp1 + temp2) & 0xffffffff
    end

    hash[1] = (hash[1] + a) & 0xffffffff
    hash[2] = (hash[2] + b) & 0xffffffff
    hash[3] = (hash[3] + c) & 0xffffffff
    hash[4] = (hash[4] + d) & 0xffffffff
    hash[5] = (hash[5] + e) & 0xffffffff
    hash[6] = (hash[6] + f) & 0xffffffff
    hash[7] = (hash[7] + g) & 0xffffffff
    hash[8] = (hash[8] + h) & 0xffffffff
  end

  local output = {}
  for index = 1, 8 do
    local value = hash[index]
    output[index] = string.char(
      (value >> 24) & 0xff,
      (value >> 16) & 0xff,
      (value >> 8) & 0xff,
      value & 0xff
    )
  end
  return table.concat(output)
end

local function ultimaToHex(binary)
  return (binary:gsub(".", function(character)
    return string.format("%02x", character:byte())
  end))
end

local function ultimaHexToBytes(value)
  local output = {}
  for pair in tostring(value):gmatch("%x%x") do
    output[#output + 1] = string.char(tonumber(pair, 16))
  end
  return table.concat(output)
end

local function ultimaXorString(value, byte)
  local output = {}
  for index = 1, #value do
    output[index] = string.char(value:byte(index) ~ byte)
  end
  return table.concat(output)
end

local function ultimaSha256Hex(message)
  return ultimaToHex(ultimaSha256Bytes(message))
end

local function ultimaHmacSha256(key, message)
  if #key > 64 then
    key = ultimaSha256Bytes(key)
  end
  key = key .. string.rep(string.char(0), 64 - #key)
  local inner = ultimaSha256Bytes(ultimaXorString(key, 0x36) .. message)
  return ultimaSha256Bytes(ultimaXorString(key, 0x5c) .. inner)
end

local function ultimaHmacSha256Hex(key, message)
  return ultimaToHex(ultimaHmacSha256(key, message))
end

local function ultimaNonce()
  return string.format("%x%08x%08x", math.floor(os.time()), math.random(0, 0x7fffffff), math.random(0, 0x7fffffff))
end

local ULTIMA_TIME_OFFSET = 0

local function ultimaTimestamp()
  local seconds = math.floor(os.time())
  if seconds > 100000000000 then
    seconds = math.floor(seconds / 1000)
  end
  return tostring(seconds + ULTIMA_TIME_OFFSET)
end

local function ultimaSyncServerTime(body, response)
  local serverTime = ultimaFindInteger(tostring(body or ""), "serverTime")
  if not serverTime and type(response) == "table" then
    local dateValue = tonumber(response.date)
    if dateValue and dateValue > 0 then
      if dateValue > 100000000000 then
        dateValue = math.floor(dateValue / 1000)
      end
      serverTime = math.floor(dateValue)
    end
  end
  if not serverTime then
    return false
  end
  local seconds = math.floor(os.time())
  if seconds > 100000000000 then
    seconds = math.floor(seconds / 1000)
  end
  ULTIMA_TIME_OFFSET = serverTime - seconds
  return true
end

local function ultimaRequestSignature(path, timestamp, nonce, body)
  local canonical = "POST\n" .. path .. "\n" .. timestamp .. "\n" .. nonce .. "\n" .. ultimaSha256Hex(body)
  return ultimaHmacSha256Hex(ultimaHexToBytes(ULTIMA_HMAC_KEY_HEX), canonical)
end

local function ultimaBodyFieldSignature(path, timestamp, nonce, key, hwid)
  local canonical = table.concat({
    "BODY",
    "POST",
    path,
    timestamp,
    nonce,
    ultimaUrlEncode(key),
    ultimaUrlEncode(hwid),
    ultimaUrlEncode(ULTIMA_PRODUCT),
    ultimaUrlEncode(ULTIMA_APP_VERSION),
  }, "\n")
  return ultimaHmacSha256Hex(ultimaHexToBytes(ULTIMA_HMAC_KEY_HEX), canonical)
end
`
    : "";

  const requestBlock =
    sdkType === "kuro"
      ? String.raw`
function validateUltimaLicense(key, hwid)
  local body = "game=" .. ultimaUrlEncode(ULTIMA_GAME)
    .. "&user_key=" .. ultimaUrlEncode(key)
    .. "&serial=" .. ultimaUrlEncode(hwid)
  local response = gg.makeRequest(
    ULTIMA_ENDPOINT,
    { ["Content-Type"] = "application/x-www-form-urlencoded" },
    body
  )
  if type(response) ~= "table" then
    return {
      valid = false,
      code = "network_error",
      message = tostring(response) .. "\nAllow GameGuardian internet access and try again.",
      heartbeatIntervalSeconds = ULTIMA_HEARTBEAT_INTERVAL,
    }
  end
  local content = tostring(response.content or "")
  local status = tonumber(response.code) or 0
  local token = ultimaFindString(content, "token") or ""
  local valid = status >= 200 and status < 300 and ultimaFindBool(content, "status") and token ~= ""
  return {
    valid = valid,
    code = ultimaFindString(content, "code") or (valid and "valid" or "bad_response"),
    message = ultimaFindString(content, "message") or ("HTTP " .. tostring(status)),
    heartbeatIntervalSeconds = ULTIMA_HEARTBEAT_INTERVAL,
  }
end

function heartbeatUltimaLicense(key, hwid)
  return validateUltimaLicense(key, hwid)
end
`
      : String.raw`
local function ultimaBaseBody(key, hwid)
  return string.format(
    '{"key":"%s","hwid":"%s","product":"%s","appVersion":"%s"}',
    ultimaJsonEscape(key),
    ultimaJsonEscape(hwid),
    ultimaJsonEscape(ULTIMA_PRODUCT),
    ultimaJsonEscape(ULTIMA_APP_VERSION)
  )
end

local function ultimaBodyWithAuth(key, hwid, timestamp, nonce, signature)
  return string.format(
    '{"key":"%s","hwid":"%s","product":"%s","appVersion":"%s","ultimaTimestamp":"%s","ultimaNonce":"%s","ultimaSignature":"%s"}',
    ultimaJsonEscape(key),
    ultimaJsonEscape(hwid),
    ultimaJsonEscape(ULTIMA_PRODUCT),
    ultimaJsonEscape(ULTIMA_APP_VERSION),
    timestamp,
    nonce,
    signature
  )
end

local function ultimaParseResponse(response)
  if type(response) ~= "table" then
    return {
      valid = false,
      code = "network_error",
      message = tostring(response),
      heartbeatIntervalSeconds = ULTIMA_HEARTBEAT_INTERVAL,
    }, nil
  end
  local content = tostring(response.content or "")
  local status = tonumber(response.code) or 0
  return {
    valid = status >= 200 and status < 300 and ultimaFindBool(content, "valid"),
    code = ultimaFindString(content, "code") or "bad_response",
    message = ultimaFindString(content, "message") or ("HTTP " .. tostring(status)),
    expiresAt = ultimaFindString(content, "expiresAt"),
    heartbeatIntervalSeconds = ultimaFindInteger(content, "heartbeatIntervalSeconds") or ULTIMA_HEARTBEAT_INTERVAL,
  }, content
end

local function ultimaSignedQueryEndpoint(endpoint, timestamp, nonce, signature)
  local separator = endpoint:find("?", 1, true) and "&" or "?"
  return endpoint
    .. separator .. "ultima_timestamp=" .. ultimaUrlEncode(timestamp)
    .. "&ultima_nonce=" .. ultimaUrlEncode(nonce)
    .. "&ultima_signature=" .. ultimaUrlEncode(signature)
end

local function ultimaCombinedSignedRequest(endpoint, path, key, hwid)
  local timestamp = ultimaTimestamp()
  local nonce = ultimaNonce()
  local body = ultimaBodyWithAuth(
    key,
    hwid,
    timestamp,
    nonce,
    ultimaBodyFieldSignature(path, timestamp, nonce, key, hwid)
  )
  local signature = ultimaRequestSignature(path, timestamp, nonce, body)
  local signedEndpoint = ultimaSignedQueryEndpoint(endpoint, timestamp, nonce, signature)
  return gg.makeRequest(signedEndpoint, {
    ["content-type"] = "application/json",
    ["x-ultima-timestamp"] = timestamp,
    ["x-ultima-nonce"] = nonce,
    ["x-ultima-signature"] = signature,
  }, body)
end

local function ultimaBodySignedRequest(endpoint, path, key, hwid)
  local timestamp = ultimaTimestamp()
  local nonce = ultimaNonce()
  local body = ultimaBodyWithAuth(
    key,
    hwid,
    timestamp,
    nonce,
    ultimaBodyFieldSignature(path, timestamp, nonce, key, hwid)
  )
  return gg.makeRequest(endpoint, { ["content-type"] = "application/json" }, body)
end

local function ultimaIsSignatureFailure(code)
  return code == "signature_required" or code == "invalid_signature"
end

local function ultimaRequest(endpoint, path, key, hwid)
  local response
  if ULTIMA_REQUIRE_HMAC then
    response = ultimaCombinedSignedRequest(endpoint, path, key, hwid)
  else
    response = gg.makeRequest(
      endpoint,
      { ["content-type"] = "application/json" },
      ultimaBaseBody(key, hwid)
    )
  end
  local result, content = ultimaParseResponse(response)
  if ULTIMA_REQUIRE_HMAC and ultimaIsSignatureFailure(result.code) then
    if ultimaSyncServerTime(content, response) then
      response = ultimaCombinedSignedRequest(endpoint, path, key, hwid)
      result, content = ultimaParseResponse(response)
    end
    if ultimaIsSignatureFailure(result.code) then
      ultimaSyncServerTime(content, response)
      response = ultimaBodySignedRequest(endpoint, path, key, hwid)
      result, content = ultimaParseResponse(response)
    end
  end
  if ultimaIsSignatureFailure(result.code) then
    if not ULTIMA_REQUIRE_HMAC then
      result.message = "This license endpoint requires HMAC signing. Regenerate the Lua SDK in Ultima Panel > SDK & API."
    elseif result.code == "signature_required" then
      result.message = "The request signature was rejected. Update the panel, regenerate the Lua script from SDK & API, and check the device clock."
    else
      result.message = "The request signature was rejected. Regenerate the Lua script from SDK & API."
    end
  end
  if result.code == "network_error" then
    result.message = tostring(result.message) .. "\nAllow GameGuardian internet access and try again."
  end
  return result
end

function validateUltimaLicense(key, hwid)
  return ultimaRequest(ULTIMA_ENDPOINT, ULTIMA_VALIDATE_PATH, key, hwid)
end

function heartbeatUltimaLicense(key, hwid)
  return ultimaRequest(ULTIMA_HEARTBEAT_ENDPOINT, ULTIMA_HEARTBEAT_PATH, key, hwid)
end
`;

  return String.raw`-- Ultima Panel — GameGuardian Lua SDK
-- Application: ${safeName} (${product.slug})
-- Generated endpoint: ${endpoint}
-- Paste this block at the top of your GameGuardian script.
-- GameGuardian's Lua HTTP client does not validate HTTPS certificates (per GameGuardian Lua API).
-- When HMAC is required, the client corrects device clock skew automatically.

local ULTIMA_ENDPOINT = ${JSON.stringify(endpoint)}
local ULTIMA_HEARTBEAT_ENDPOINT = ${JSON.stringify(heartbeatEndpoint)}
local ULTIMA_VALIDATE_PATH = ${JSON.stringify(endpointPath)}
local ULTIMA_HEARTBEAT_PATH = ${JSON.stringify(heartbeatPath)}
local ULTIMA_PRODUCT = ${JSON.stringify(product.slug)}
local ULTIMA_GAME = ${JSON.stringify(game)}
local ULTIMA_APP_VERSION = ${JSON.stringify(product.currentVersion)}
local ULTIMA_HEARTBEAT_INTERVAL = ${product.heartbeatIntervalSeconds}
local ULTIMA_REQUIRE_HMAC = ${hmacRequired ? "true" : "false"}
local ULTIMA_HMAC_KEY_HEX = ${JSON.stringify(product.hmacKey)}
local ULTIMA_LICENSE_KEY = "" -- Optional default key shown prefilled in the prompt.
local ULTIMA_EXT_DIR = (gg.EXT_FILES_DIR and gg.EXT_FILES_DIR ~= "") and gg.EXT_FILES_DIR or gg.FILES_DIR
local ULTIMA_KEY_FILE = gg.FILES_DIR .. "/ultima_key_" .. ULTIMA_PRODUCT .. ".lua"
local ULTIMA_KEY_EXT_FILE = ULTIMA_EXT_DIR .. "/ultima_key_" .. ULTIMA_PRODUCT .. ".lua"
local ULTIMA_HWID_FILE = gg.FILES_DIR .. "/ultima_device_id.lua"
local ULTIMA_HWID_EXT_FILE = ULTIMA_EXT_DIR .. "/ultima_device_id.lua"

math.randomseed(os.time())

local function ultimaUrlEncode(value)
  return (tostring(value):gsub("[^%w%-_%.~]", function(character)
    return string.format("%%%02X", character:byte())
  end))
end

local function ultimaJsonEscape(value)
  return (tostring(value)
    :gsub("\\", "\\\\")
    :gsub('"', '\\"')
    :gsub("\n", "\\n")
    :gsub("\r", "\\r"))
end

local function ultimaFindString(body, key)
  local _, _, start = body:find('"' .. key .. '"%s*:%s*"()')
  if not start then
    return nil
  end
  local output = {}
  local index = start
  while index <= #body do
    local character = body:sub(index, index)
    if character == '"' then
      break
    end
    if character == "\\" then
      local nextCharacter = body:sub(index + 1, index + 1)
      if nextCharacter == "n" then
        output[#output + 1] = "\n"
      elseif nextCharacter == "r" then
        output[#output + 1] = "\r"
      elseif nextCharacter == "t" then
        output[#output + 1] = "\t"
      elseif nextCharacter == "u" then
        local code = tonumber(body:sub(index + 2, index + 5), 16)
        if code then
          output[#output + 1] = string.char(code % 256)
        end
        index = index + 5
      else
        output[#output + 1] = nextCharacter
      end
      index = index + 2
    else
      output[#output + 1] = character
      index = index + 1
    end
  end
  return table.concat(output)
end

local function ultimaFindBool(body, key)
  local value = body:match('"' .. key .. '"%s*:%s*(%a+)')
  return value == "true"
end

local function ultimaFindInteger(body, key)
  return tonumber(body:match('"' .. key .. '"%s*:%s*(%-?%d+)'))
end

local function ultimaLoadSaved(path)
  if type(gg.loadVariable) == "function" then
    local loaded, value = pcall(gg.loadVariable, path)
    if loaded and value ~= nil then
      return value
    end
  end
  local chunk = loadfile(path)
  if not chunk then
    return nil
  end
  local ok, value = pcall(chunk)
  if ok then
    return value
  end
  return nil
end

local function ultimaWriteSavedFile(path, value)
  if type(io) ~= "table" or type(io.open) ~= "function" then
    return false
  end
  local opened, handle = pcall(io.open, path, "wb")
  if not opened or not handle then
    return false
  end
  local written = pcall(function()
    handle:write("return " .. string.format("%q", tostring(value)))
    handle:close()
  end)
  if not written then
    pcall(function()
      handle:close()
    end)
    return false
  end
  return ultimaLoadSaved(path) == value
end

local function ultimaLoadSavedPair(file, extFile)
  local saved = ultimaLoadSaved(file)
  if type(saved) == "string" and saved ~= "" then
    return saved
  end
  if extFile and extFile ~= file then
    saved = ultimaLoadSaved(extFile)
    if type(saved) == "string" and saved ~= "" then
      return saved
    end
  end
  return ""
end

local function ultimaSaveVariablePair(value, file, extFile)
  pcall(gg.saveVariable, value, file)
  if ultimaLoadSaved(file) == value then
    return file
  end
  if extFile and extFile ~= file then
    pcall(gg.saveVariable, value, extFile)
    if ultimaLoadSaved(extFile) == value then
      return extFile
    end
  end
  if ultimaWriteSavedFile(file, value) then
    return file
  end
  if extFile and extFile ~= file and ultimaWriteSavedFile(extFile, value) then
    return extFile
  end
  return nil
end

local function ultimaRemoveSavedPair(file, extFile)
  pcall(os.remove, file)
  if extFile and extFile ~= file then
    pcall(os.remove, extFile)
  end
end

local function ultimaGetSavedKey()
  return ultimaLoadSavedPair(ULTIMA_KEY_FILE, ULTIMA_KEY_EXT_FILE)
end

local function ultimaPromptLicenseKey(prefill)
  local defaultKey = prefill
  if defaultKey == nil then
    defaultKey = ultimaGetSavedKey()
    if defaultKey == "" and ULTIMA_LICENSE_KEY ~= "" then
      defaultKey = ULTIMA_LICENSE_KEY
    end
  end
  local input = gg.prompt(
    { "Ultima license key (prefilled — edit or replace it, then confirm):" },
    { defaultKey },
    { "text" }
  )
  if not input or not input[1] then
    return nil
  end
  return (tostring(input[1]):gsub("^%s+", ""):gsub("%s+$", ""))
end

local function ultimaSaveLicenseKey(key)
  if key ~= "" then
    ultimaSaveVariablePair(key, ULTIMA_KEY_FILE, ULTIMA_KEY_EXT_FILE)
  end
end

local function ultimaGetHwid()
  local saved = ultimaLoadSavedPair(ULTIMA_HWID_FILE, ULTIMA_HWID_EXT_FILE)
  if #saved >= 8 then
    return saved
  end
  local ok, info = pcall(gg.getTargetInfo)
  if not ok or type(info) ~= "table" then
    local targetOk, targetPackage = pcall(gg.getTargetPackage)
    info = (targetOk and type(targetPackage) == "string" and targetPackage ~= "")
      and { packageName = targetPackage }
      or {}
  end
  local packageName = tostring(info.packageName or "device")
  local installTime = info.firstInstallTime or info.lastUpdateTime
  local fallback = ("gg-%s-%s"):format(packageName, tostring(installTime or "0"))
  fallback = fallback:gsub("[^%w%-_]", "-"):sub(1, 180)
  local generated = ("gg-%x%08x%08x%08x-%s"):format(
    math.floor(os.time()),
    math.random(0, 0x7fffffff),
    math.random(0, 0x7fffffff),
    math.random(0, 0x7fffffff),
    packageName
  )
  generated = generated:gsub("[^%w%-_]", "-"):sub(1, 180)
  local savedPath = ultimaSaveVariablePair(generated, ULTIMA_HWID_FILE, ULTIMA_HWID_EXT_FILE)
  if savedPath then
    local check = ultimaLoadSavedPair(savedPath, nil)
    if #check >= 8 then
      return check
    end
  end
  if packageName ~= "device" and installTime ~= nil then
    return fallback
  end
  return generated
end
${hmacHelpers}
${requestBlock}
-- ===== Start-up license check =====
-- Remove this block if you want to prompt and validate manually.
local ultimaHwid = ultimaGetHwid()
local ultimaSavedKey = ultimaGetSavedKey()
local ultimaKeyPrefill = nil
local ultimaResult = nil
while true do
  local ultimaKey = ultimaPromptLicenseKey(ultimaKeyPrefill)
  if ultimaKey == nil then
    gg.alert("A license key is required to run this script.")
    os.exit()
  end
  if ultimaKey == "" then
    ultimaKeyPrefill = ""
    gg.alert("Please enter a license key.")
  else
    ultimaResult = validateUltimaLicense(ultimaKey, ultimaHwid)
    if ultimaResult.valid then
      ultimaSaveLicenseKey(ultimaKey)
      break
    end
    local keyDead = ultimaResult.code == "invalid_key"
      or ultimaResult.code == "revoked"
      or ultimaResult.code == "disabled"
      or ultimaResult.code == "product_mismatch"
    if keyDead and ultimaSavedKey ~= "" and ultimaKey == ultimaSavedKey then
      ultimaRemoveSavedPair(ULTIMA_KEY_FILE, ULTIMA_KEY_EXT_FILE)
      ultimaSavedKey = ""
    end
    local keyFailure = keyDead
      or ultimaResult.code == "expired"
      or ultimaResult.code == "device_limit_reached"
    if keyFailure then
      ultimaKeyPrefill = ""
    else
      ultimaKeyPrefill = ultimaKey
    end
    gg.alert(
      "License check failed.\n"
      .. tostring(ultimaResult.message)
      .. "\nCode: " .. tostring(ultimaResult.code)
    )
  end
end
if ultimaResult and ultimaResult.expiresAt then
  gg.toast("License valid. Expires: " .. tostring(ultimaResult.expiresAt))
else
  gg.toast("License valid.")
end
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
