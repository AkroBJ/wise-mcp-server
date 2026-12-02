// CommonJS `require` for dependencies bundled into the ESM output.
import { createRequire } from "node:module";
globalThis.require = createRequire(import.meta.url);
