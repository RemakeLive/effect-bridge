import { createOutput } from "./node/obs.ts";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";
import vize from "@vizejs/vite-plugin";
import { createBundledWasmCompiler } from "@windrust/wasm";

// Compile literal template utilities with the RemakeLive WASM release.
// Only the resulting CSS goes into the browser.
function windrust(): Plugin {
  const id = "\0virtual:windrust.css";
  return {
    name: "windrust",
    resolveId(name) {
      if (name === "virtual:windrust.css") return id;
    },
    async load(name) {
      if (name !== id) return;
      const binary = createRequire(import.meta.url).resolve("@windrust/wasm/module.wasm");
      const compiler = await createBundledWasmCompiler({ moduleSource: await readFile(binary) });
      try {
        const files = await readdir("web/ui", { recursive: true });
        for (const file of files.sort()) {
          if (!file.endsWith(".vue")) continue;
          const path = resolve("web/ui", file);
          this.addWatchFile(path);
          const source = await readFile(path, "utf8");
          const classes = Array.from(
            source.matchAll(/\sclass=["']([^"']+)["']/g),
            (m) => m[1],
          ).join(" ");
          const candidates = Array.from(classes.matchAll(/\S+/g), (m) => ({
            raw: m[0],
            start: m.index,
            end: m.index + m[0].length,
            extractionMode: "static" as const,
          }));
          compiler.updateSourceWithCandidates(file, classes, file, candidates);
        }
        const { css, diagnostics } = compiler.build();
        for (const item of diagnostics) if (item.severity === "error") this.error(item.message);
        return css;
      } finally {
        compiler.free();
      }
    },
    handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".vue")) return;
      const style = ctx.server.moduleGraph.getModuleById(id);
      if (style) {
        ctx.server.moduleGraph.invalidateModule(style);
        return [...ctx.modules, style];
      }
    },
  };
}

function localOutput(): Plugin {
  return {
    name: "obs-loopback",
    apply: "serve",
    configureServer({ httpServer }) {
      if (!httpServer) return;
      const output = createOutput();
      httpServer.on("upgrade", (req, socket, head) => {
        if (!/^\/(?:publish|watch)\//.test(req.url ?? "")) return;
        const address = httpServer.address();
        if (!address || typeof address === "string") return socket.destroy();
        output.upgrade("127.0.0.1:" + address.port, req, socket, head);
      });
      httpServer.once("close", () => output.close());
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: "web",
  // Missing optional catalogs must be 404s, even on a fresh development checkout.
  appType: "mpa",
  base: "./",
  publicDir: false,
  plugins: [
    windrust(),
    vize(),
    localOutput(),
    mode === "pages" && {
      name: "pages-editor",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replace("./ui/index.ts", "./ui/studio.ts"),
      },
    },
  ],
  server: { host: "127.0.0.1", cors: false, strictPort: true },
  build: {
    outDir: resolve(mode === "pages" ? "build/pages" : "build/web"),
    emptyOutDir: mode === "pages",
    rolldownOptions: {
      // The SDK and Vue editor share the generated wasm-bindgen loader and its single binary.
      external: ["./pkg/effect_bridge.js"],
      input: (mode === "pages" ? ["index"] : ["index", "parallel", "directory", "obs"]).map(
        (page) => resolve("web", page + ".html"),
      ),
      // Keep import.meta.url beside the local live-gifts and vendor directories.
      output: { entryFileNames: "app-[name]-[hash].js", chunkFileNames: "app-[name]-[hash].js" },
    },
  },
}));
