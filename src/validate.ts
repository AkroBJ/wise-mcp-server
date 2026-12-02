/**
 * Tool argument validation with the semantics of the Python server (pydantic v2, lax mode,
 * plus the MCP SDK's `pre_parse_json`), driven by the tool's published JSON Schema.
 *
 * The published schema *is* the contract: it is the same document the Python server advertises,
 * and this validator interprets exactly the subset it uses (integer, number, string, boolean,
 * enum, array, object, nullable `anyOf`, `$ref` models with `additionalProperties: false`).
 * Accepted inputs, coercions and error texts reproduce pydantic's (see validate.test.ts, which
 * replays golden cases recorded from the Python implementation).
 */

import { ToolError } from "./errors.js";
import {
  PyFloat,
  deepCopy,
  isPlainObject,
  parseJsonPy,
  parsePyFloatStr,
  pyLen,
  pyRepr,
  pyTypeName,
} from "./py.js";

export type JsonSchema = Record<string, unknown>;

interface ErrorItem {
  type: string;
  loc: (string | number)[];
  msg: string;
  input: unknown;
}

const URL_PREFIX = "https://errors.pydantic.dev/2.14/v/";

class Invalid {
  constructor(readonly errors: ErrorItem[]) {}
}

function err(type: string, loc: (string | number)[], msg: string, input: unknown): Invalid {
  return new Invalid([{ type, loc, msg, input }]);
}

