export function configuredOrigin(value: string | undefined) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function requestOrigin(requestHeaders: Headers) {
  const host = (
    requestHeaders.get("x-forwarded-host")?.split(",")[0] ??
    requestHeaders.get("host") ??
    ""
  ).trim();
  if (!host || /[\s/@?#]/.test(host)) return null;

  try {
    const parsedHost = new URL(`http://${host}`);
    const isLocal =
      parsedHost.hostname === "localhost" ||
      parsedHost.hostname === "127.0.0.1" ||
      parsedHost.hostname === "[::1]";
    const forwardedProtocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol =
      forwardedProtocol === "http:" || forwardedProtocol === "https:"
        ? forwardedProtocol
        : forwardedProtocol === "http" || forwardedProtocol === "https"
          ? `${forwardedProtocol}:`
          : isLocal
            ? "http:"
            : "https:";
    return `${protocol}//${parsedHost.host}`;
  } catch {
    return null;
  }
}

export function panelOrigin(requestHeaders: Headers) {
  return requestOrigin(requestHeaders) ?? configuredOrigin(process.env.NEXT_PUBLIC_APP_URL);
}
