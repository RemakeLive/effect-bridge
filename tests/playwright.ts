import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { startEditor, type Editor, type GiftEmitter } from "../node/index.ts";

interface Session {
  editor: Editor;
  browser: Browser;
  page: Page;
  url: string;
}

// Use the same loopback server as the shipped app and bind a free port for
// each test, including concurrent runs. Always tear down both resources.
export async function withEditor(
  run: (session: Session) => Promise<void>,
  options: { camera?: boolean; gifts?: GiftEmitter } = {},
) {
  const editor = await startEditor({
    webRoot: "build/web",
    assetsRoot: "web",
    gifts: options.gifts,
  });
  try {
    const args = ["--enable-unsafe-swiftshader"];
    if (options.camera)
      args.push("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream");
    const browser = await chromium.launch({ args });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await run({ editor, page, browser, url: editor.url });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  } finally {
    await editor.close();
  }
}
