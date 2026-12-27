export interface Media<
  T extends HTMLImageElement | HTMLVideoElement = HTMLImageElement | HTMLVideoElement,
> {
  el: T;
  close(): void;
}

export interface MediaAsset {
  name: string;
  frames: readonly string[];
  giftType?: number;
}

export function pick(accept: string, callback: (file: File) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.onchange = () => {
    if (input.files?.[0]) callback(input.files[0]);
  };
  input.click();
}

export async function image(url: string) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  return img;
}

export function media(source: File | string, video?: false): Promise<Media<HTMLImageElement>>;
export function media(
  source: File | string | MediaStream,
  video: true,
): Promise<Media<HTMLVideoElement>>;
export function media(source: File | string | MediaStream, video?: boolean): Promise<Media>;
export async function media(source: File | string | MediaStream, video = false): Promise<Media> {
  const url = source instanceof File ? URL.createObjectURL(source) : source;
  const el = document.createElement("video");
  const close = () => {
    if (source instanceof File && typeof url === "string") URL.revokeObjectURL(url);
    if (el.srcObject instanceof MediaStream) el.srcObject.getTracks().forEach((t) => t.stop());
    el.pause();
    el.removeAttribute("src");
    el.srcObject = null;
  };
  try {
    if (!video && typeof url === "string") return { el: await image(url), close };
    el.crossOrigin = "anonymous";
    el.playsInline = true;
    el.muted = true;
    el.loop = true;
    if (typeof url === "string") el.src = url;
    else el.srcObject = url;
    await el.play();
    return { el, close };
  } catch (e) {
    close();
    throw e;
  }
}

export function assetUrl(
  asset: Pick<MediaAsset, "frames" | "giftType">,
  path = asset.frames[0],
): string {
  if (path == null) throw Error("Missing media path");
  return (asset.giftType ? "./live-gifts/" : "./library/") + path;
}

// Bound decoded memory on long sequences while looking a few frames ahead.
export function sequence(
  asset: MediaAsset,
  report: (error: Error) => void,
  root?: string | URL,
  first?: HTMLImageElement,
) {
  const cache = new Map<number, HTMLImageElement>();
  if (first) cache.set(0, first);
  let last: HTMLImageElement | undefined,
    failed = false;
  return (seconds: number, fps: number) => {
    const n = asset.frames.length;
    const idx = Math.floor(seconds * fps) % n;
    // Reuse the nearest available frame if the decoder has fallen behind.
    for (const cached of cache.values())
      if (cached.complete && cached.naturalWidth) {
        last = cached;
        break;
      }
    const keep = new Set<number>();
    for (let j = 0; j < Math.min(n, 10); j++) {
      const key = (idx + j) % n;
      keep.add(key);
      if (!cache.has(key)) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const path = asset.frames[key];
        if (!path) throw Error("Missing sequence frame");
        img.src = root ? new URL(path, root).href : assetUrl(asset, path);
        img.onerror = () => {
          if (!failed) report(Error("Could not load sequence " + asset.name));
          failed = true;
        };
        cache.set(key, img);
      }
    }
    for (const k of cache.keys()) if (!keep.has(k)) cache.delete(k);
    const current = cache.get(idx);
    if (current?.complete && current.naturalWidth) last = current;
    return last;
  };
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function recording(
  canvas: HTMLCanvasElement,
  source: HTMLVideoElement | null | undefined,
  onstop: () => void,
) {
  const stream = canvas.captureStream(30);
  if (
    source &&
    !source.srcObject &&
    "captureStream" in source &&
    typeof source.captureStream === "function"
  ) {
    const captured: unknown = source.captureStream();
    if (captured instanceof MediaStream)
      for (const track of captured.getAudioTracks()) stream.addTrack(track);
  }
  const recorder = new MediaRecorder(stream, {
    mimeType: "video/webm",
    videoBitsPerSecond: 8000000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (chunks.length)
      download(new Blob(chunks, { type: recorder.mimeType }), "effect-bridge.webm");
    onstop();
  };
  recorder.start(1000);
  return recorder;
}

export function publish(
  canvas: HTMLCanvasElement,
  onViewers: (viewers: number) => void,
  disconnected: () => void,
) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  const socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/publish/" + id,
  );
  let busy = false,
    viewers = 0;
  socket.onmessage = (e) => {
    viewers = Number(e.data);
    onViewers(viewers);
  };
  socket.onclose = disconnected;
  return {
    url: location.origin + "/obs.html#" + id,
    stop() {
      socket.close();
    },
    send() {
      if (!viewers || busy || socket.readyState !== 1 || socket.bufferedAmount) return;
      busy = true;
      canvas.toBlob(
        (blob) => {
          if (blob && socket.readyState === 1) socket.send(blob);
          busy = false;
        },
        "image/webp",
        0.88,
      );
    },
  };
}
