import { unzipSync } from "fflate";
import { parseGift, type LiveGift } from "../catalog.ts";
import entries from "../tiktok-gifts.json" with { type: "json" };
import { extractCap } from "./cap-assets.ts";

// Exact lengths of the pinned files, in display order. Allocate a fixed
// buffer even when the CDN omits Content-Length or sends a chunked response.
const sizes = [
  { id: 7934, icon: 13474, archive: 3454037 },
  { id: 6104, icon: 4338, archive: 935783 },
  { id: 7168, icon: 5160, archive: 509463 },
  { id: 5655, icon: 4904, archive: 0 },
];

function source(size: (typeof sizes)[number]) {
  const entry = entries.find((row) => row.id === size.id);
  if (!entry) throw Error("Missing gift pin " + size.id);
  return { entry, size, gift: parseGift(entry) };
}

async function verified(url: string, sha256: string, length: number, signal: AbortSignal) {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
  });
  if (!response.ok || !response.body)
    throw Error("Gift download failed (HTTP " + response.status + ").");
  const bytes = new Uint8Array(length);
  const reader = response.body.getReader();
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > length) {
      await reader.cancel();
      throw Error("Gift download exceeds the pinned size.");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== length) throw Error("Incomplete gift download.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const actual = Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
  if (actual !== sha256) throw Error("Unexpected SHA-256 for gift download.");
  signal.throwIfAborted();
  return bytes;
}

function visuals(gift: LiveGift, bytes: Uint8Array): Record<string, Uint8Array> {
  if (gift.id === "6104") return extractCap(bytes);
  const files = new Map<string, string>();
  if (gift.id === "7934") {
    const prefix = "AmazingFeature/Aniseq_1675423930/Aniseq_1675423930_";
    for (const path of gift.frames) files.set(prefix + path.slice("7934/".length), path);
  } else if (gift.id === "7168") {
    // The pinned AlphaPlayer archive contains one silent packed-alpha clip.
    files.set("output.mp4", "7168.mp4");
  } else throw Error("Unsupported gift archive");
  const packet = unzipSync(bytes, { filter: ({ name }) => files.has(name) });
  const result: Record<string, Uint8Array> = {};
  for (const [name, path] of files) {
    if (!packet[name]?.length) throw Error("Missing gift file " + path);
    result[path] = packet[name];
  }
  return result;
}

const mime: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
  mp4: "video/mp4",
  bin: "application/octet-stream",
};

export function createHostedGifts() {
  const controller = new AbortController();
  const { signal } = controller;
  const sources = new Map(sizes.map((size) => [String(size.id), source(size)]));
  const gifts = Array.from(sources.values(), ({ gift }) => gift);
  const urls = new Set<string>();
  function makeUrl(path: string, data: Uint8Array) {
    signal.throwIfAborted();
    const type = mime[path.slice(path.lastIndexOf(".") + 1)];
    if (!type) throw Error("Unsupported gift file " + path);
    const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
    urls.add(url);
    return url;
  }

  // Each preload is shared with the UI. A failed request evicts only its own
  // promise, so another selection retries it without disturbing other gifts.
  function cache<T>(load: (item: ReturnType<typeof source>) => Promise<T>) {
    const pending = new Map<string, Promise<T>>();
    return (id: string): Promise<T> => {
      if (signal.aborted) return Promise.reject(signal.reason);
      const previous = pending.get(id);
      if (previous) return previous;
      const item = sources.get(id);
      if (!item) return Promise.reject(Error("Unknown hosted gift " + id));
      const result = load(item);
      pending.set(id, result);
      result.catch(() => pending.delete(id));
      return result;
    };
  }

  const icon = cache(async ({ entry, size, gift }) => {
    const bytes = await verified(entry.icon, entry.icon_sha256, size.icon, signal);
    return makeUrl(gift.preview, bytes);
  });
  const prepare = cache<Record<string, string>>(async ({ entry, size, gift }) => {
    if (gift.kind === "image") return { [gift.preview]: await icon(gift.id) };
    if (!entry.archive || !entry.sha256) throw Error("Missing archive pin for " + entry.name);
    const archive = await verified(entry.archive, entry.sha256, size.archive, signal);
    const files = visuals(gift, archive);
    const assets: Record<string, string> = {};
    for (const [path, data] of Object.entries(files)) assets[path] = makeUrl(path, data);
    return assets;
  });

  for (const gift of gifts) {
    void icon(gift.id);
    if (gift.kind !== "image") void prepare(gift.id);
  }
  function close() {
    controller.abort();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }

  return { gifts, icon, prepare, close };
}
