import { modelFiles } from "../model-files.ts";

// Vite removes the hosted path from the local editor. No model is requested
// on page load or when the user only wants color correction.
export const hosted = import.meta.env.MODE === "pages";

export async function loadHostedModel(kind: keyof typeof modelFiles) {
  const { url, sha256, file } = modelFiles[kind];
  // ONNX weights ship inside the Pages artifact (the release host sends no
  // CORS headers); MediaPipe fallback/segment models load remotely.
  const sameOrigin = kind === "detector" || kind === "mesh" || kind === "canonical";
  const response = await fetch(sameOrigin ? `./vendor/onnx/${file}` : url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw Error(file + " download failed (HTTP " + response.status + ").");
  const buffer = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  const actual = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== sha256) throw Error("Unexpected SHA-256 for " + file);
  return new Uint8Array(buffer);
}
