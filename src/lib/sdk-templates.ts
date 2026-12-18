export type SdkType = "json" | "kuro";
export type CodeFormat = "cpp" | "curl" | "java";
export type SdkProtectedStringKey =
  | "validateEndpoint"
  | "heartbeatEndpoint"
  | "validatePath"
  | "heartbeatPath"
  | "connectEndpoint";
export type SdkProtectedStrings = Partial<Record<SdkProtectedStringKey, string>>;
export type SdkStringKdf = "sha256" | "sha384" | "sha512";
export type SdkStringProtectionProfile = {
  keyShareAHex: string;
  keyShareBHex: string;
  label: string;
  maskHex: string;
  rotation: number;
  kdf: SdkStringKdf;
  token: string;
  suffix: string;
};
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
  sdkStringEncryption: boolean;
  protectedStrings?: SdkProtectedStrings;
  sdkStringProtection?: SdkStringProtectionProfile;
  active: boolean;
};

export function sdkEndpoints(projectBase: string, slug: string) {
  const productBase = `${projectBase}/applications/${encodeURIComponent(slug)}`;
  return {
    productBase,
    validate: `${productBase}/validate`,
    heartbeat: `${productBase}/heartbeat`,
    connect: `${productBase}/connect`,
  };
}

// The standalone SDKs embed a transformed profile blob so it is not an immediately
// recognizable Base64 token in a binary. This is obfuscation; the client still has
// everything required to reverse it at runtime.
function standaloneProfileBlob(profile: SdkStringProtectionProfile): string {
  const base64 = profile.token.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const transformed = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    const mask = (0xa7 + index * 29) & 0xff;
    const value = bytes[index] ^ mask;
    const shift = index % 7 + 1;
    transformed[index] = ((value << shift) | (value >> (8 - shift))) & 0xff;
  }
  let output = "";
  for (const byte of transformed) output += String.fromCharCode(byte);
  return btoa(output).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function cppKdfExpression(profile: SdkStringProtectionProfile) {
  return profile.kdf === "sha384" ? "EVP_sha384()" : profile.kdf === "sha512" ? "EVP_sha512()" : "EVP_sha256()";
}

function javaKdfExpression(profile: SdkStringProtectionProfile) {
  return JSON.stringify(`Hmac${profile.kdf.toUpperCase()}`);
}

function cppSdkStringSupportCode(
  profile: SdkStringProtectionProfile,
  endpointFunctions: string,
) {
  const decodeName = `decodeSdkString_${profile.suffix}`;
  const profileName = `k${profile.suffix}Data`;
  const rotateName = `rotate_${profile.suffix}`;
  return `inline constexpr char ${profileName}[] = ${JSON.stringify(standaloneProfileBlob(profile))};

inline unsigned char ${rotateName}(unsigned char value, int amount) {
    const int shift = amount & 7;
    return shift == 0 ? value : static_cast<unsigned char>((value >> shift) | (value << (8 - shift)));
}

inline std::string ${decodeName}(const std::string& payload, const std::string& purpose) {
    std::vector<unsigned char> encoded;
    if (payload.empty() || !base64UrlDecode(payload, encoded) || encoded.size() < 29 || encoded.size() > 4096) return {};
    std::vector<unsigned char> profile;
    if (!base64UrlDecode(${profileName}, profile) || profile.size() != 99) return {};
    for (std::size_t index = 0; index < profile.size(); ++index) {
        const int shift = static_cast<int>(index % 7) + 1;
        const unsigned char value = static_cast<unsigned char>((profile[index] >> shift) | (profile[index] << (8 - shift)));
        profile[index] = static_cast<unsigned char>(value ^ ((0xa7 + index * 29) & 0xff));
    }
    if (profile[0] != 1) return {};
    static constexpr char hex[] = "0123456789abcdef";
    std::string label;
    for (std::size_t i = 3; i < 19; ++i) { label.push_back(hex[profile[i] >> 4]); label.push_back(hex[profile[i] & 15]); }
    std::vector<unsigned char> blob(encoded.size());
    for (std::size_t index = 0; index < encoded.size(); ++index) {
        blob[index] = static_cast<unsigned char>(
            ${rotateName}(encoded[index], profile[2]) ^ profile[19 + (index % 16)]
        );
    }
    const std::size_t ivSize = 12;
    const std::size_t tagSize = 16;
    if (blob.size() <= ivSize + tagSize) return {};
    const std::size_t ciphertextSize = blob.size() - ivSize - tagSize;
    std::array<unsigned char, 32> key{};
    for (std::size_t index = 0; index < key.size(); ++index) {
        key[index] = static_cast<unsigned char>(profile[35 + index] ^ profile[67 + index]);
    }
    const std::string aad = std::string("ultima-sdk-string:v2:") + label + ":" + kProductSlug + ":" + purpose;
    std::array<unsigned char, EVP_MAX_MD_SIZE> derived{};
    unsigned int derivedLength = 0;
    if (HMAC(${cppKdfExpression(profile)}, key.data(), static_cast<int>(key.size()),
        reinterpret_cast<const unsigned char*>(aad.data()), aad.size(), derived.data(), &derivedLength) == nullptr ||
        derivedLength < 32) return {};
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return {};
    std::string plain(ciphertextSize + 16, '\\0');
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

${endpointFunctions}`;
}

