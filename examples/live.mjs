// Local rehearsal with the same 'gift' event contract as TikTokLive.
// Run in a private terminal and open the printed editor link.
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { startEditor } from "../node/index.js";

const gifts = new EventEmitter();
const editor = await startEditor({ gifts });
const lines = createInterface({ input: process.stdin, output: process.stdout });
try {
  const link = new URL(editor.url);
  link.search = "?gifts=6104&source=portrait";
  console.log("Private editor link (contains this session's credential)");
  console.log(link.href);
  console.log("Wait for Gifts connected. Press Enter for Heart Me, or type q to quit.");
  for await (const line of lines) {
    if (line.trim() === "q") break;
    if (!editor.viewers) {
      console.log("Waiting for the local editor.");
      continue;
    }
    gifts.emit("gift", {
      type: "gift",
      giftId: "7934",
      giftType: 4,
      primaryEffectId: "2996",
      duration: 3000,
    });
  }
} finally {
  lines.close();
  await editor.close();
}