function numStr(n: unknown): string {
  return pyRepr(n);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function truncatedRepr(v: unknown): string {
  const r = pyRepr(v);
  const chars = Array.from(r);
  if (chars.length <= 50) return r;
  return chars.slice(0, 25).join("") + "..." + chars.slice(chars.length - 24).join("");
}

function resolveRef(root: JsonSchema, ref: string): JsonSchema {
  const m = /^#\/\$defs\/(.+)$/.exec(ref);
  const defs = root["$defs"] as Record<string, JsonSchema> | undefined;
  if (!m || !defs || !defs[m[1]]) throw new Error(`unresolvable $ref ${ref}`);
  return defs[m[1]];
}

/** pydantic str -> int parsing (lax). */
function strToInt(s: string): number | null {
  const t = s.trim();
  if (/^[+-]?\d+$/.test(t)) return Number(t);
  if (/^[+-]?\d+(_\d+)+$/.test(t)) return Number(t.replace(/_/g, ""));
  // "1.0", "1.00" are accepted as int if the fraction is zero.
  const f = /^([+-]?\d+)\.0*$/.exec(t);
  if (f) return Number(f[1]);
  return null;
}

const BOOL_TRUE = new Set(["1", "on", "t", "true", "y", "yes"]);
const BOOL_FALSE = new Set(["0", "off", "f", "false", "n", "no"]);

function validateValue(root: JsonSchema, schema: JsonSchema, value: unknown, loc: (string | number)[]): unknown {
  // nullable: anyOf [X, {type: null}]
  const anyOf = schema["anyOf"] as JsonSchema[] | undefined;
  if (anyOf) {
    const nonNull = anyOf.filter((s) => s["type"] !== "null");
    const allowsNull = nonNull.length !== anyOf.length;
    if (value === null && allowsNull) return null;
    if (nonNull.length === 1) return validateValue(root, nonNull[0], value, loc);
    throw new Error("unsupported anyOf");
  }
  if (schema["$ref"]) return validateModel(root, resolveRef(root, schema["$ref"] as string), value, loc);
  if (schema["enum"]) return validateLiteral(schema["enum"] as unknown[], value, loc);
  switch (schema["type"]) {
    case "integer":
      return validateInt(schema, value, loc);
    case "number":
      return validateFloat(schema, value, loc);
    case "string":
      return validateStr(schema, value, loc);
    case "boolean":
      return validateBool(value, loc);
    case "array":
      return validateList(root, schema, value, loc);
    case "object":
      if (!isPlainObject(value)) throw err("dict_type", loc, "Input should be a valid dictionary", value);
      return value;
    default:
      throw new Error(`unsupported schema type ${String(schema["type"])}`);
  }
}

function checkNumberConstraints(schema: JsonSchema, n: number, value: unknown, loc: (string | number)[]): void {
  const gt = schema["exclusiveMinimum"] as number | undefined;
  const ge = schema["minimum"] as number | undefined;
  const lt = schema["exclusiveMaximum"] as number | undefined;
  const le = schema["maximum"] as number | undefined;
  // pydantic-core checks le, lt, ge, gt in this order; NaN fails every bound.
  if (le !== undefined && !(n <= le)) {
    throw err("less_than_equal", loc, `Input should be less than or equal to ${numStr(le)}`, value);
  }
  if (lt !== undefined && !(n < lt)) throw err("less_than", loc, `Input should be less than ${numStr(lt)}`, value);
  if (ge !== undefined && !(n >= ge)) {
    throw err("greater_than_equal", loc, `Input should be greater than or equal to ${numStr(ge)}`, value);
  }
  if (gt !== undefined && !(n > gt)) throw err("greater_than", loc, `Input should be greater than ${numStr(gt)}`, value);
}

function validateInt(schema: JsonSchema, value: unknown, loc: (string | number)[]): number {
  let n: number;
  if (typeof value === "boolean") n = value ? 1 : 0;
  else if (value instanceof PyFloat || (typeof value === "number" && !Number.isInteger(value))) {
    const f = value instanceof PyFloat ? value.value : (value as number);
    if (!Number.isFinite(f)) throw err("finite_number", loc, "Input should be a finite number", value);
    if (!Number.isInteger(f)) {
      throw err("int_from_float", loc, "Input should be a valid integer, got a number with a fractional part", value);
    }
    n = f === 0 ? 0 : f;
  } else if (typeof value === "number") n = value;
  else if (typeof value === "string") {
    const parsed = strToInt(value);
    if (parsed === null) {
      throw err("int_parsing", loc, "Input should be a valid integer, unable to parse string as an integer", value);
    }
    n = parsed;
  } else throw err("int_type", loc, "Input should be a valid integer", value);
  checkNumberConstraints(schema, n, value, loc);
  return n;
}

function validateFloat(schema: JsonSchema, value: unknown, loc: (string | number)[]): PyFloat {
  let f: number;
  if (typeof value === "boolean") f = value ? 1 : 0;
  else if (value instanceof PyFloat) f = value.value;
  else if (typeof value === "number") f = value;
  else if (typeof value === "string") {
    const parsed = parsePyFloatStr(value);
    if (parsed === null) {
      throw err("float_parsing", loc, "Input should be a valid number, unable to parse string as a number", value);
    }
    f = parsed;
  } else throw err("float_type", loc, "Input should be a valid number", value);
  checkNumberConstraints(schema, f, value, loc);
  return new PyFloat(f);
}

function validateStr(schema: JsonSchema, value: unknown, loc: (string | number)[]): string {
  if (typeof value !== "string") throw err("string_type", loc, "Input should be a valid string", value);
  const len = pyLen(value);
  const minL = schema["minLength"] as number | undefined;
  const maxL = schema["maxLength"] as number | undefined;
  if (minL !== undefined && len < minL) {
    throw err("string_too_short", loc, `String should have at least ${plural(minL, "character")}`, value);
  }
  if (maxL !== undefined && len > maxL) {
    throw err("string_too_long", loc, `String should have at most ${plural(maxL, "character")}`, value);
  }
  const pattern = schema["pattern"] as string | undefined;
  if (pattern !== undefined && !new RegExp(pattern, "u").test(value)) {
    throw err("string_pattern_mismatch", loc, `String should match pattern '${pattern}'`, value);
  }
  return value;
}

function validateBool(value: unknown, loc: (string | number)[]): boolean {
  if (typeof value === "boolean") return value;
  const n = value instanceof PyFloat ? value.value : typeof value === "number" ? value : undefined;
  if (n !== undefined) {
    if (n === 1) return true;
    if (n === 0) return false;
    // pydantic: an int other than 0/1 cannot be interpreted; a float is the wrong type.
    const isFloat = value instanceof PyFloat || !Number.isInteger(n);
    if (isFloat) throw err("bool_type", loc, "Input should be a valid boolean", value);
    throw err("bool_parsing", loc, "Input should be a valid boolean, unable to interpret input", value);
  }
  if (typeof value === "string") {
    const s = value.toLowerCase();
    if (BOOL_TRUE.has(s)) return true;
    if (BOOL_FALSE.has(s)) return false;
    throw err("bool_parsing", loc, "Input should be a valid boolean, unable to interpret input", value);
  }
  throw err("bool_type", loc, "Input should be a valid boolean", value);
}

function literalList(options: unknown[]): string {
  const reprs = options.map(pyRepr);
  if (reprs.length === 1) return reprs[0];
  return `${reprs.slice(0, -1).join(", ")} or ${reprs[reprs.length - 1]}`;
}

function validateLiteral(options: unknown[], value: unknown, loc: (string | number)[]): unknown {
  for (const o of options) if (o === value) return o;
  throw err("literal_error", loc, `Input should be ${literalList(options)}`, value);
}

function validateList(root: JsonSchema, schema: JsonSchema, value: unknown, loc: (string | number)[]): unknown[] {
  if (!Array.isArray(value)) throw err("list_type", loc, "Input should be a valid list", value);
  const minI = schema["minItems"] as number | undefined;
  const maxI = schema["maxItems"] as number | undefined;
  const items = (schema["items"] as JsonSchema | undefined) ?? {};
  const out: unknown[] = [];
  const errors: ErrorItem[] = [];
  for (let i = 0; i < value.length; i++) {
    if (maxI !== undefined && i >= maxI) {
      // pydantic-core stops once the list exceeds max_length during validation.
      throw new Invalid([
        ...errors,
        {
          type: "too_long",
          loc,
          msg: `List should have at most ${plural(maxI, "item")} after validation, not ${value.length}`,
          input: value,
        },
      ]);
    }
    try {
      out.push(Object.keys(items).length ? validateValue(root, items, value[i], [...loc, i]) : value[i]);
    } catch (e) {
      if (e instanceof Invalid) errors.push(...e.errors);
      else throw e;
    }
  }
  if (errors.length) throw new Invalid(errors);
  if (minI !== undefined && out.length < minI) {
    throw err("too_short", loc, `List should have at least ${plural(minI, "item")} after validation, not ${out.length}`, value);
  }
  return out;
}

function validateModel(
  root: JsonSchema,
  model: JsonSchema,
  value: unknown,
  loc: (string | number)[],
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw err("model_type", loc, `Input should be a valid dictionary or instance of ${String(model["title"])}`, value);
  }
  return validateFields(root, model, value, loc, model["additionalProperties"] === false);
}