function kuroCppSdkStringSupportCode(profile: SdkStringProtectionProfile, endpointExpr: string) {
  const decodeName = `sdkDecodeSdkString_${profile.suffix}`;
  const profileName = `k${profile.suffix}Data`;
  const rotateName = `rotate_${profile.suffix}`;
  return `inline constexpr char ${profileName}[] = ${JSON.stringify(standaloneProfileBlob(profile))};

inline bool sdkBase64UrlDecode(const std::string& value, std::vector<unsigned char>& output) {
    std::string encoded = value;
    for (char& character : encoded) {
        if (character == '-') character = '+';
        else if (character == '_') character = '/';
    }
    if (encoded.empty() || encoded.size() % 4 == 1 || encoded.size() > 65536) return false;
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

inline unsigned char ${rotateName}(unsigned char value, int amount) {
    const int shift = amount & 7;
    return shift == 0 ? value : static_cast<unsigned char>((value >> shift) | (value << (8 - shift)));
}

inline std::string ${decodeName}(const std::string& payload, const std::string& purpose) {
    std::vector<unsigned char> encoded;
    if (payload.empty() || !sdkBase64UrlDecode(payload, encoded) || encoded.size() < 29 || encoded.size() > 4096) return {};
    std::vector<unsigned char> profile;
    if (!sdkBase64UrlDecode(${profileName}, profile) || profile.size() != 99) return {};
    for (std::size_t index = 0; index < profile.size(); ++index) {
        const int shift = static_cast<int>(index % 7) + 1;
        const unsigned char value = static_cast<unsigned char>((profile[index] >> shift) | (profile[index] << (8 - shift)));
        profile[index] = static_cast<unsigned char>(value ^ ((0xa7 + index * 29) & 0xff));
    }
    if (profile[0] != 1) return {};
    static constexpr char hex[] = "0123456789abcdef";
    std::string label;
    for (std::size_t i = 3; i < 19; ++i) { label.push_back(hex[profile[i] >> 4]); label.push_back(hex[profile[i] & 15]); }
    std::vector<unsigned char> blob(encoded.size());
    for (std::size_t index = 0; index < encoded.size(); ++index) {
        blob[index] = static_cast<unsigned char>(
            ${rotateName}(encoded[index], profile[2]) ^ profile[19 + (index % 16)]
        );
    }
    const std::size_t ivSize = 12;
    const std::size_t tagSize = 16;
    if (blob.size() <= ivSize + tagSize) return {};
    const std::size_t ciphertextSize = blob.size() - ivSize - tagSize;
    std::array<unsigned char, 32> key{};
    for (std::size_t index = 0; index < key.size(); ++index) {
        key[index] = static_cast<unsigned char>(profile[35 + index] ^ profile[67 + index]);
    }
    const std::string aad = std::string("ultima-sdk-string:v2:") + label + ":" + kProductSlug + ":" + purpose;
    std::array<unsigned char, EVP_MAX_MD_SIZE> derived{};
    unsigned int derivedLength = 0;
    if (HMAC(${cppKdfExpression(profile)}, key.data(), static_cast<int>(key.size()),
        reinterpret_cast<const unsigned char*>(aad.data()), aad.size(), derived.data(), &derivedLength) == nullptr ||
        derivedLength < 32) return {};
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    if (!context) return {};
    std::string plain(ciphertextSize + 16, '\\0');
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

inline const std::string& sdkConnectEndpoint() {
    static const std::string value = ${endpointExpr};
    return value;
}`;
}

