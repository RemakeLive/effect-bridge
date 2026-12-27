// wasm-pack writes a gitignore containing "*". npm can inherit this rule
// even when the root files allowlist includes the generated loader and binary.
import { writeFile } from "node:fs/promises";
await writeFile(new URL("../web/pkg/.npmignore", import.meta.url), "");
