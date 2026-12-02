#!/usr/bin/env node
/**
 * Bundle script for the MCPB package (same approach as bexio-mcp-server).
 * Uses esbuild to bundle all dependencies into a single file, so the extension needs no
 * npm install on the user's machine and runs on the Node.js that Claude Desktop ships.
 */

import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const distDir = path.join(import.meta.dirname, "..", "dist");

await esbuild.build({
  entryPoints: [path.join(distDir, "index.js")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: path.join(distDir, "index.bundle.mjs"),
  inject: [path.join(import.meta.dirname, "require-shim.js")],
  minify: false,
  sourcemap: false,
  legalComments: "eof",
});

fs.unlinkSync(path.join(distDir, "index.js"));
fs.renameSync(path.join(distDir, "index.bundle.mjs"), path.join(distDir, "index.mjs"));

// A small .js wrapper that imports the bundle.
fs.writeFileSync(path.join(distDir, "index.js"), "#!/usr/bin/env node\nimport('./index.mjs');\n");

// Keep only the entry points and package.json (type: module); the bundle contains the rest.
const KEEP = new Set(["index.js", "index.mjs", "package.json"]);
for (const entry of fs.readdirSync(distDir)) {
  if (KEEP.has(entry)) continue;
  fs.rmSync(path.join(distDir, entry), { recursive: true, force: true });
}

console.log("Bundled for MCPB (dependencies included in dist/index.mjs)");