function javaSdkStringConstants(profile: SdkStringProtectionProfile) {
  return `    private static final String P_${profile.suffix.toUpperCase()}_DATA = ${JSON.stringify(standaloneProfileBlob(profile))};`;
}

function javaSdkStringMethod(profile: SdkStringProtectionProfile) {
  const decodeName = `decodeSdkString_${profile.suffix}`;
  const profileName = `P_${profile.suffix.toUpperCase()}_DATA`;
  const rotateName = `rotate_${profile.suffix}`;
  const kdf = javaKdfExpression(profile);
  return `    private static int ${rotateName}(int value, int amount) {
        int shift = amount & 7;
        return shift == 0
            ? value & 0xff
            : (((value & 0xff) >>> shift) | ((value & 0xff) << (8 - shift))) & 0xff;
    }

    private static String ${decodeName}(String payload, String purpose) {
        if (payload == null || payload.isEmpty()) return null;
        try {
            byte[] encoded = base64UrlDecode(payload);
            if (encoded == null || encoded.length < 29 || encoded.length > 4096) return null;
            byte[] profile = base64UrlDecode(${profileName});
            if (profile == null || profile.length != 99) return null;
            for (int index = 0; index < profile.length; index++) {
                int shift = index % 7 + 1;
                int value = ((profile[index] & 0xff) >>> shift) | ((profile[index] & 0xff) << (8 - shift));
                profile[index] = (byte) ((value & 0xff) ^ ((0xa7 + index * 29) & 0xff));
            }
            if (profile[0] != 1) return null;
            StringBuilder labelBuilder = new StringBuilder(32);
            for (int i = 3; i < 19; i++) labelBuilder.append(String.format(java.util.Locale.ROOT, "%02x", profile[i] & 0xff));
            String label = labelBuilder.toString();
            byte[] blob = new byte[encoded.length];
            for (int index = 0; index < encoded.length; index++) {
                blob[index] = (byte) (
                    ${rotateName}(encoded[index] & 0xff, profile[2] & 0xff)
                        ^ (profile[19 + (index % 16)] & 0xff)
                );
            }
            int ciphertextLength = blob.length - 12 - 16;
            if (ciphertextLength <= 0) return null;
            byte[] key = new byte[32];
            for (int index = 0; index < key.length; index++) {
                key[index] = (byte) (profile[35 + index] ^ profile[67 + index]);
            }
            String aad = "ultima-sdk-string:v2:" + label + ":" + PRODUCT_SLUG + ":" + purpose;
            Mac mac = Mac.getInstance(${kdf});
            mac.init(new SecretKeySpec(key, ${kdf}));
            byte[] derived = mac.doFinal(aad.getBytes(StandardCharsets.UTF_8));
            if (derived.length < 32) return null;
            byte[] aesKey = Arrays.copyOf(derived, 32);
            byte[] iv = Arrays.copyOfRange(blob, 0, 12);
            byte[] ciphertext = Arrays.copyOfRange(blob, 12, 12 + ciphertextLength);
            byte[] tag = Arrays.copyOfRange(blob, 12 + ciphertextLength, blob.length);
            byte[] combined = new byte[ciphertext.length + tag.length];
            System.arraycopy(ciphertext, 0, combined, 0, ciphertext.length);
            System.arraycopy(tag, 0, combined, ciphertext.length, tag.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(aesKey, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(combined), StandardCharsets.UTF_8);
        } catch (Exception error) {
            return null;
        }
    }`;
}

