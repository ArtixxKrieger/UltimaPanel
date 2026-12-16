"use client";

import { AlertTriangle, Check, Copy, Download, Loader2, Send } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import Prism from "prismjs";
import type { TokenStream } from "prismjs";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-c";
import "prismjs/components/prism-cpp";
import "prismjs/components/prism-java";
import "prismjs/components/prism-lua";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import {
  curlExample,
  jsonCppSdk,
  jsonJavaSdk,
  kuroCppSdk,
  kuroJavaSdk,
  luaGameGuardianSdk,
  type CodeFormat,
  type SdkProductOption as ProductOption,
  type SdkType,
} from "@/lib/sdk-templates";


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
  const effectiveSdkType: SdkType =
    sdkType === "kuro" && (!product || !product.allowLegacyConnect || !product.legacySecret)
      ? "json"
      : sdkType;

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
          <code className="mono mx-1 text-fg">APPLICATION_API_SECRET</code> (or the legacy <code className="mono text-fg">KEY_ENCRYPTION_SECRET</code>)
          and reload the panel before generating code.
        </p>
      </Card>
    );
  }

  const productBase = `${projectBase}/applications/${encodeURIComponent(product.slug)}`;
  const endpoint = effectiveSdkType === "kuro" ? `${productBase}/connect` : `${productBase}/validate`;
  const heartbeatEndpoint = `${productBase}/heartbeat`;
  const curlAllowed = effectiveSdkType === "kuro" || !product.requireEncryption;
  const luaAllowed = effectiveSdkType === "kuro" || !product.requireEncryption;
  const javaConfigSnippet = `UltimaLicenseClient client = new UltimaLicenseClient(
    UltimaLicenseClient.Config.builder()
        .validateEndpoint(${JSON.stringify(endpoint)})
        .heartbeatEndpoint(${JSON.stringify(heartbeatEndpoint)})
        .productSlug(${JSON.stringify(product.slug)})
        .appVersion(${JSON.stringify(product.currentVersion)})
        .hmacKeyHex(${JSON.stringify(product.hmacKey)})
        .encryptionKeyHex(${JSON.stringify(product.encryptionKey)})
        .responsePublicKeySpki(${JSON.stringify(product.responsePublicKey)})
        .requireEncryption(${product.requireEncryption})
        .heartbeatIntervalSeconds(${product.heartbeatIntervalSeconds})
        .build()
);`;
  const cppConfigSnippet = `ultima::LicenseClientConfig config;
config.validate_endpoint = ${JSON.stringify(endpoint)};
config.heartbeat_endpoint = ${JSON.stringify(heartbeatEndpoint)};
config.product_slug = ${JSON.stringify(product.slug)};
config.app_version = ${JSON.stringify(product.currentVersion)};
config.hmac_key_hex = ${JSON.stringify(product.hmacKey)};
config.encryption_key_hex = ${JSON.stringify(product.encryptionKey)};
config.response_public_key_spki = ${JSON.stringify(product.responsePublicKey)};
config.require_encryption = ${product.requireEncryption ? "true" : "false"};
config.heartbeat_interval_seconds = ${product.heartbeatIntervalSeconds};
ultima::LicenseClient client(config);`;
  const code = (format: CodeFormat) => {
    if (format === "cpp") {
      return effectiveSdkType === "kuro"
        ? kuroCppSdk(endpoint, product)
        : jsonCppSdk(endpoint, heartbeatEndpoint, product);
    }
    if (format === "lua") {
      return luaGameGuardianSdk(endpoint, heartbeatEndpoint, product, effectiveSdkType);
    }
    if (format === "java") {
      return effectiveSdkType === "kuro"
        ? kuroJavaSdk(endpoint, product)
        : jsonJavaSdk(endpoint, heartbeatEndpoint, product);
    }
    return curlAllowed
      ? curlExample(endpoint, product, effectiveSdkType)
      : "cURL is unavailable because this application requires AES-256-GCM encryption. Use the generated C++ SDK.";
  };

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
            value={effectiveSdkType}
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
        <div className="flex flex-col gap-3 border-b border-line-soft px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-tight text-fg">Generated endpoint</p>
            <p className="mono mt-1 break-all text-[11px] text-muted">
              POST {endpoint}
            </p>
            {effectiveSdkType === "json" && product.responsePublicKey ? (
              <p className="mono mt-1 break-all text-[10px] text-muted/80">
                Response public key (ECDSA P-256): {product.responsePublicKey}
              </p>
            ) : null}
          </div>
          <span className="shrink-0 rounded-md border border-line-soft bg-panel-2 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
            {effectiveSdkType === "kuro" ? "Legacy compatibility" : "Recommended"}
          </span>
        </div>
        <CodePanel
          sdkType={effectiveSdkType}
          code={code}
          curlAllowed={curlAllowed}
          luaAllowed={luaAllowed}
        />
      </Card>

      {effectiveSdkType === "json" ? (
        <Card>
          <div className="border-b border-line-soft px-4 py-4 sm:px-5">
            <p className="text-sm font-semibold tracking-tight text-fg">Generic SDK config</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Use the packaged <code className="mono text-fg">sdk/java</code> (Maven/Gradle) or{" "}
              <code className="mono text-fg">sdk/cpp</code> (CMake) library and paste these values. The standalone
              clients in the code panel remain available as a zero-build-system fallback.
            </p>
          </div>
          <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-2">
            <ConfigSnippet title="Java / Android · com.ultimapanel:ultima-license-sdk" snippet={javaConfigSnippet} />
            <ConfigSnippet title="C++ · target ultima::license" snippet={cppConfigSnippet} />
          </div>
        </Card>
      ) : null}

      <ApiTester key={product.id} endpoint={endpoint} sdkType={effectiveSdkType} product={product} />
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
  luaAllowed,
}: {
  sdkType: SdkType;
  code: (format: CodeFormat) => string;
  curlAllowed: boolean;
  luaAllowed: boolean;
}) {
  const [format, setFormat] = useState<CodeFormat>("cpp");
  const displayedFormat: CodeFormat =
    format === "curl" && !curlAllowed
      ? "cpp"
      : format === "lua" && !luaAllowed
        ? "cpp"
        : format;
  const source = code(displayedFormat);
  const grammar =
    displayedFormat === "cpp"
      ? Prism.languages.cpp
      : displayedFormat === "lua"
        ? Prism.languages.lua
        : displayedFormat === "java"
          ? Prism.languages.java
          : Prism.languages.bash;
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
      displayedFormat === "lua"
        ? sdkType === "kuro"
          ? "ultima-kuro-legacy-sdk.lua"
          : "ultima-license-sdk.lua"
        : displayedFormat === "java"
          ? sdkType === "kuro"
            ? "UltimaKuroClient.java"
            : "UltimaLicenseClient.java"
          : displayedFormat === "cpp"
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
      <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="grid w-full grid-cols-2 gap-0.5 rounded-lg border border-line bg-ink-2 p-0.5 sm:inline-flex sm:w-auto sm:gap-0" aria-label="Code format">
          <button
            type="button"
            onClick={() => setFormat("cpp")}
            aria-pressed={displayedFormat === "cpp"}
            className={`min-w-0 rounded-md px-2 py-2 text-[11px] font-medium transition-colors sm:px-3 sm:py-1.5 sm:text-xs ${displayedFormat === "cpp" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
          >
            <span className="sm:hidden">C++</span>
            <span className="hidden sm:inline">C++ (ImGui / Android)</span>
          </button>
          <button
            type="button"
            onClick={() => setFormat("java")}
            aria-pressed={displayedFormat === "java"}
            className={`min-w-0 rounded-md px-2 py-2 text-[11px] font-medium transition-colors sm:px-3 sm:py-1.5 sm:text-xs ${displayedFormat === "java" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
          >
            Java
          </button>
          <button
            type="button"
            onClick={() => setFormat("lua")}
            aria-pressed={displayedFormat === "lua"}
            disabled={!luaAllowed}
            title={!luaAllowed ? "GameGuardian Lua cannot use AES-256-GCM. Disable AES encryption or choose the Kuro-compatible legacy SDK type." : undefined}
            className={`min-w-0 rounded-md px-2 py-2 text-[11px] font-medium transition-colors sm:px-3 sm:py-1.5 sm:text-xs ${displayedFormat === "lua" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            <span className="sm:hidden">Lua</span>
            <span className="hidden sm:inline">Lua (GameGuardian)</span>
          </button>
          <button
            type="button"
            onClick={() => setFormat("curl")}
            aria-pressed={displayedFormat === "curl"}
            disabled={!curlAllowed}
            title={!curlAllowed ? "cURL is unavailable for AES-256-GCM encrypted applications. Use the C++ or Java SDK." : undefined}
            className={`min-w-0 rounded-md px-2 py-2 text-[11px] font-medium transition-colors sm:px-3 sm:py-1.5 sm:text-xs ${displayedFormat === "curl" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"} disabled:cursor-not-allowed disabled:opacity-40`}
          >
            cURL
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="secondary" size="sm" onClick={copyCode} className="w-full sm:w-auto">
            <Copy className="size-3.5" />
            Copy
          </Button>
          <Button variant="secondary" size="sm" onClick={downloadCode} className="w-full sm:w-auto">
            <Download className="size-3.5" />
            Download
          </Button>
        </div>
      </div>
      {!luaAllowed ? (
        <div className="mx-4 mb-3 flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning sm:mx-5">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <p>
            Lua (GameGuardian) is disabled because this application requires AES-256-GCM encryption. Turn off AES
            encryption in Applications, use the C++ or Java SDK, or switch SDK type to Kuro-compatible legacy if legacy connect is enabled.
          </p>
        </div>
      ) : null}
      <pre className="code-highlight max-h-[34rem] max-w-full overflow-auto whitespace-pre-wrap break-all rounded-b-xl bg-ink-2 p-3 text-[10px] leading-relaxed text-fg/85 sm:whitespace-pre sm:break-normal sm:p-4 sm:text-[11px]">
        <code>{typeof highlighted === "string" ? highlighted : renderPrismStream(highlighted, "sdk")}</code>
      </pre>
      <div className="flex items-start gap-2 border-t border-line-soft px-4 py-3 text-[11px] leading-relaxed text-muted sm:px-5">
        {sdkType === "kuro" ? (
          <>
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <p>
              Legacy MD5 compatibility only. The legacy route skips HMAC/AES protection, and the Lua sample checks
              only the status and a non-empty token.
            </p>
          </>
        ) : displayedFormat === "lua" ? (
          <>
            <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <p>
              The Lua script prompts each user for a key once, stores it in GameGuardian&apos;s files directory,
              and creates a stable device ID automatically.
              {sdkType === "json" && luaAllowed ? " HMAC request signing is included, but GameGuardian Lua cannot verify ECDSA response signatures; use C++ or Java for signed-response verification." : ""}
            </p>
          </>
        ) : displayedFormat === "java" ? (
          <>
            <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <p>
              Java 8+ / Android client with no third-party dependencies. It enforces HTTPS, disables redirects,
              caps response size, signs every request with HMAC-SHA256{sdkType === "json" ? ", verifies ECDSA P-256 signed responses, and supports AES-256-GCM when required" : ""},
              and retries once on server clock skew. Call it off the UI thread with a stable installation identifier.
            </p>
          </>
        ) : displayedFormat === "curl" ? (
          <>
            <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <p>
              Run with bash, curl, and openssl. The script computes a fresh timestamp, nonce, body hash, and
              HMAC-SHA256 signature before sending the request.
            </p>
          </>
        ) : (
          <>
            <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
            <p>
              Use a stable, app-generated installation identifier for <code className="mono text-fg">hwid</code>.
              Call this blocking network helper off the ImGui render thread. It verifies signed server responses
              with the embedded public key, but a client-side “valid” result can still be patched.
            </p>
          </>
        )}
      </div>
      {displayedFormat === "lua" ? (
        <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted sm:px-5">
          Paste the generated block at the top of your GameGuardian <code className="mono text-fg">.lua</code>{" "}
          script. It validates once at start-up and exposes{" "}
          <code className="mono text-fg">validateUltimaLicense(key, hwid)</code> and{" "}
          <code className="mono text-fg">heartbeatUltimaLicense(key, hwid)</code> for manual or periodic checks.
          AES-256-GCM is not available in GameGuardian Lua; use the C++ or Java SDK for encrypted applications.
        </p>
      ) : displayedFormat === "java" ? (
        <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted sm:px-5">
          Save as <code className="mono text-fg">UltimaLicenseClient.java</code> (or{" "}
          <code className="mono text-fg">UltimaKuroClient.java</code> for legacy mode) and call{" "}
          <code className="mono text-fg">validateLicense(key, hwid)</code> /{" "}
          <code className="mono text-fg">heartbeatLicense(key, hwid)</code> off the UI thread.
        </p>
      ) : displayedFormat === "cpp" ? (
        <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted sm:px-5">
          The C++ helper is UI-agnostic: call it from an ImGui/Android worker thread and render its result on the UI
          thread.
          {" It requires libcurl, OpenSSL, and nlohmann/json."}
          {" "}Call <code className="mono text-fg">curl_global_init</code> once during application startup.
        </p>
      ) : displayedFormat === "curl" ? (
        <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted sm:px-5">
          Save as <code className="mono text-fg">ultima-validate.sh</code> and run it locally to test a key.
          For encrypted applications use the C++ or Java SDK, which also verify signed responses.
        </p>
      ) : null}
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
  return { body, headers, nonce };
}

function derEcdsaToRawP1363(signature: Uint8Array) {
  if (signature.length < 8 || signature[0] !== 0x30) throw new Error("Invalid response signature encoding.");
  let offset = 2;
  if (signature[1] & 0x80) offset += signature[1] & 0x7f;
  const readInteger = () => {
    if (signature[offset] !== 0x02) throw new Error("Invalid response signature encoding.");
    const length = signature[offset + 1];
    offset += 2;
    let integer = signature.subarray(offset, offset + length);
    offset += length;
    while (integer.length > 1 && integer[0] === 0) integer = integer.subarray(1);
    if (integer.length > 32) throw new Error("Invalid response signature encoding.");
    const padded = new Uint8Array(32);
    padded.set(integer, 32 - integer.length);
    return padded;
  };
  const r = readInteger();
  const s = readInteger();
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

async function verifyProtectedResponse(
  response: Response,
  rawBody: string,
  product: ProductOption,
  pathname: string,
  requestNonce: string,
) {
  const signature = response.headers.get("x-ultima-response-signature");
  const timestamp = response.headers.get("x-ultima-response-timestamp");
  const responseNonce = response.headers.get("x-ultima-response-nonce");
  if (!signature || !timestamp || !responseNonce || responseNonce !== requestNonce) {
    throw new Error("The server response is missing a valid signature.");
  }
  const publicKey = await crypto.subtle.importKey(
    "spki",
    base64UrlToBytes(product.responsePublicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const bodyHash = bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawBody)));
  const canonical = `ultima-response-v1\nPOST\n${pathname}\n${timestamp}\n${responseNonce}\n${bodyHash}`;
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    derEcdsaToRawP1363(base64UrlToBytes(signature)),
    new TextEncoder().encode(canonical),
  );
  if (!verified) throw new Error("The server response signature is invalid.");
}

async function parseProtectedResponse(
  response: Response,
  product: ProductOption,
  pathname: string,
  requestNonce: string,
) {
  const rawBody = await response.text();
  const signed = Boolean(
    response.headers.get("x-ultima-response-signature") &&
    response.headers.get("x-ultima-response-timestamp") &&
    response.headers.get("x-ultima-response-nonce"),
  );
  if (!signed) {
    if (!response.ok) {
      try {
        return JSON.parse(rawBody) as unknown;
      } catch {
        // Fall through to the signature error below.
      }
    }
    throw new Error("The server response is missing a valid signature.");
  }
  await verifyProtectedResponse(response, rawBody, product, pathname, requestNonce);
  const parsed = JSON.parse(rawBody) as unknown;
  if (!product.requireEncryption) return parsed;
  const envelope =
    parsed && typeof parsed === "object"
      ? (parsed as { v?: number; iv?: string; ciphertext?: string; tag?: string })
      : null;
  if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.ciphertext || !envelope.tag) {
    if (!response.ok) return parsed;
    throw new Error("Encrypted response envelope is missing.");
  }
  const iv = base64UrlToBytes(envelope.iv);
  const ciphertext = base64UrlToBytes(envelope.ciphertext);
  const tag = base64UrlToBytes(envelope.tag);
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Encrypted response envelope is invalid.");
  const key = await crypto.subtle.importKey("raw", hexToBytes(product.encryptionKey), "AES-GCM", false, ["decrypt"]);
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(`POST\n${pathname}\nresponse`),
      tagLength: 128,
    },
    key,
    combined,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
}

function ConfigSnippet({ title, snippet }: { title: string; snippet: string }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-line-soft bg-ink-2">
      <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
        <span className="text-[11px] font-medium text-fg">{title}</span>
        <CopyButton value={snippet} label="Copy" className="shrink-0" />
      </div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all p-3 text-[10px] leading-relaxed text-fg/85 sm:text-[11px]">
        {snippet}
      </pre>
    </div>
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
        body = await parseProtectedResponse(result, product, new URL(endpoint).pathname, protectedRequest?.nonce ?? "");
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
      <div className="flex items-start justify-between gap-3 border-b border-line-soft px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-fg">Live API tester</h2>
          <p className="mt-0.5 text-xs text-muted">
            Tests {product.name} using {sdkType === "kuro" ? "Kuro legacy form fields" : "the JSON validation API"}.
          </p>
        </div>
        <span className="shrink-0 rounded-md border border-warning/25 bg-warning/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning">
          Can activate a key
        </span>
      </div>
      <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.9fr)]">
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
              className="mt-0.5 size-3.5 shrink-0 accent-[var(--color-accent)]"
            />
            <span>
              I understand a valid request may start the license term and bind this HWID to the key. I am using a
              disposable test key.
            </span>
          </label>
          <Button onClick={sendRequest} disabled={!key.trim() || !hwid.trim() || !confirmed || pending} className="w-full sm:w-auto">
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
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all p-3 text-[11px] leading-relaxed text-fg/85">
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
