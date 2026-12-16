import { isAllowedAvatarUrl, normalizeTelegramHandle, type ContributorProfile } from "@/lib/contributors";
import { cleanText } from "@/lib/sanitize";
import { UserError } from "@/lib/user-error";

const MAX_HTML_BYTES = 300_000;

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, decimal: string) => {
      const code = Number.parseInt(decimal, 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseMetaTags(html: string): Record<string, string> {
  const tags: Record<string, string> = {};
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];

  for (const tag of metaTags) {
    const attributes: Record<string, string> = {};
    const attributePattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match: RegExpExecArray | null;
    while ((match = attributePattern.exec(tag))) {
      attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? "";
    }
    const key = (attributes.property ?? attributes.name ?? "").toLowerCase();
    if (key && attributes.content !== undefined && !(key in tags)) {
      tags[key] = attributes.content;
    }
  }

  return tags;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return (await response.text()).slice(0, maxBytes);

  const decoder = new TextDecoder();
  let received = 0;
  let text = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      const remaining = Math.max(0, maxBytes - (received - value.byteLength));
      if (remaining > 0) text += decoder.decode(value.subarray(0, remaining), { stream: true });
      await reader.cancel();
      break;
    }
    text += decoder.decode(value, { stream: true });
  }

  return text + decoder.decode();
}

export async function fetchTelegramProfile(input: unknown): Promise<ContributorProfile> {
  const handle = normalizeTelegramHandle(input);
  if (!handle) {
    throw new UserError("Enter a valid Telegram username or t.me link.");
  }

  let response: Response;
  try {
    response = await fetch(`https://t.me/${encodeURIComponent(handle)}`, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": "Mozilla/5.0 (compatible; UltimaPanel/1.0)",
      },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new UserError("Telegram did not respond. You can still fill in the details manually.");
  }

  if (!response.ok) {
    throw new UserError("Telegram did not return a public profile. You can still fill in the details manually.");
  }

  const html = await readBoundedText(response, MAX_HTML_BYTES);
  const meta = parseMetaTags(html);
  const title = cleanText(decodeHtmlEntities(meta["og:title"] ?? ""), 120);
  const description = cleanText(decodeHtmlEntities(meta["og:description"] ?? ""), 500);
  const image = decodeHtmlEntities(meta["og:image"] ?? "").trim();
  const avatarUrl = isAllowedAvatarUrl(image) ? image : null;

  if (
    !title ||
    title.toLowerCase() === `contact @${handle.toLowerCase()}` ||
    /^you can view and join @/i.test(description) ||
    (title.toLowerCase() === handle.toLowerCase() && !avatarUrl)
  ) {
    throw new UserError(`No public Telegram profile found for @${handle}. You can still fill in the details manually.`);
  }

  return {
    handle,
    name: title,
    bio: description,
    avatarUrl,
  };
}
