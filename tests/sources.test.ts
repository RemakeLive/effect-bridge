import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";

test("browser, host and tools use TypeScript, including Vue components", async () => {
  for (const dir of [".", "web", "web/ui", "node", "tests", "scripts", "examples"]) {
    for (const name of await readdir(dir)) {
      const path = dir + "/" + name;
      expect(path).not.toMatch(/\.[cm]?jsx?$/);
      if (!/\.(html|vue)$/.test(name)) continue;
      const source = await readFile(path, "utf8");
      const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      for (const [, attrs, body] of scripts) {
        if (name.endsWith(".vue")) expect(attrs).toMatch(/\blang="ts"/);
        else {
          expect(attrs).toMatch(/\bsrc="[^"]+\.ts"/);
          expect(body.trim()).toBe("");
        }
      }
    }
  }
});
