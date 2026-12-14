"use client";

import { AlertTriangle, Check, Copy, Download, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";

type SdkType = "json" | "kuro";
type CodeFormat = "cpp" | "curl";
type ProductOption = { id: string; name: string; slug: string; legacySecret: string };

function jsonCppSdk(endpoint: string, productSlug: string) {
  return `#pragma once
#include <curl/curl.h>
#include <cstddef>
#include <string>
#include "nlohmann/json.hpp"

namespace ultima {

inline constexpr char kValidateEndpoint[] = ${JSON.stringify(endpoint)};
inline constexpr char kProductSlug[] = ${JSON.stringify(productSlug)};

struct ValidationResult {
    bool valid;
    std::string code;
    std::string message;
};

inline std::size_t appendResponse(char* data, std::size_t size, std::size_t count, void* output) {
    const auto bytes = size * count;
    static_cast<std::string*>(output)->append(data, bytes);
    return bytes;
}

// Call curl_global_init(CURL_GLOBAL_DEFAULT) once before using this SDK.
inline ValidationResult validateLicense(const std::string& key, const std::string& stableHwid) {
    CURL* curl = curl_easy_init();
    if (!curl) return {false, "client_error", "Could not initialize libcurl."};

    const std::string requestBody = nlohmann::json{
        {"key", key},
        {"hwid", stableHwid},
        {"product", kProductSlug}
    }.dump();
    std::string responseBody;
    curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/json");
    if (!headers) {
        curl_easy_cleanup(curl);
        return {false, "client_error", "Could not allocate request headers."};
    }

    curl_easy_setopt(curl, CURLOPT_URL, kValidateEndpoint);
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

    try {
        const auto json = nlohmann::json::parse(responseBody);
        const auto code = json.value("code", std::string("unknown"));
        const auto message = json.value("message", std::string("No response message."));
        if (httpStatus < 200 || httpStatus >= 300) return {false, code, message};
        return {json.value("valid", false), code, message};
    } catch (const nlohmann::json::exception&) {
        return {false, "bad_response", "The server returned an invalid response."};
    }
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
    --data '{"key":"YOUR-GENERATED-LICENSE-KEY","hwid":"stable-install-id","product":"${product.slug}"}'`;
}

export function SdkConsole({
  projectBase,
  products,
}: {
  projectBase: string;
  products: ProductOption[];
}) {
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [sdkType, setSdkType] = useState<SdkType>("json");
  const product = products.find((item) => item.id === productId);

  if (!product) {
    return (
      <Card className="p-5">
        <p className="text-sm font-medium text-fg">Create and enable a product first</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          The SDK generator needs an active product so it can bind generated requests to the right product.
        </p>
      </Card>
    );
  }

  const productBase = `${projectBase}/products/${encodeURIComponent(product.slug)}`;
  const endpoint = sdkType === "kuro" ? `${productBase}/connect` : `${productBase}/validate`;
  const code = (format: CodeFormat) =>
    format === "cpp"
      ? sdkType === "kuro"
        ? kuroCppSdk(endpoint, product)
        : jsonCppSdk(endpoint, product.slug)
      : curlExample(endpoint, product, sdkType);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted" htmlFor="sdk-product">
          Product
          <Select
            id="sdk-product"
            value={productId}
            onChange={(event) => setProductId(event.target.value)}
            className="mt-1.5"
          >
            {products.map((item) => (
              <option key={item.id} value={item.id}>
                {item.slug} ({item.name})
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
            <option value="kuro" disabled={!product.legacySecret}>
              Kuro-compatible legacy · MD5{product.legacySecret ? "" : " (server secret not configured)"}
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
        <CodePanel sdkType={sdkType} code={code} />
      </Card>

      <ApiTester endpoint={endpoint} sdkType={sdkType} product={product} />
    </div>
  );
}

function CodePanel({
  sdkType,
  code,
}: {
  sdkType: SdkType;
  code: (format: CodeFormat) => string;
}) {
  const [format, setFormat] = useState<CodeFormat>("cpp");
  const source = code(format);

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
      format === "cpp"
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
            aria-pressed={format === "cpp"}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${format === "cpp" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
          >
            C++ (ImGui / Android)
          </button>
          <button
            type="button"
            onClick={() => setFormat("curl")}
            aria-pressed={format === "curl"}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${format === "curl" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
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
      <pre className="max-h-[34rem] overflow-auto rounded-b-xl bg-ink-2 p-4 text-[11px] leading-relaxed text-fg/85">
        <code>{source}</code>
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
        {sdkType === "kuro" ? " It requires libcurl, OpenSSL, and nlohmann/json." : " It requires libcurl and nlohmann/json."}
        {" "}Call <code className="mono text-fg">curl_global_init</code> once during application startup.
      </p>
    </>
  );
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
          : JSON.stringify({ key, hwid, product: product.slug });
      const result = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type":
            sdkType === "kuro" ? "application/x-www-form-urlencoded" : "application/json",
        },
        body: requestBody,
        cache: "no-store",
      });
      const rawBody = await result.text();
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody || "Empty response.";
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
              I understand a valid request may start the license term and bind the key to this HWID. I am using a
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
