"use client";

import { AlertTriangle, Check, Copy, Download, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Language = "cpp" | "curl";

function cppSdk(endpoint: string) {
  return `#pragma once
#include <curl/curl.h>
#include <cstddef>
#include <string>
#include "nlohmann/json.hpp"

namespace ultima {

inline constexpr char kValidateEndpoint[] = ${JSON.stringify(endpoint)};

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
        {"hwid", stableHwid}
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

function curlExample(endpoint: string) {
  return `curl --fail-with-body --request POST '${endpoint}' \\
  --header 'content-type: application/json' \\
  --data '{"key":"ULTA-...","hwid":"stable-install-id"}'`;
}

export function SdkGenerator({ endpoint }: { endpoint: string }) {
  const [language, setLanguage] = useState<Language>("cpp");
  const code = language === "cpp" ? cppSdk(endpoint) : curlExample(endpoint);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Code copied.");
    } catch {
      toast.error("Clipboard access failed. Select and copy the code manually.");
    }
  }

  function downloadCode() {
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = language === "cpp" ? "ultima-license-sdk.hpp" : "ultima-validate.sh";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-line-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-fg">SDK generator</h2>
          <p className="mt-0.5 text-xs text-muted">Generated for this workspace’s live endpoint. No client secret is embedded.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-lg border border-line bg-ink-2 p-0.5" aria-label="Code language">
            <button
              type="button"
              onClick={() => setLanguage("cpp")}
              aria-pressed={language === "cpp"}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${language === "cpp" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
            >
              C++
            </button>
            <button
              type="button"
              onClick={() => setLanguage("curl")}
              aria-pressed={language === "curl"}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${language === "curl" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
            >
              cURL
            </button>
          </div>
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
        <code>{code}</code>
      </pre>
      <div className="flex items-start gap-2 border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-muted">
        <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
        <p>
          Use a stable, app-generated installation identifier for <code className="mono text-fg">hwid</code>. Do not
          treat a client-side “valid” result as impossible to patch; enforce valuable actions on a trusted server.
        </p>
      </div>
    </Card>
  );
}

export function ApiTester({ endpoint }: { endpoint: string }) {
  const [key, setKey] = useState("");
  const [hwid, setHwid] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [response, setResponse] = useState<{ status?: number; body: unknown; error?: string } | null>(null);

  async function sendRequest() {
    setPending(true);
    setResponse(null);
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key, hwid }),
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
          <p className="mt-0.5 text-xs text-muted">Sends a real request to the endpoint above.</p>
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
