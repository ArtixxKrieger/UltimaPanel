export type SdkType = "json" | "kuro";
export type CodeFormat = "cpp" | "curl" | "lua" | "java";
export type SdkProductOption = {
  id: string;
  name: string;
  slug: string;
  legacySecret: string;
  hmacKey: string;
  encryptionKey: string;
  responsePublicKey: string;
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
#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <climits>
#include <cstddef>
#include <iomanip>
#include <map>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <openssl/x509.h>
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
inline constexpr char kResponsePublicKeySpki[] = ${JSON.stringify(product.responsePublicKey)};
inline constexpr int kHeartbeatIntervalSeconds = ${product.heartbeatIntervalSeconds};
inline constexpr bool kRequireHmac = true;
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

inline constexpr std::size_t kMaxResponseBytes = 65'536;
inline constexpr std::size_t kMaxHeaderBytes = 65'536;
inline constexpr std::size_t kMaxJsonDepth = 32;

struct ResponseBuffer {
    std::string body;
    std::map<std::string, std::string> headers;
    std::size_t headerBytes = 0;
    bool tooLarge = false;
};

inline std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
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

inline std::string trimHeaderValue(const std::string& value) {
    const auto first = value.find_first_not_of(" \\t\\r\\n");
    if (first == std::string::npos) return {};
    const auto last = value.find_last_not_of(" \\t\\r\\n");
    return value.substr(first, last - first + 1);
}

inline std::size_t appendHeader(char* data, std::size_t size, std::size_t count, void* output) {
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

inline bool jsonDepthWithin(const std::string& text, std::size_t maxDepth) {
    std::size_t depth = 0;
    bool inString = false;
    bool escaped = false;
    for (char character : text) {
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (character == '\\\\') {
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

inline bool parseJsonLimited(const std::string& text, nlohmann::json& output) {
    if (!jsonDepthWithin(text, kMaxJsonDepth)) return false;
    try {
        output = nlohmann::json::parse(text);
        return true;
    } catch (const std::exception&) {
        return false;
    }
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

inline bool verifyResponseSignature(
    const std::string& path,
    const std::string& body,
    const std::map<std::string, std::string>& headers,
    const std::string& requestNonce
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
        !base64UrlDecode(kResponsePublicKeySpki, publicKey)) return false;
    if (signature.empty() || signature.size() > 256 || publicKey.empty() || publicKey.size() > 1024) return false;
    const std::string canonical =
        "ultima-response-v1\\nPOST\\n" + path + "\\n" + timestamp + "\\n" + nonce + "\\n" + sha256Hex(body);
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
    nlohmann::json envelope;
    if (!parseJsonLimited(encrypted, envelope)) return false;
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
    std::string requestNonce;
    if (kRequireHmac) {
        const auto timestamp = std::to_string(
            std::chrono::duration_cast<std::chrono::seconds>(
                std::chrono::system_clock::now().time_since_epoch()
            ).count()
        );
        const auto nonce = makeNonce();
        const auto signature = makeSignature(path, timestamp, nonce, requestBody);
        requestNonce = nonce;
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
    }

    CURL* curl = curl_easy_init();
    if (!curl) {
        curl_slist_free_all(headers);
        result.code = "client_error";
        result.message = "Could not initialize libcurl.";
        return result;
    }
    ResponseBuffer response;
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
    const auto hasHeader = [&response](const char* name) {
        const auto found = response.headers.find(name);
        return found != response.headers.end() && !found->second.empty();
    };
    const bool signedResponse = hasHeader("x-ultima-response-timestamp") &&
        hasHeader("x-ultima-response-nonce") && hasHeader("x-ultima-response-signature");
    if (signedResponse) {
        if (!verifyResponseSignature(path, response.body, response.headers, requestNonce)) {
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
        if (kRequireEncryption && json.is_object() && json.value("v", 0) == 1
            && json.contains("iv") && json.contains("ciphertext") && json.contains("tag")) {
            std::string decrypted;
            if (!decryptBody(response.body, path, decrypted)) {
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
inline constexpr std::size_t kMaxResponseBytes = 65'536;
inline constexpr std::size_t kMaxJsonDepth = 32;

struct ConnectResult {
    bool valid;
    std::string code;
    std::string message;
};

struct ResponseBuffer {
    std::string body;
    bool tooLarge = false;
};

inline std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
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

inline bool jsonDepthWithin(const std::string& text, std::size_t maxDepth) {
    std::size_t depth = 0;
    bool inString = false;
    bool escaped = false;
    for (char character : text) {
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (character == '\\\\') {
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

inline bool parseJsonLimited(const std::string& text, nlohmann::json& output) {
    if (!jsonDepthWithin(text, kMaxJsonDepth)) return false;
    try {
        output = nlohmann::json::parse(text);
        return true;
    } catch (const std::exception&) {
        return false;
    }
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

    ResponseBuffer response;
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
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);

    const CURLcode result = curl_easy_perform(curl);
    long httpStatus = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &httpStatus);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    if (response.tooLarge) {
        return {false, "response_too_large", "The server response exceeded the allowed size."};
    }
    if (result != CURLE_OK) {
        return {false, "network_error", curl_easy_strerror(result)};
    }
    if (httpStatus < 200 || httpStatus >= 300) {
        return {false, "http_error", "The server rejected the request."};
    }

    try {
        nlohmann::json json;
        if (!parseJsonLimited(response.body, json)) {
            return {false, "bad_response", "The server returned an invalid response."};
        }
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
  const hmacRequired = sdkType === "json";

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


function javaJsonSupport() {
  return String.raw`
    static final class Json {
        static final class ParseException extends Exception {
            private static final long serialVersionUID = 1L;

            ParseException(String message) {
                super(message);
            }
        }

        private final String input;
        private int index;
        private int depth;

        private Json(String input) {
            this.input = input;
        }

        static Object parse(String text) throws ParseException {
            if (text == null) throw new ParseException("Empty JSON response.");
            Json parser = new Json(text);
            Object value = parser.readValue();
            parser.skipWhitespace();
            if (parser.index != text.length()) throw new ParseException("Unexpected data after JSON value.");
            return value;
        }

        private void skipWhitespace() {
            while (index < input.length()) {
                char current = input.charAt(index);
                if (current == ' ' || current == '\n' || current == '\r' || current == '\t') {
                    index++;
                } else {
                    break;
                }
            }
        }

        private void enter() throws ParseException {
            depth++;
            if (depth > 32) throw new ParseException("JSON is nested too deeply.");
        }

        private Object readValue() throws ParseException {
            skipWhitespace();
            if (index >= input.length()) throw new ParseException("Unexpected end of JSON.");
            char current = input.charAt(index);
            if (current == '{') return readObject();
            if (current == '[') return readArray();
            if (current == '"') return readString();
            if (current == 't' && input.startsWith("true", index)) {
                index += 4;
                return Boolean.TRUE;
            }
            if (current == 'f' && input.startsWith("false", index)) {
                index += 5;
                return Boolean.FALSE;
            }
            if (current == 'n' && input.startsWith("null", index)) {
                index += 4;
                return null;
            }
            if (current == '-' || (current >= '0' && current <= '9')) return readNumber();
            throw new ParseException("Invalid JSON value.");
        }

        private Map<String, Object> readObject() throws ParseException {
            enter();
            index++;
            Map<String, Object> object = new LinkedHashMap<>();
            skipWhitespace();
            if (index < input.length() && input.charAt(index) == '}') {
                index++;
                depth--;
                return object;
            }
            while (true) {
                skipWhitespace();
                if (index >= input.length() || input.charAt(index) != '"') {
                    throw new ParseException("Expected a JSON object key.");
                }
                String key = readString();
                skipWhitespace();
                if (index >= input.length() || input.charAt(index) != ':') {
                    throw new ParseException("Expected ':' in JSON object.");
                }
                index++;
                Object value = readValue();
                object.put(key, value);
                skipWhitespace();
                if (index >= input.length()) throw new ParseException("Unterminated JSON object.");
                char next = input.charAt(index++);
                if (next == '}') {
                    depth--;
                    return object;
                }
                if (next != ',') throw new ParseException("Expected ',' or '}' in JSON object.");
            }
        }

        private List<Object> readArray() throws ParseException {
            enter();
            index++;
            List<Object> array = new ArrayList<>();
            skipWhitespace();
            if (index < input.length() && input.charAt(index) == ']') {
                index++;
                depth--;
                return array;
            }
            while (true) {
                array.add(readValue());
                skipWhitespace();
                if (index >= input.length()) throw new ParseException("Unterminated JSON array.");
                char next = input.charAt(index++);
                if (next == ']') {
                    depth--;
                    return array;
                }
                if (next != ',') throw new ParseException("Expected ',' or ']' in JSON array.");
            }
        }

        private String readString() throws ParseException {
            index++;
            StringBuilder builder = new StringBuilder();
            while (index < input.length()) {
                char current = input.charAt(index++);
                if (current == '"') return builder.toString();
                if (current < 0x20) throw new ParseException("Control character in JSON string.");
                if (current != '\\') {
                    builder.append(current);
                    continue;
                }
                if (index >= input.length()) throw new ParseException("Unterminated JSON escape.");
                char escape = input.charAt(index++);
                switch (escape) {
                    case '"': builder.append('"'); break;
                    case '\\': builder.append('\\'); break;
                    case '/': builder.append('/'); break;
                    case 'b': builder.append('\b'); break;
                    case 'f': builder.append('\f'); break;
                    case 'n': builder.append('\n'); break;
                    case 'r': builder.append('\r'); break;
                    case 't': builder.append('\t'); break;
                    case 'u': {
                        if (index + 4 > input.length()) throw new ParseException("Invalid unicode escape.");
                        int code = 0;
                        for (int digitIndex = 0; digitIndex < 4; digitIndex++) {
                            int digit = Character.digit(input.charAt(index++), 16);
                            if (digit < 0) throw new ParseException("Invalid unicode escape.");
                            code = (code << 4) | digit;
                        }
                        builder.append((char) code);
                        break;
                    }
                    default:
                        throw new ParseException("Invalid JSON escape.");
                }
            }
            throw new ParseException("Unterminated JSON string.");
        }

        private Number readNumber() throws ParseException {
            int start = index;
            if (input.charAt(index) == '-') index++;
            if (index >= input.length()) throw new ParseException("Invalid JSON number.");
            char first = input.charAt(index);
            if (first == '0') {
                index++;
            } else if (first >= '1' && first <= '9') {
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
            } else {
                throw new ParseException("Invalid JSON number.");
            }
            boolean floating = false;
            if (index < input.length() && input.charAt(index) == '.') {
                floating = true;
                index++;
                int fractionStart = index;
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
                if (index == fractionStart) throw new ParseException("Invalid JSON number.");
            }
            if (index < input.length() && (input.charAt(index) == 'e' || input.charAt(index) == 'E')) {
                floating = true;
                index++;
                if (index < input.length() && (input.charAt(index) == '+' || input.charAt(index) == '-')) index++;
                int exponentStart = index;
                while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
                if (index == exponentStart) throw new ParseException("Invalid JSON number.");
            }
            String token = input.substring(start, index);
            try {
                if (floating) {
                    double value = Double.parseDouble(token);
                    if (Double.isNaN(value) || Double.isInfinite(value)) throw new ParseException("Invalid JSON number.");
                    return Double.valueOf(value);
                }
                return Long.valueOf(Long.parseLong(token));
            } catch (NumberFormatException error) {
                try {
                    double value = Double.parseDouble(token);
                    if (Double.isNaN(value) || Double.isInfinite(value)) throw new ParseException("Invalid JSON number.");
                    return Double.valueOf(value);
                } catch (NumberFormatException ignored) {
                    throw new ParseException("Invalid JSON number.");
                }
            }
        }

        static String stringify(Object value) {
            StringBuilder builder = new StringBuilder();
            writeValue(builder, value);
            return builder.toString();
        }

        private static void writeValue(StringBuilder builder, Object value) {
            if (value == null) {
                builder.append("null");
            } else if (value instanceof String) {
                writeString(builder, (String) value);
            } else if (value instanceof Boolean) {
                builder.append(value.toString());
            } else if (value instanceof Number) {
                if (value instanceof Double || value instanceof Float) {
                    double number = ((Number) value).doubleValue();
                    builder.append(Double.isNaN(number) || Double.isInfinite(number) ? "null" : Double.toString(number));
                } else {
                    builder.append(value.toString());
                }
            } else if (value instanceof Map) {
                builder.append('{');
                boolean first = true;
                for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                    if (!first) builder.append(',');
                    first = false;
                    writeString(builder, String.valueOf(entry.getKey()));
                    builder.append(':');
                    writeValue(builder, entry.getValue());
                }
                builder.append('}');
            } else if (value instanceof List) {
                builder.append('[');
                boolean first = true;
                for (Object item : (List<?>) value) {
                    if (!first) builder.append(',');
                    first = false;
                    writeValue(builder, item);
                }
                builder.append(']');
            } else {
                writeString(builder, String.valueOf(value));
            }
        }

        private static void writeString(StringBuilder builder, String value) {
            builder.append('"');
            for (int index = 0; index < value.length(); index++) {
                char current = value.charAt(index);
                switch (current) {
                    case '"': builder.append("\\\""); break;
                    case '\\': builder.append("\\\\"); break;
                    case '\b': builder.append("\\b"); break;
                    case '\f': builder.append("\\f"); break;
                    case '\n': builder.append("\\n"); break;
                    case '\r': builder.append("\\r"); break;
                    case '\t': builder.append("\\t"); break;
                    default:
                        if (current < 0x20) {
                            builder.append(String.format("\\u%04x", (int) current));
                        } else {
                            builder.append(current);
                        }
                }
            }
            builder.append('"');
        }

        @SuppressWarnings("unchecked")
        static Map<String, Object> object(Object value) {
            return value instanceof Map ? (Map<String, Object>) value : null;
        }

        static String string(Map<String, Object> object, String key, String fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof String ? (String) value : fallback;
        }

        static boolean bool(Map<String, Object> object, String key, boolean fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof Boolean ? ((Boolean) value).booleanValue() : fallback;
        }

        static int integer(Map<String, Object> object, String key, int fallback) {
            if (object == null) return fallback;
            Object value = object.get(key);
            return value instanceof Number ? ((Number) value).intValue() : fallback;
        }

        static Long longValue(Map<String, Object> object, String key) {
            if (object == null) return null;
            Object value = object.get(key);
            return value instanceof Number ? Long.valueOf(((Number) value).longValue()) : null;
        }
    }
`;
}

export function jsonJavaSdk(
  endpoint: string,
  heartbeatEndpoint: string,
  product: SdkProductOption,
) {
  const validatePath = new URL(endpoint).pathname;
  const heartbeatPath = new URL(heartbeatEndpoint).pathname;
  return String.raw`import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// Ultima API (HTTPS / JSON) client for Java 8+ and Android.
// Call validateLicense / heartbeatLicense off the UI thread.
public final class UltimaLicenseClient {
    private static final String VALIDATE_ENDPOINT = ${JSON.stringify(endpoint)};
    private static final String HEARTBEAT_ENDPOINT = ${JSON.stringify(heartbeatEndpoint)};
    private static final String VALIDATE_PATH = ${JSON.stringify(validatePath)};
    private static final String HEARTBEAT_PATH = ${JSON.stringify(heartbeatPath)};
    private static final String PRODUCT_SLUG = ${JSON.stringify(product.slug)};
    private static final String CLIENT_VERSION = ${JSON.stringify(product.currentVersion)};
    private static final String HMAC_KEY_HEX = ${JSON.stringify(product.hmacKey)};
    private static final String ENCRYPTION_KEY_HEX = ${JSON.stringify(product.encryptionKey)};
    private static final String RESPONSE_PUBLIC_KEY_SPKI = ${JSON.stringify(product.responsePublicKey)};
    private static final int HEARTBEAT_INTERVAL_SECONDS = ${product.heartbeatIntervalSeconds};
    private static final boolean REQUIRE_ENCRYPTION = ${product.requireEncryption ? "true" : "false"};
    private static final int CONNECT_TIMEOUT_MS = 5000;
    private static final int READ_TIMEOUT_MS = 15000;
    private static final int MAX_RESPONSE_BYTES = 65536;
    private static final int MAX_CIPHERTEXT_BYTES = 32768;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static volatile long serverTimeOffsetSeconds = 0L;

    private UltimaLicenseClient() {}

    public static final class ValidationResult {
        public boolean valid = false;
        public String code = "unknown";
        public String message = "No response message.";
        public String currentVersion = CLIENT_VERSION;
        public String forceUpdateUrl = "";
        public int heartbeatIntervalSeconds = HEARTBEAT_INTERVAL_SECONDS;
        public Map<String, Object> remoteConfig = new LinkedHashMap<>();
    }

    public static ValidationResult validateLicense(String key, String stableHwid) {
        return requestLicense(VALIDATE_ENDPOINT, VALIDATE_PATH, key, stableHwid);
    }

    public static ValidationResult heartbeatLicense(String key, String stableHwid) {
        return requestLicense(HEARTBEAT_ENDPOINT, HEARTBEAT_PATH, key, stableHwid);
    }

    private static ValidationResult requestLicense(String endpoint, String path, String key, String stableHwid) {
        ValidationResult result = new ValidationResult();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("key", key == null ? "" : key);
        payload.put("hwid", stableHwid == null ? "" : stableHwid);
        payload.put("product", PRODUCT_SLUG);
        payload.put("appVersion", CLIENT_VERSION);
        final String plainBody = Json.stringify(payload);

        try {
            URI uri = requireHttps(endpoint);
            if (!path.equals(uri.getRawPath())) throw new IOException("Endpoint path does not match the signing path.");
            for (int attempt = 0; attempt < 2; attempt++) {
                result = new ValidationResult();
                String requestBody;
                if (REQUIRE_ENCRYPTION) {
                    try {
                        requestBody = encryptBody(plainBody, path);
                    } catch (Exception error) {
                        result.code = "client_error";
                        result.message = "Could not encrypt the request.";
                        return result;
                    }
                } else {
                    requestBody = plainBody;
                }
                String timestamp = Long.toString(System.currentTimeMillis() / 1000L + serverTimeOffsetSeconds);
                String nonce = makeNonce();
                String signature = makeSignature(path, timestamp, nonce, requestBody);
                if (nonce == null || signature == null) {
                    result.code = "client_error";
                    result.message = "Could not create the request signature.";
                    return result;
                }

                HttpURLConnection connection = null;
                int httpStatus;
                String responseBody;
                String responseTimestamp = null;
                String responseNonce = null;
                String responseSignature = null;
                try {
                    connection = (HttpURLConnection) uri.toURL().openConnection();
                    connection.setRequestMethod("POST");
                    connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                    connection.setReadTimeout(READ_TIMEOUT_MS);
                    connection.setInstanceFollowRedirects(false);
                    connection.setUseCaches(false);
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setRequestProperty("Accept", "application/json");
                    connection.setRequestProperty("User-Agent", "UltimaSDK-Java/1.0");
                    connection.setRequestProperty("X-Ultima-Timestamp", timestamp);
                    connection.setRequestProperty("X-Ultima-Nonce", nonce);
                    connection.setRequestProperty("X-Ultima-Signature", signature);
                    byte[] requestBytes = requestBody.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(requestBytes);
                    }
                    httpStatus = connection.getResponseCode();
                    responseTimestamp = connection.getHeaderField("X-Ultima-Response-Timestamp");
                    responseNonce = connection.getHeaderField("X-Ultima-Response-Nonce");
                    responseSignature = connection.getHeaderField("X-Ultima-Response-Signature");
                    InputStream input = (httpStatus >= 200 && httpStatus < 300)
                        ? connection.getInputStream()
                        : connection.getErrorStream();
                    responseBody = readLimited(input);
                } catch (IOException error) {
                    result.code = "network_error";
                    result.message = error.getMessage() != null ? error.getMessage() : "Network request failed.";
                    return result;
                } finally {
                    if (connection != null) connection.disconnect();
                }

                boolean signedResponse = responseTimestamp != null && !responseTimestamp.isEmpty()
                    && responseNonce != null && !responseNonce.isEmpty()
                    && responseSignature != null && !responseSignature.isEmpty();
                if (signedResponse) {
                    if (!verifyResponseSignature(path, responseBody, responseTimestamp, responseNonce, responseSignature, nonce)) {
                        result.code = "invalid_response_signature";
                        result.message = "The server response signature is invalid.";
                        return result;
                    }
                } else if (httpStatus >= 200 && httpStatus < 300) {
                    result.code = "invalid_response_signature";
                    result.message = "The server response signature is invalid.";
                    return result;
                }

                Map<String, Object> json;
                try {
                    json = parseResponse(responseBody, path, httpStatus);
                } catch (Json.ParseException error) {
                    result.code = "bad_response";
                    result.message = error.getMessage() != null
                        ? error.getMessage()
                        : "The server returned an invalid response.";
                    return result;
                }

                result.code = Json.string(json, "code", "unknown");
                result.message = Json.string(json, "message", "No response message.");
                result.valid = httpStatus >= 200 && httpStatus < 300 && Json.bool(json, "valid", false);
                Map<String, Object> application = Json.object(json.get("application"));
                if (application != null) {
                    result.currentVersion = Json.string(application, "currentVersion", result.currentVersion);
                    result.forceUpdateUrl = Json.string(application, "forceUpdateUrl", result.forceUpdateUrl);
                    result.heartbeatIntervalSeconds = Json.integer(
                        application, "heartbeatIntervalSeconds", result.heartbeatIntervalSeconds
                    );
                    Map<String, Object> remoteConfig = Json.object(application.get("remoteConfig"));
                    if (remoteConfig != null) result.remoteConfig = remoteConfig;
                }

                Long serverTime = Json.longValue(json, "serverTime");
                boolean clockSkew = result.code.equals("signature_required") || result.code.equals("invalid_signature");
                if (attempt == 0 && clockSkew && serverTime != null) {
                    long nowSeconds = System.currentTimeMillis() / 1000L;
                    serverTimeOffsetSeconds = serverTime.longValue() - nowSeconds;
                    continue;
                }
                return result;
            }
            return result;
        } catch (Exception error) {
            result.code = "client_error";
            result.message = error.getMessage() != null ? error.getMessage() : "Could not prepare the request.";
            return result;
        }
    }

    private static boolean verifyResponseSignature(
        String path,
        String body,
        String timestamp,
        String nonce,
        String signature,
        String requestNonce
    ) {
        try {
            if (timestamp == null || timestamp.isEmpty() || timestamp.length() > 16) return false;
            if (nonce == null || signature == null || requestNonce == null || !requestNonce.equals(nonce)) return false;
            for (int index = 0; index < timestamp.length(); index++) {
                if (!Character.isDigit(timestamp.charAt(index))) return false;
            }
            byte[] signatureBytes = base64UrlDecode(signature);
            byte[] publicKeyDer = base64UrlDecode(RESPONSE_PUBLIC_KEY_SPKI);
            if (signatureBytes == null || publicKeyDer == null) return false;
            PublicKey publicKey = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(publicKeyDer));
            String canonical = "ultima-response-v1\nPOST\n" + path + "\n" + timestamp + "\n" + nonce + "\n"
                + sha256Hex(body.getBytes(StandardCharsets.UTF_8));
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(publicKey);
            verifier.update(canonical.getBytes(StandardCharsets.UTF_8));
            return verifier.verify(signatureBytes);
        } catch (Exception error) {
            return false;
        }
    }

    private static Map<String, Object> parseResponse(String responseBody, String path, int httpStatus)
        throws Json.ParseException {
        Object parsed = Json.parse(responseBody);
        Map<String, Object> json = Json.object(parsed);
        if (json == null) throw new Json.ParseException("The server returned an invalid response.");
        if (!REQUIRE_ENCRYPTION) return json;

        Long version = Json.longValue(json, "v");
        String iv = Json.string(json, "iv", "");
        String ciphertext = Json.string(json, "ciphertext", "");
        String tag = Json.string(json, "tag", "");
        boolean envelope = version != null && version.longValue() == 1L
            && !iv.isEmpty() && !ciphertext.isEmpty() && !tag.isEmpty();
        if (!envelope) {
            if (httpStatus < 200 || httpStatus >= 300) return json;
            throw new Json.ParseException("Encrypted response envelope is missing.");
        }
        String decrypted = decryptBody(responseBody, path);
        if (decrypted == null) throw new Json.ParseException("Could not decrypt the server response.");
        Map<String, Object> inner = Json.object(Json.parse(decrypted));
        if (inner == null) throw new Json.ParseException("The decrypted response is invalid.");
        return inner;
    }

    private static URI requireHttps(String value) throws IOException {
        if (value == null) throw new IOException("Endpoint is missing.");
        URI uri;
        try {
            uri = new URI(value);
        } catch (Exception error) {
            throw new IOException("Endpoint is invalid.");
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null) {
            throw new IOException("Endpoint must be an HTTPS URL without embedded credentials.");
        }
        return uri;
    }

    private static String readLimited(InputStream stream) throws IOException {
        if (stream == null) return "";
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) throw new IOException("Response exceeds the size limit.");
                output.write(buffer, 0, read);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static byte[] hexToBytes(String value) {
        if (value == null || value.length() % 2 != 0) return new byte[0];
        byte[] output = new byte[value.length() / 2];
        for (int index = 0; index < output.length; index++) {
            int high = Character.digit(value.charAt(index * 2), 16);
            int low = Character.digit(value.charAt(index * 2 + 1), 16);
            if (high < 0 || low < 0) return new byte[0];
            output[index] = (byte) ((high << 4) | low);
        }
        return output;
    }

    private static String toHex(byte[] data) {
        StringBuilder builder = new StringBuilder(data.length * 2);
        for (byte value : data) {
            builder.append(Character.forDigit((value >>> 4) & 0x0f, 16));
            builder.append(Character.forDigit(value & 0x0f, 16));
        }
        return builder.toString();
    }

    private static final char[] BASE64_URL_ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();

    private static String base64UrlEncode(byte[] data) {
        StringBuilder builder = new StringBuilder((data.length * 4 + 2) / 3);
        for (int index = 0; index < data.length; index += 3) {
            int first = data[index] & 0xff;
            int second = index + 1 < data.length ? data[index + 1] & 0xff : 0;
            int third = index + 2 < data.length ? data[index + 2] & 0xff : 0;
            builder.append(BASE64_URL_ALPHABET[first >>> 2]);
            builder.append(BASE64_URL_ALPHABET[((first & 0x03) << 4) | (second >>> 4)]);
            if (index + 1 < data.length) {
                builder.append(BASE64_URL_ALPHABET[((second & 0x0f) << 2) | (third >>> 6)]);
            }
            if (index + 2 < data.length) builder.append(BASE64_URL_ALPHABET[third & 0x3f]);
        }
        return builder.toString();
    }

    private static byte[] base64UrlDecode(String value) {
        if (value == null || value.isEmpty() || value.length() % 4 == 1 || value.length() > 65536) return null;
        int outputLength = (value.length() * 3) / 4;
        byte[] output = new byte[outputLength];
        int buffer = 0;
        int bits = 0;
        int index = 0;
        for (int position = 0; position < value.length(); position++) {
            char current = value.charAt(position);
            int digit;
            if (current >= 'A' && current <= 'Z') digit = current - 'A';
            else if (current >= 'a' && current <= 'z') digit = current - 'a' + 26;
            else if (current >= '0' && current <= '9') digit = current - '0' + 52;
            else if (current == '-') digit = 62;
            else if (current == '_') digit = 63;
            else return null;
            buffer = (buffer << 6) | digit;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                if (index >= output.length) return null;
                output[index++] = (byte) ((buffer >>> bits) & 0xff);
            }
        }
        if (index != output.length || (bits > 0 && (buffer & ((1 << bits) - 1)) != 0)) return null;
        return output;
    }

    private static String sha256Hex(byte[] data) throws Exception {
        return toHex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    private static String makeNonce() {
        byte[] bytes = new byte[18];
        RANDOM.nextBytes(bytes);
        return base64UrlEncode(bytes);
    }

    private static String makeSignature(String path, String timestamp, String nonce, String body) {
        try {
            byte[] key = hexToBytes(HMAC_KEY_HEX);
            if (key.length == 0) return null;
            String canonical = "POST\n" + path + "\n" + timestamp + "\n" + nonce + "\n"
                + sha256Hex(body.getBytes(StandardCharsets.UTF_8));
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return toHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            return null;
        }
    }

    private static String requestAad(String path, String direction) {
        return "POST\n" + path + "\n" + direction;
    }

    private static String encryptBody(String plain, String path) throws Exception {
        byte[] key = hexToBytes(ENCRYPTION_KEY_HEX);
        if (key.length != 32) throw new IOException("Invalid encryption key.");
        byte[] iv = new byte[12];
        RANDOM.nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(requestAad(path, "request").getBytes(StandardCharsets.UTF_8));
        byte[] sealed = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        if (sealed.length < 16) throw new IOException("Encryption failed.");
        byte[] ciphertext = Arrays.copyOfRange(sealed, 0, sealed.length - 16);
        byte[] tag = Arrays.copyOfRange(sealed, sealed.length - 16, sealed.length);
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("v", Integer.valueOf(1));
        envelope.put("iv", base64UrlEncode(iv));
        envelope.put("ciphertext", base64UrlEncode(ciphertext));
        envelope.put("tag", base64UrlEncode(tag));
        return Json.stringify(envelope);
    }

    private static String decryptBody(String encrypted, String path) {
        try {
            Map<String, Object> envelope = Json.object(Json.parse(encrypted));
            if (envelope == null) return null;
            Long version = Json.longValue(envelope, "v");
            if (version == null || version.longValue() != 1L) return null;
            byte[] key = hexToBytes(ENCRYPTION_KEY_HEX);
            if (key.length != 32) return null;
            byte[] iv = base64UrlDecode(Json.string(envelope, "iv", ""));
            byte[] ciphertext = base64UrlDecode(Json.string(envelope, "ciphertext", ""));
            byte[] tag = base64UrlDecode(Json.string(envelope, "tag", ""));
            if (iv == null || ciphertext == null || tag == null) return null;
            if (iv.length != 12 || tag.length != 16 || ciphertext.length > MAX_CIPHERTEXT_BYTES) return null;
            byte[] combined = new byte[ciphertext.length + tag.length];
            System.arraycopy(ciphertext, 0, combined, 0, ciphertext.length);
            System.arraycopy(tag, 0, combined, ciphertext.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(requestAad(path, "response").getBytes(StandardCharsets.UTF_8));
            byte[] plain = cipher.doFinal(combined);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception error) {
            return null;
        }
    }

${javaJsonSupport()}
}
`;
}

export function kuroJavaSdk(endpoint: string, product: SdkProductOption) {
  const game = product.slug.toUpperCase();
  return String.raw`import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

// Legacy Kuro-compatible MD5 /connect client for Java 8+ and Android.
// Compatibility only: the embedded secret and MD5 token are not a security boundary.
public final class UltimaKuroClient {
    private static final String CONNECT_ENDPOINT = ${JSON.stringify(endpoint)};
    private static final String GAME = ${JSON.stringify(game)};
    private static final String COMPATIBILITY_SECRET = ${JSON.stringify(product.legacySecret)};
    private static final int CONNECT_TIMEOUT_MS = 5000;
    private static final int READ_TIMEOUT_MS = 15000;
    private static final int MAX_RESPONSE_BYTES = 65536;

    private UltimaKuroClient() {}

    public static final class ConnectResult {
        public boolean valid = false;
        public String code = "unknown";
        public String message = "No response message.";
    }

    public static ConnectResult connect(String userKey, String serial) {
        ConnectResult result = new ConnectResult();
        try {
            URI uri = requireHttps(CONNECT_ENDPOINT);
            String normalizedKey = userKey == null ? "" : userKey.trim();
            String normalizedSerial = serial == null ? "" : serial.trim();
            String requestBody = "game=" + urlEncode(GAME)
                + "&user_key=" + urlEncode(normalizedKey)
                + "&serial=" + urlEncode(normalizedSerial);

            HttpURLConnection connection = null;
            int httpStatus;
            String responseBody;
            try {
                connection = (HttpURLConnection) uri.toURL().openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("User-Agent", "UltimaKuroSDK-Java/1.0");
                byte[] requestBytes = requestBody.getBytes(StandardCharsets.UTF_8);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(requestBytes);
                }
                httpStatus = connection.getResponseCode();
                InputStream input = (httpStatus >= 200 && httpStatus < 300)
                    ? connection.getInputStream()
                    : connection.getErrorStream();
                responseBody = readLimited(input);
            } catch (IOException error) {
                result.code = "network_error";
                result.message = error.getMessage() != null ? error.getMessage() : "Network request failed.";
                return result;
            } finally {
                if (connection != null) connection.disconnect();
            }

            if (httpStatus < 200 || httpStatus >= 300) {
                result.code = "http_error";
                result.message = "The server rejected the request.";
                return result;
            }

            Map<String, Object> json;
            try {
                json = Json.object(Json.parse(responseBody));
            } catch (Json.ParseException error) {
                result.code = "bad_response";
                result.message = "The server returned an invalid response.";
                return result;
            }
            if (json == null) {
                result.code = "bad_response";
                result.message = "The server returned an invalid response.";
                return result;
            }
            if (!Json.bool(json, "status", false)) {
                result.code = Json.string(json, "code", "invalid_license");
                result.message = Json.string(json, "message", "License validation failed.");
                return result;
            }
            Map<String, Object> data = Json.object(json.get("data"));
            String token = data == null ? "" : Json.string(data, "token", "");
            String expected = md5Hex(
                GAME + "-" + normalizedKey + "-" + normalizedSerial + "-" + COMPATIBILITY_SECRET
            );
            if (expected == null || token.length() != expected.length()
                || !MessageDigest.isEqual(
                    token.getBytes(StandardCharsets.UTF_8),
                    expected.getBytes(StandardCharsets.UTF_8)
                )) {
                result.code = "bad_token";
                result.message = "The server response token did not match.";
                return result;
            }
            result.valid = true;
            result.code = "valid";
            result.message = Json.string(json, "message", "License valid.");
            return result;
        } catch (Exception error) {
            result.code = "client_error";
            result.message = error.getMessage() != null ? error.getMessage() : "Could not prepare the request.";
            return result;
        }
    }

    private static URI requireHttps(String value) throws IOException {
        if (value == null) throw new IOException("Endpoint is missing.");
        URI uri;
        try {
            uri = new URI(value);
        } catch (Exception error) {
            throw new IOException("Endpoint is invalid.");
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null) {
            throw new IOException("Endpoint must be an HTTPS URL without embedded credentials.");
        }
        return uri;
    }

    private static String readLimited(InputStream stream) throws IOException {
        if (stream == null) return "";
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) throw new IOException("Response exceeds the size limit.");
                output.write(buffer, 0, read);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String urlEncode(String value) throws Exception {
        return URLEncoder.encode(value, "UTF-8");
    }

    private static String md5Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("MD5");
            byte[] bytes = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder(bytes.length * 2);
            for (byte item : bytes) {
                builder.append(Character.forDigit((item >>> 4) & 0x0f, 16));
                builder.append(Character.forDigit(item & 0x0f, 16));
            }
            return builder.toString();
        } catch (Exception error) {
            return null;
        }
    }

${javaJsonSupport()}
}
`;
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function curlExample(endpoint: string, product: SdkProductOption, sdkType: SdkType) {
  if (sdkType === "kuro") {
    return `curl --fail-with-body --request POST ${shellQuote(endpoint)} \\
  --header 'content-type: application/x-www-form-urlencoded' \\
  --data-urlencode 'game=${product.slug.toUpperCase()}' \\
  --data-urlencode 'user_key=YOUR-GENERATED-LICENSE-KEY' \\
  --data-urlencode 'serial=stable-install-id'`;
  }

  const pathname = new URL(endpoint).pathname;
  const body = JSON.stringify({
    key: "YOUR-GENERATED-LICENSE-KEY",
    hwid: "stable-install-id",
    product: product.slug,
    appVersion: product.currentVersion,
  });
  return `#!/usr/bin/env bash
# Ultima API signed request (HMAC-SHA256). Requires curl and openssl.
set -euo pipefail

endpoint=${shellQuote(endpoint)}
hmac_key_hex=${shellQuote(product.hmacKey)}
body=${shellQuote(body)}
path=${shellQuote(pathname)}

timestamp="$(date +%s)"
nonce="$(openssl rand -base64 18 | tr '+/' '-_' | tr -d '=' | tr -d '\\n')"
body_hash="$(printf '%s' "$body" | openssl dgst -sha256 | awk '{print $NF}')"
canonical="$(printf 'POST\\n%s\\n%s\\n%s\\n%s' "$path" "$timestamp" "$nonce" "$body_hash")"
signature="$(printf '%s' "$canonical" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$hmac_key_hex" | awk '{print $NF}')"

curl --fail-with-body --request POST "$endpoint" \\
  --header 'content-type: application/json' \\
  --header "x-ultima-timestamp: $timestamp" \\
  --header "x-ultima-nonce: $nonce" \\
  --header "x-ultima-signature: $signature" \\
  --data "$body"
`;
}
