const DEFAULT_BODY_READ_TIMEOUT_MS = 10_000;

export async function readBytesLimited(
  request: Request,
  maxBytes: number,
  timeoutMs = DEFAULT_BODY_READ_TIMEOUT_MS,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (request.signal.aborted) controller.abort();
  else request.signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  const aborted = new Promise<{ kind: "aborted" }>((resolve) => {
    if (controller.signal.aborted) resolve({ kind: "aborted" });
    else controller.signal.addEventListener("abort", () => resolve({ kind: "aborted" }), { once: true });
  });
  let total = 0;
  try {
    while (true) {
      const raced = await Promise.race([
        reader.read().then(
          (result) => ({ kind: "read" as const, result }),
          () => ({ kind: "error" as const }),
        ),
        aborted,
      ]);
      if (raced.kind !== "read") {
        await reader.cancel().catch(() => undefined);
        return { ok: false };
      }
      const { done, value } = raced.result;
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false };
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

export async function readTextLimited(
  request: Request,
  maxBytes: number,
  timeoutMs = DEFAULT_BODY_READ_TIMEOUT_MS,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const result = await readBytesLimited(request, maxBytes, timeoutMs);
  if (!result.ok) return result;
  return { ok: true, text: new TextDecoder().decode(result.bytes) };
}
