"use client";

import { AlertTriangle, Check, Copy, Download, Loader2, Send } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import Prism from "prismjs";
import type { TokenStream } from "prismjs";
import "prismjs/components/prism-c";
import "prismjs/components/prism-cpp";
import "prismjs/components/prism-bash";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";

type SdkType = "json" | "kuro";
type CodeFormat = "cpp" | "curl";
type ProductOption = {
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

function jsonCppSdk(
  endpoint: string,
  heartbeatEndpoint: string,
  product: ProductOption,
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
    std::string output(4 * ((size + 2) / 3), '\\0');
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
        if (kRequireEncryption) {
            std::string decrypted;
            if (!decryptBody(responseBody, path, decrypted)) {
                result.code = "bad_response";
                result.message = "Could not decrypt the server response.";
                return result;
            }
            responseBody = std::move(decrypted);
        }
        const auto json = nlohmann::json::parse(responseBody);
        result.code = json.value("code", std::string("unknown"));
        result.message = json.value("message", std::string("No response message."));
        result.valid = httpStatus >= 200 && httpStatus < 300 && json.value("valid", false);
        if (json.contains("application") && json["application"].is_object()) {
            const auto& application = json["application"];
            result.currentVersion = application.value("currentVersion", std::string{});
            result.forceUpdateUrl = application.value("forceUpdateUrl", std::string{});
            result.heartbeatIntervalSeconds = application.value(
                "heartbeatIntervalSeconds", kHeartbeatIntervalSeconds
            );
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

function kuroCppSdk(endpoint: string, product: ProductOption) {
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

function curlExample(endpoint: string, product: ProductOption, sdkType: SdkType) {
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

export function SdkConsole({
  projectBase,
  products,
}: {
  projectBase: string;
  products: ProductOption[];
}) {
  const [productId, setProductId] = useState(
    (products.find((item) => item.active) ?? products[0])?.id ?? "",
  );
  const [sdkType, setSdkType] = useState<SdkType>("json");
  const product = products.find((item) => item.id === productId);

  if (!product) {
    return (
      <Card className="p-5">
        <p className="text-sm font-medium text-fg">Create an application first</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          The SDK generator binds each generated client to an application&apos;s dedicated endpoint. Create an
          application in Applications, then return here to copy or download its SDK.
        </p>
        <Link
          href="/admin/products"
          className="mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-3 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-dim"
        >
          Open Applications
        </Link>
      </Card>
    );
  }
  if (
    (product.requireHmac && !product.hmacKey) ||
    (product.requireEncryption && !product.encryptionKey)
  ) {
    return (
      <Card className="border-warning/30 p-5">
        <p className="text-sm font-medium text-fg">API protection is not configured</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          This application requires HMAC or AES-GCM, but the server cannot derive its SDK keys. Configure
          <code className="mono mx-1 text-fg">KEY_ENCRYPTION_SECRET</code>
          and reload the panel before generating code.
        </p>
      </Card>
    );
  }

  const productBase = `${projectBase}/applications/${encodeURIComponent(product.slug)}`;
  const endpoint = sdkType === "kuro" ? `${productBase}/connect` : `${productBase}/validate`;
  const heartbeatEndpoint = `${productBase}/heartbeat`;
  const curlAllowed = sdkType === "kuro" || (!product.requireHmac && !product.requireEncryption);
  const code = (format: CodeFormat) =>
    format === "cpp"
      ? sdkType === "kuro"
        ? kuroCppSdk(endpoint, product)
        : jsonCppSdk(endpoint, heartbeatEndpoint, product)
      : curlAllowed
        ? curlExample(endpoint, product, sdkType)
        : "cURL is unavailable because this application requires HMAC signatures or AES-256-GCM encryption. Use the generated C++ SDK.";

  return (
    <div className="space-y-5">
      {!product.active ? (
        <Card className="border-warning/30 p-4">
          <p className="text-xs font-medium text-warning">This application is disabled</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            The SDK code is still generated for this application, but live requests will return
            <code className="mono mx-1 text-fg">application_offline</code>
            until it is enabled in Applications.
          </p>
        </Card>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted" htmlFor="sdk-product">
          Application
          <Select
            id="sdk-product"
            value={productId}
            onChange={(event) => setProductId(event.target.value)}
            className="mt-1.5"
          >
            {products.map((item) => (
              <option key={item.id} value={item.id}>
                {item.slug} ({item.name}){item.active ? "" : " — disabled"}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-xs font-medium text-muted" htmlFor="sdk-type">
          SDK type
          <Select
            id="sdk-type"
            value={sdkType}
            onChange={(event) => setSdkType(event.target.value as SdkType)}
            className="mt-1.5"
          >
            <option value="json">Ultima API · HTTPS / JSON (recommended)</option>
            <option value="kuro" disabled={!product.allowLegacyConnect || !product.legacySecret}>
              Kuro-compatible legacy · MD5{!product.allowLegacyConnect ? " (disabled for this app)" : product.legacySecret ? "" : " (server secret not configured)"}
            </option>
          </Select>
        </label>
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-tight text-fg">Generated endpoint</p>
            <p className="mono mt-1 break-all text-[11px] text-muted">
              POST {endpoint}
            </p>
          </div>
          <span className="shrink-0 rounded-md border border-line-soft bg-panel-2 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
            {sdkType === "kuro" ? "Legacy compatibility" : "Recommended"}
          </span>
        </div>
        <CodePanel sdkType={sdkType} code={code} curlAllowed={curlAllowed} />
      </Card>

      <ApiTester endpoint={endpoint} sdkType={sdkType} product={product} />
    </div>
  );
}

function renderPrismStream(stream: TokenStream, keyPrefix: string): ReactNode {
  if (typeof stream === "string") return stream;
  if (Array.isArray(stream)) {
    return stream.map((part, index) => renderPrismStream(part, `${keyPrefix}-${index}`));
  }
  const aliases = Array.isArray(stream.alias)
    ? stream.alias
    : stream.alias
      ? [stream.alias]
      : [];
  const className = ["token", stream.type, ...aliases].join(" ");
  return (
    <span key={keyPrefix} className={className}>
      {renderPrismStream(stream.content, `${keyPrefix}-inner`)}
    </span>
  );
}

function CodePanel({
  sdkType,
  code,
  curlAllowed,
}: {
  sdkType: SdkType;
  code: (format: CodeFormat) => string;
  curlAllowed: boolean;
}) {
  const [format, setFormat] = useState<CodeFormat>("cpp");
  const displayedFormat = !curlAllowed && format === "curl" ? "cpp" : format;
  const source = code(displayedFormat);
  const grammar = displayedFormat === "cpp" ? Prism.languages.cpp : Prism.languages.bash;
  const highlighted = useMemo(
    () => (grammar ? Prism.tokenize(source, grammar) : source),
    [grammar, source],
  );

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(source);
      toast.success("Code copied.");
    } catch {
      toast.error("Clipboard access failed. Select and copy the code manually.");
    }
  }

  function downloadCode() {
    const blob = new Blob([source], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download =
      displayedFormat === "cpp"
        ? sdkType === "kuro"
          ? "ultima-kuro-legacy-sdk.hpp"
          : "ultima-license-sdk.hpp"
        : sdkType === "kuro"
          ? "ultima-kuro-connect.sh"
          : "ultima-validate.sh";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="flex rounded-lg border border-line bg-ink-2 p-0.5" aria-label="Code format">
          <button
            type="button"
            onClick={() => setFormat("cpp")}
            aria-pressed={displayedFormat === "cpp"}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${displayedFormat === "cpp" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
          >
            C++ (ImGui / Android)
          </button>
          <button
            type="button"
            onClick={() => setFormat("curl")}
            aria-pressed={displayedFormat === "curl"}
            disabled={!curlAllowed}
            title={!curlAllowed ? "Use the C++ SDK for protected applications." : undefined}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${displayedFormat === "curl" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            cURL
          </button>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={copyCode}>
            <Copy className="size-3.5" />
            Copy
          </Button>
          <Button variant="secondary" size="sm" onClick={downloadCode}>
            <Download className="size-3.5" />
            Download
          </Button>
        </div>
      </div>
      <pre className="code-highlight max-h-[34rem] overflow-auto rounded-b-xl bg-ink-2 p-4 text-[11px] leading-relaxed text-fg/85">
        <code>{typeof highlighted === "string" ? highlighted : renderPrismStream(highlighted, "sdk")}</code>
      </pre>
      <div className="flex items-start gap-2 border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-muted">
        {sdkType === "kuro" ? (
          <>
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <p>
              Legacy MD5 only. The generated compatibility secret is embedded in the binary and can be extracted;
              do not treat it as protection against a determined attacker.
            </p>
          </>
        ) : (
          <>
            <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <p>
              Use a stable, app-generated installation identifier for <code className="mono text-fg">hwid</code>.
              Call this blocking network helper off the ImGui render thread. A client-side “valid” result can still
              be patched.
            </p>
          </>
        )}
      </div>
      <p className="px-5 pb-4 text-[11px] leading-relaxed text-muted">
        The C++ helper is UI-agnostic: call it from an ImGui/Android worker thread and render its result on the UI
        thread.
        {" It requires libcurl, OpenSSL, and nlohmann/json."}
        {" "}Call <code className="mono text-fg">curl_global_init</code> once during application startup.
      </p>
    </>
  );
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function hexToBytes(value: string) {
  if (!/^(?:[a-f0-9]{2})+$/i.test(value)) throw new Error("Missing application API key material.");
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function bytesToHex(value: ArrayBuffer) {
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function prepareProtectedRequest(
  payload: unknown,
  product: ProductOption,
  pathname: string,
) {
  const encoder = new TextEncoder();
  let body = JSON.stringify(payload);
  if (product.requireEncryption) {
    const key = await crypto.subtle.importKey("raw", hexToBytes(product.encryptionKey), "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = encoder.encode(`POST\n${pathname}\nrequest`);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      key,
      encoder.encode(body),
    ));
    const ciphertext = encrypted.slice(0, -16);
    const tag = encrypted.slice(-16);
    body = JSON.stringify({
      v: 1,
      iv: bytesToBase64Url(iv),
      ciphertext: bytesToBase64Url(ciphertext),
      tag: bytesToBase64Url(tag),
    });
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (product.requireHmac) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(18)));
    const bodyHash = bytesToHex(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
    const canonical = `POST\n${pathname}\n${timestamp}\n${nonce}\n${bodyHash}`;
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(product.hmacKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = bytesToHex(await crypto.subtle.sign("HMAC", key, encoder.encode(canonical)));
    headers["x-ultima-timestamp"] = timestamp;
    headers["x-ultima-nonce"] = nonce;
    headers["x-ultima-signature"] = signature;
  }
  return { body, headers };
}

async function parseProtectedResponse(response: Response, product: ProductOption, pathname: string) {
  const rawBody = await response.text();
  if (!product.requireEncryption) return JSON.parse(rawBody) as unknown;
  const envelope = JSON.parse(rawBody) as { v?: number; iv?: string; ciphertext?: string; tag?: string };
  if (envelope.v !== 1 || !envelope.iv || !envelope.ciphertext || !envelope.tag) {
    throw new Error("The server returned an invalid encryption envelope.");
  }
  const key = await crypto.subtle.importKey("raw", hexToBytes(product.encryptionKey), "AES-GCM", false, ["decrypt"]);
  const ciphertext = base64UrlToBytes(envelope.ciphertext);
  const tag = base64UrlToBytes(envelope.tag);
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64UrlToBytes(envelope.iv),
      additionalData: new TextEncoder().encode(`POST\n${pathname}\nresponse`),
      tagLength: 128,
    },
    key,
    combined,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
}

function ApiTester({
  endpoint,
  sdkType,
  product,
}: {
  endpoint: string;
  sdkType: SdkType;
  product: ProductOption;
}) {
  const [key, setKey] = useState("");
  const [hwid, setHwid] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [response, setResponse] = useState<{ status?: number; body: unknown; error?: string } | null>(null);

  async function sendRequest() {
    setPending(true);
    setResponse(null);
    try {
      const requestBody =
        sdkType === "kuro"
          ? new URLSearchParams({
              game: product.slug.toUpperCase(),
              user_key: key,
              serial: hwid,
            })
          : null;
      const protectedRequest =
        sdkType === "kuro"
          ? null
          : await prepareProtectedRequest(
              { key, hwid, product: product.slug, appVersion: product.currentVersion },
              product,
              new URL(endpoint).pathname,
            );
      const result = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...(sdkType === "kuro" ? { "content-type": "application/x-www-form-urlencoded" } : protectedRequest?.headers),
        },
        body: sdkType === "kuro" ? requestBody : protectedRequest?.body,
        cache: "no-store",
      });
      let body: unknown;
      if (sdkType !== "kuro") {
        body = await parseProtectedResponse(result, product, new URL(endpoint).pathname);
      } else {
        const rawBody = await result.text();
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody || "Empty response.";
        }
      }
      setResponse({ status: result.status, body });
    } catch (error) {
      setResponse({
        body: null,
        error: error instanceof Error ? error.message : "Request failed. Check the endpoint and network.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-fg">Live API tester</h2>
          <p className="mt-0.5 text-xs text-muted">
            Tests {product.name} using {sdkType === "kuro" ? "Kuro legacy form fields" : "the JSON validation API"}.
          </p>
        </div>
        <span className="rounded-md border border-warning/25 bg-warning/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning">
          Can activate a key
        </span>
      </div>
      <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.9fr)]">
        <div className="space-y-4">
          <label className="block text-xs font-medium text-muted" htmlFor="sdk-test-key">
            License key
            <Input
              id="sdk-test-key"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder="Paste a disposable test key"
              className="mt-1.5"
            />
          </label>
          <label className="block text-xs font-medium text-muted" htmlFor="sdk-test-hwid">
            Stable device identifier (HWID)
            <Input
              id="sdk-test-hwid"
              value={hwid}
              onChange={(event) => setHwid(event.target.value)}
              placeholder="A test device identifier"
              maxLength={200}
              className="mt-1.5"
            />
          </label>
          <label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-0.5 size-3.5 shrink-0 accent-[#c8f75a]"
            />
            <span>
              I understand a valid request may start the license term and bind this HWID to the key. I am using a
              disposable test key.
            </span>
          </label>
          <Button onClick={sendRequest} disabled={!key.trim() || !hwid.trim() || !confirmed || pending}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-3.5" />}
            {pending ? "Sending…" : "Send live request"}
          </Button>
        </div>

        <div className="min-h-40 overflow-hidden rounded-lg border border-line-soft bg-ink-2">
          <div className="flex items-center justify-between border-b border-line-soft px-3 py-2">
            <span className="text-[11px] font-medium text-muted">Response</span>
            {response?.status ? (
              <span className="mono text-[11px] text-fg">HTTP {response.status}</span>
            ) : null}
          </div>
          {response ? (
            <pre className="max-h-64 overflow-auto p-3 text-[11px] leading-relaxed text-fg/85">
              {response.error
                ? `Request error: ${response.error}`
                : JSON.stringify(response.body, null, 2)}
            </pre>
          ) : (
            <div className="flex min-h-32 items-center gap-2 p-3 text-[11px] leading-relaxed text-muted">
              <AlertTriangle className="size-3.5 shrink-0" />
              Response data will appear here after you send a request.
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
