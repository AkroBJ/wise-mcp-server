// The version lives in several places; they must agree.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_VERSION } from "./version.js";

const root = path.join(import.meta.dirname, "..");
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(root, p), "utf-8"));

describe("version", () => {
  it("package.json, package-lock.json, manifest.json and version.ts agree", () => {
    expect(read("src/package.json").version).toBe(SERVER_VERSION);
    expect(read("src/package-lock.json").version).toBe(SERVER_VERSION);
    expect(read("src/package-lock.json").packages[""].version).toBe(SERVER_VERSION);
    expect(read("manifest.json").version).toBe(SERVER_VERSION);
  });
});
