// Export the two pinned camera-gift scenes in head-tracker coordinates.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { extractCap, extractScene } from "../web/ui/cap-assets.ts";

const packages = {
  "24243": {
    sha256: "62269f1da094e7e44357e75b16bf5c0469aff5d4e44f43f7b46d7cd4f740c46e",
    extract: extractCap,
  },
  "90250": {
    sha256: "6ab32e535742474da5fa03882687a8336308f8696e503582c9bb56cc53d454ea",
    extract: (archive: Uint8Array) =>
      extractScene(archive, {
        meshes: {
          occluder: ["hat-occluder", []],
          Mustache_Mustache_0_1: ["mustache", [9]],
          CowBoyHat_2: ["hat", [10]],
        },
        textures: {
          "hat.png": "image/gvdigrdt1649751221amprvjdl_1649665902.png",
          "mustache.png": "image/jjqabocg1649750775goacdttd_1649742784.png",
        },
      }),
  },
};

export async function exportMeshes(source: string, output: string): Promise<void> {
  const files: Record<string, Uint8Array> = {};
  for (const [effect, { sha256, extract }] of Object.entries(packages)) {
    const raw = await readFile(join(source, effect + ".zip"));
    if (createHash("sha256").update(raw).digest("hex") !== sha256)
      throw Error("Unsupported archive revision for effect " + effect);
    Object.assign(files, extract(raw));
  }
  await mkdir(output, { recursive: true });
  for (const [name, data] of Object.entries(files)) await writeFile(join(output, name), data);
}

if (import.meta.main) {
  const [source, output] = process.argv.slice(2);
  if (!source || !output)
    throw Error("Usage: bun scripts/gift-mesh.ts <archive directory> <output directory>");
  await exportMeshes(source, output);
}
