export function pick(accept, callback) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.onchange = () => {
    if (input.files[0]) callback(input.files[0]);
  };
  input.click();
}

export async function image(url) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  return img;
}

export async function media(source, video = false) {
  const url = source instanceof File ? URL.createObjectURL(source) : source;
  const el = document.createElement("video");
  const close = () => {
    if (typeof url === "string") URL.revokeObjectURL(url);
    el.srcObject?.getTracks().forEach((t) => t.stop());
    el.pause();
    el.removeAttribute("src");
    el.srcObject = null;
  };
  try {
    if (!video && !(source instanceof MediaStream)) return { el: await image(url), close };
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

export function assetUrl(asset, path = asset.frames[0]) {
  return (asset.giftType ? "./live-gifts/" : "./library/") + path;
}

// Bound decoded memory on long sequences while looking a few frames ahead.
export function sequence(asset, report, root, first) {
  const cache = new Map();
  if (first) cache.set(0, first);
  let last,
    failed = false;
  return (seconds, fps) => {
    const n = asset.frames.length;
    const idx = Math.floor(seconds * fps) % n;
    // Reuse the nearest available frame if the decoder has fallen behind.
    for (const cached of cache.values())
      if (cached.complete && cached.naturalWidth) {
        last = cached;
        break;
      }
    const keep = new Set();
    for (let j = 0; j < Math.min(n, 10); j++) {
      const key = (idx + j) % n;
      keep.add(key);
      if (!cache.has(key)) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = root ? new URL(asset.frames[key], root).href : assetUrl(asset, asset.frames[key]);
        img.onerror = () => {
          if (!failed) report(Error("Could not load sequence " + asset.name));
          failed = true;
        };
        cache.set(key, img);
      }
    }
    for (const k of cache.keys()) if (!keep.has(k)) cache.delete(k);
    const current = cache.get(idx);
    if (current.complete && current.naturalWidth) last = current;
    return last;
  };
}

export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function recording(canvas, source, onstop) {
  const stream = canvas.captureStream(30);
  if (source instanceof HTMLVideoElement && source.captureStream && !source.srcObject) {
    for (const t of source.captureStream().getAudioTracks()) stream.addTrack(t);
  }
  const recorder = new MediaRecorder(stream, {
    mimeType: "video/webm",
    videoBitsPerSecond: 8000000,
  });
  const chunks = [];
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

export function publish(canvas, onViewers, disconnected) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  const socket = new WebSocket("ws://" + location.host + "/publish/" + id);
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