function validateFields(
  root: JsonSchema,
  model: JsonSchema,
  value: Record<string, unknown>,
  loc: (string | number)[],
  forbidExtra: boolean,
): Record<string, unknown> {
  const props = (model["properties"] as Record<string, JsonSchema> | undefined) ?? {};
  const required = new Set((model["required"] as string[] | undefined) ?? []);
  const out: Record<string, unknown> = {};
  const errors: ErrorItem[] = [];
  for (const [name, prop] of Object.entries(props)) {
    if (!(name in value)) {
      if (required.has(name)) errors.push({ type: "missing", loc: [...loc, name], msg: "Field required", input: value });
      else out[name] = deepCopy(prop["default"] ?? null);
      continue;
    }
    try {
      out[name] = validateValue(root, prop, value[name], [...loc, name]);
    } catch (e) {
      if (e instanceof Invalid) errors.push(...e.errors);
      else throw e;
    }
  }
  if (forbidExtra) {
    for (const [k, v] of Object.entries(value)) {
      if (!(k in props)) errors.push({ type: "extra_forbidden", loc: [...loc, k], msg: "Extra inputs are not permitted", input: v });
    }
  }
  if (errors.length) throw new Invalid(errors);
  return out;
}

/** True when the parameter's Python annotation is plain `str` (pre_parse_json skips those). */
function isPlainStr(prop: JsonSchema): boolean {
  return prop["type"] === "string" && !prop["enum"] && !prop["anyOf"];
}

/** The MCP SDK's pre_parse_json: JSON inside a string is parsed for non-str parameters. */
export function preParseJson(schema: JsonSchema, args: Record<string, unknown>): Record<string, unknown> {
  const props = (schema["properties"] as Record<string, JsonSchema> | undefined) ?? {};
  const out: Record<string, unknown> = { ...args };
  for (const [k, v] of Object.entries(args)) {
    if (!(k in props) || typeof v !== "string" || isPlainStr(props[k])) continue;
    let parsed: unknown;
    try {
      parsed = parseJsonPy(v);
    } catch {
      continue;
    }
    if (typeof parsed === "string" || typeof parsed === "number" || typeof parsed === "boolean" || parsed instanceof PyFloat) {
      continue;
    }
    out[k] = parsed;
  }
  return out;
}

export function formatValidationError(title: string, errors: ErrorItem[]): string {
  const n = errors.length;
  const lines = [`${n} validation error${n === 1 ? "" : "s"} for ${title}`];
  for (const e of errors) {
    lines.push(e.loc.map(String).join("."));
    lines.push(
      `  ${e.msg} [type=${e.type}, input_value=${truncatedRepr(e.input)}, input_type=${pyTypeName(e.input)}]`,
    );
    lines.push(`    For further information visit ${URL_PREFIX}${e.type}`);
  }
  return lines.join("\n");
}

export interface ValidationFailure {
  text: string;
  errors: { type: string; loc: (string | number)[]; msg: string }[];
}

/**
 * Validate tool arguments against the tool's input schema. Returns the validated arguments
 * (defaults filled in, values coerced the way pydantic would) or throws ToolError with the
 * pydantic error text (the caller prefixes "Error executing tool <name>: ").
 */
export function validateArguments(schema: JsonSchema, args: Record<string, unknown>): Record<string, unknown> {
  const r = tryValidateArguments(schema, args);
  if ("text" in r) throw new ToolError(r.text);
  return r.value;
}

export function tryValidateArguments(
  schema: JsonSchema,
  args: Record<string, unknown>,
): { value: Record<string, unknown> } | ValidationFailure {
  const pre = preParseJson(schema, args);
  try {
    return { value: validateFields(schema, schema, pre, [], false) };
  } catch (e) {
    if (e instanceof Invalid) {
      return {
        text: formatValidationError(String(schema["title"]), e.errors),
        errors: e.errors.map(({ type, loc, msg }) => ({ type, loc, msg })),
      };
    }
    throw e;
  }
}