function omitUnusedCppEncryption(source: string): string {
  return source
    .replace(/inline constexpr char kEncryptionKeyHex\[\] = [^;]+;\r?\n/, "")
    .replace(/inline std::string requestAad\([\s\S]*?\ninline ValidationResult requestLicense\(/, "inline ValidationResult requestLicense(")
    .replace(/    if \(kRequireEncryption && !encryptBody\(plainBody, path, requestBody\)\) \{[\s\S]*?\n    \}\n/, "")
    .replace(/        const bool encryptedEnvelope = [\s\S]*?(?=\n        result\.code = json\.value)/, "");
}

function omitUnusedJavaEncryption(source: string): string {
  return source
    .replace(/import javax\.crypto\.Cipher;\r?\n/, "")
    .replace(/import javax\.crypto\.spec\.GCMParameterSpec;\r?\n/, "")
    .replace(/    private static final String ENCRYPTION_KEY_HEX = [^;]+;\r?\n/, "")
    .replace(/    private static final int MAX_CIPHERTEXT_BYTES = \d+;\r?\n/, "")
    .replace(/                String requestBody;\r?\n                if \(REQUIRE_ENCRYPTION\) \{[\s\S]*?\r?\n                \}\r?\n                String timestamp =/, "                String requestBody = plainBody;\n                String timestamp =")
    .replace(/        if \(!REQUIRE_ENCRYPTION\) return json;[\s\S]*?        return inner;/, "        return json;")
    .replace(/    private static String requestAad\([\s\S]*?(?=    static final class Json)/, "");
}

export function jsonCppSdk(
  endpoint: string,
  heartbeatEndpoint: string,
  product: SdkProductOption,
) {
  const validatePath = new URL(endpoint).pathname;
  const heartbeatPath = new URL(heartbeatEndpoint).pathname;
  const protectedStrings = product.protectedStrings ?? {};
  const profile = product.sdkStringEncryption ? product.sdkStringProtection : undefined;
  const decodeName = profile ? `decodeSdkString_${profile.suffix}` : "";
  const cppStringExpr = (key: SdkProtectedStringKey, plain: string, purpose: string) =>
    profile
      ? `${decodeName}(${JSON.stringify(protectedStrings[key] ?? "")}, ${JSON.stringify(purpose)})`
      : JSON.stringify(plain);
  const cppSdkStringFunction = (name: string, expression: string) =>
    `inline const std::string& ${name}() {\n    static const std::string value = ${expression};\n    return value;\n}`;
  const cppEndpointFunctions = [
    cppSdkStringFunction("sdkValidateEndpoint", cppStringExpr("validateEndpoint", endpoint, "validate-url")),
    cppSdkStringFunction("sdkHeartbeatEndpoint", cppStringExpr("heartbeatEndpoint", heartbeatEndpoint, "heartbeat-url")),
    cppSdkStringFunction("sdkValidatePath", cppStringExpr("validatePath", validatePath, "validate-path")),
    cppSdkStringFunction("sdkHeartbeatPath", cppStringExpr("heartbeatPath", heartbeatPath, "heartbeat-path")),
  ].join("\n\n");
  const cppSupport = profile
    ? cppSdkStringSupportCode(profile, cppEndpointFunctions)
    : cppEndpointFunctions;
  const generated = `#pragma once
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

${cppSupport}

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
    const std::string& endpoint,
    const std::string& path,
    const std::string& key,
    const std::string& stableHwid
) {
    ValidationResult result;
    if (endpoint.empty() || path.empty()) {
        result.code = "client_error";
        result.message = "The SDK configuration is invalid.";
        return result;
    }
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
    curl_easy_setopt(curl, CURLOPT_URL, endpoint.c_str());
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
        const bool encryptedEnvelope = json.is_object() && json.value("v", 0) == 1 &&
            json.contains("iv") && json.contains("ciphertext") && json.contains("tag");
        if (httpStatus >= 200 && httpStatus < 300 && kRequireEncryption && !encryptedEnvelope) {
            result.code = "bad_response";
            result.message = "Could not decrypt the server response.";
            return result;
        }
        if (signedResponse && kRequireEncryption && encryptedEnvelope) {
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
    return requestLicense(sdkValidateEndpoint(), sdkValidatePath(), key, stableHwid);
}

inline ValidationResult heartbeatLicense(const std::string& key, const std::string& stableHwid) {
    return requestLicense(sdkHeartbeatEndpoint(), sdkHeartbeatPath(), key, stableHwid);
}

} // namespace ultima
`;
  return product.requireEncryption ? generated : omitUnusedCppEncryption(generated);
}

export function kuroCppSdk(endpoint: string, product: SdkProductOption) {
  const game = product.slug.toUpperCase();
  const protectedStrings = product.protectedStrings ?? {};
  const profile = product.sdkStringEncryption ? product.sdkStringProtection : undefined;
  const connectExpr = profile
    ? `sdkDecodeSdkString_${profile.suffix}(${JSON.stringify(protectedStrings.connectEndpoint ?? "")}, "connect-url")`
    : JSON.stringify(endpoint);
  const kuroSupport = profile
    ? kuroCppSdkStringSupportCode(profile, connectExpr)
    : `inline const std::string& sdkConnectEndpoint() {
    static const std::string value = ${connectExpr};
    return value;
}`;
  return `#pragma once
#include <array>
#include <curl/curl.h>
#include <iomanip>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <sstream>
#include <string>
#include <vector>
#include "nlohmann/json.hpp"

namespace ultima_kuro_legacy {

inline constexpr char kProductSlug[] = ${JSON.stringify(product.slug)};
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

${kuroSupport}

// Legacy compatibility only. The client secret is recoverable from a distributed binary.
// Call curl_global_init(CURL_GLOBAL_DEFAULT) once before using this SDK.
inline ConnectResult connect(const std::string& userKey, const std::string& serial) {
    const std::string& endpoint = sdkConnectEndpoint();
    if (endpoint.empty()) return {false, "client_error", "The SDK configuration is invalid."};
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

    curl_easy_setopt(curl, CURLOPT_URL, endpoint.c_str());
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
  const protectedStrings = product.protectedStrings ?? {};
  const profile = product.sdkStringEncryption ? product.sdkStringProtection : undefined;
  const decodeName = profile ? `decodeSdkString_${profile.suffix}` : "";
  const javaStringExpr = (key: SdkProtectedStringKey, plain: string, purpose: string) =>
    profile
      ? `${decodeName}(${JSON.stringify(protectedStrings[key] ?? "")}, ${JSON.stringify(purpose)})`
      : JSON.stringify(plain);
  const javaSupportConstants = profile ? javaSdkStringConstants(profile) : "";
  const javaSupportMethod = profile ? javaSdkStringMethod(profile) : "";
  const generated = String.raw`import java.io.ByteArrayOutputStream;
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
    private static final String PRODUCT_SLUG = ${JSON.stringify(product.slug)};
    private static final String CLIENT_VERSION = ${JSON.stringify(product.currentVersion)};
    private static final String HMAC_KEY_HEX = ${JSON.stringify(product.hmacKey)};
    private static final String ENCRYPTION_KEY_HEX = ${JSON.stringify(product.encryptionKey)};
    private static final String RESPONSE_PUBLIC_KEY_SPKI = ${JSON.stringify(product.responsePublicKey)};
${javaSupportConstants}
    private static final String VALIDATE_ENDPOINT = ${javaStringExpr("validateEndpoint", endpoint, "validate-url")};
    private static final String HEARTBEAT_ENDPOINT = ${javaStringExpr("heartbeatEndpoint", heartbeatEndpoint, "heartbeat-url")};
    private static final String VALIDATE_PATH = ${javaStringExpr("validatePath", validatePath, "validate-path")};
    private static final String HEARTBEAT_PATH = ${javaStringExpr("heartbeatPath", heartbeatPath, "heartbeat-path")};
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
        if (endpoint == null || path == null || endpoint.isEmpty() || path.isEmpty()) {
            result.code = "client_error";
            result.message = "The SDK configuration is invalid.";
            return result;
        }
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

${javaSupportMethod}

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
  return product.requireEncryption ? generated : omitUnusedJavaEncryption(generated);
}

export function kuroJavaSdk(endpoint: string, product: SdkProductOption) {
  const game = product.slug.toUpperCase();
  const protectedStrings = product.protectedStrings ?? {};
  const profile = product.sdkStringEncryption ? product.sdkStringProtection : undefined;
  const decodeName = profile ? `decodeSdkString_${profile.suffix}` : "";
  const javaStringExpr = (key: SdkProtectedStringKey, plain: string, purpose: string) =>
    profile
      ? `${decodeName}(${JSON.stringify(protectedStrings[key] ?? "")}, ${JSON.stringify(purpose)})`
      : JSON.stringify(plain);
  const javaSupportConstants = profile ? javaSdkStringConstants(profile) : "";
  const javaSupportMethod = profile ? javaSdkStringMethod(profile) : "";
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
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// Legacy Kuro-compatible MD5 /connect client for Java 8+ and Android.
// Compatibility only: the embedded secret and MD5 token are not a security boundary.
public final class UltimaKuroClient {
    private static final String PRODUCT_SLUG = ${JSON.stringify(product.slug)};
    private static final String GAME = ${JSON.stringify(game)};
    private static final String COMPATIBILITY_SECRET = ${JSON.stringify(product.legacySecret)};
${javaSupportConstants}
    private static final String CONNECT_ENDPOINT = ${javaStringExpr("connectEndpoint", endpoint, "connect-url")};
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
        if (CONNECT_ENDPOINT == null || CONNECT_ENDPOINT.isEmpty()) {
            result.code = "client_error";
            result.message = "The SDK configuration is invalid.";
            return result;
        }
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

${javaSupportMethod}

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
