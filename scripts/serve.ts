import { startEditor } from "../node/index.ts";

const editor = await startEditor({ port: Number(process.env.PORT || 8795) });
console.log("Effect Bridge running at " + editor.url);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => editor.close());
