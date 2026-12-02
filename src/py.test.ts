// parseJsonPy must accept and reject exactly what JSON.parse does, and keep int vs float.
import { describe, expect, it } from "vitest";
import { PyFloat, parseJsonPy } from "./py.js";

const plain = (v: unknown): unknown =>
  v instanceof PyFloat ? v.value : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;

describe("parseJsonPy", () => {
  it("keeps the int/float distinction", () => {
    const v = parseJsonPy('{"a":10.0,"b":10,"c":1e3,"d":[-0.5,0],"e":-0}') as Record<string, unknown>;
    expect(v["a"]).toBeInstanceOf(PyFloat);
    expect(v["b"]).toBe(10);
    expect(v["c"]).toBeInstanceOf(PyFloat);
    expect((v["d"] as unknown[])[0]).toBeInstanceOf(PyFloat);
    expect((v["d"] as unknown[])[1]).toBe(0);
  });

  const valid = [
    "0", "-0", "1.5e-3", "1E+2", '"\\u00e9\\ud83d\\ude42\\n\\/"', " [ 1 , {\"x\" : [ ] } ] ", "{}", "[]", "true", "null",
    '{"a":1,"a":2}', '"\\ud83d"', '{"__proto__":1}', "123456789012345678901234567890",
  ];
  const invalid = ["", "01", "1.", ".5", "+1", "[1,]", "{\"a\":1,}", "'x'", "NaN", "Infinity", '"\\x41"', '"a\nb"', "tru", "[1] x", "{a:1}", "-", "1e", '"\\u12G4"'];

  for (const s of valid) {
    it(`accepts ${JSON.stringify(s)} like JSON.parse`, () => {
      expect(plain(parseJsonPy(s))).toEqual(JSON.parse(s));
    });
  }
  for (const s of invalid) {
    it(`rejects ${JSON.stringify(s)} like JSON.parse`, () => {
      expect(() => JSON.parse(s)).toThrow();
      expect(() => parseJsonPy(s)).toThrow(SyntaxError);
    });
  }
});
