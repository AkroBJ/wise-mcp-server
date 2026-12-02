/** Local amount caps (per transaction and per UTC day), enforced before money moves. */

import fs from "node:fs";
import path from "node:path";
import { Decimal, InvalidOperation } from "./decimal.js";
import { LimitError } from "./errors.js";
import { isPlainObject, parseJsonPy, pyJsonDumps, pyStr, strerror } from "./py.js";

export type Caps = Map<string, Decimal>;

function capFor(caps: Caps, currency: string): Decimal | undefined {
  if (caps.has(currency)) return caps.get(currency);
  return caps.get("*");
}

export class SpendLimiter {
  constructor(
    readonly perTx: Caps | null,
    readonly perDay: Caps | null,
    readonly statePath: string,
  ) {}

  /** Python `datetime.now(UTC).date().isoformat()`. */
  today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  /**
   * Read the daily spend state. A missing file means nothing spent yet; a file that exists
   * but cannot be read or parsed is an error (fail closed, never "0 spent").
   */
  load(): Record<string, Record<string, unknown>> {
    let raw: string;
    try {
      raw = fs.readFileSync(this.statePath, { encoding: "utf-8" });
    } catch (exc) {
      if ((exc as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new LimitError(`Cannot read daily spend state ${this.statePath}: ${strerror(exc)} (fail closed)`);
    }
    let data: unknown;
    try {
      data = parseJsonPy(raw);
    } catch {
      throw new LimitError(`Daily spend state ${this.statePath} is corrupt (fail closed); fix or delete it`);
    }
    if (!isPlainObject(data) || !Object.values(data).every((v) => isPlainObject(v))) {
      throw new LimitError(`Daily spend state ${this.statePath} has an unexpected format (fail closed)`);
    }
    return data as Record<string, Record<string, unknown>>;
  }

  spentToday(currency: string): Decimal {
    const day = this.load()[this.today()] ?? {};
    const value = day[currency.toUpperCase()] ?? "0";
    let spent: Decimal;
    try {
      spent = Decimal.parse(typeof value === "string" ? value : pyStr(value));
    } catch (e) {
      if (e instanceof InvalidOperation) throw new LimitError(`Daily spend state ${this.statePath} is corrupt (fail closed)`);
      throw e;
    }
    if (!spent.isFinite() || spent.lt(Decimal.zero())) {
      throw new LimitError(`Daily spend state ${this.statePath} is corrupt (fail closed)`);
    }
    return spent;
  }

  checkPerTx(currency: string, amount: Decimal): void {
    const cur = currency.toUpperCase();
    if (amount.le(Decimal.zero())) throw new LimitError("Amount must be positive");
    if (this.perTx !== null) {
      const cap = capFor(this.perTx, cur);
      if (cap === undefined) throw new LimitError(`No WISE_MAX_AMOUNT_PER_TX cap configured for ${cur} (fail closed)`);
      if (amount.gt(cap)) throw new LimitError(`${amount} ${cur} exceeds WISE_MAX_AMOUNT_PER_TX (${cap} ${cur})`);
    }
  }

  check(currency: string, amount: Decimal): void {
    const cur = currency.toUpperCase();
    this.checkPerTx(cur, amount);
    if (this.perDay !== null) {
      const cap = capFor(this.perDay, cur);
      if (cap === undefined) throw new LimitError(`No WISE_MAX_AMOUNT_PER_DAY cap configured for ${cur} (fail closed)`);
      const spent = this.spentToday(cur);
      if (spent.add(amount).gt(cap)) {
        throw new LimitError(
          `${amount} ${cur} would exceed WISE_MAX_AMOUNT_PER_DAY (${cap} ${cur}; already used today: ${spent} ${cur})`,
        );
      }
    }
  }

  record(currency: string, amount: Decimal): void {
    if (this.perDay === null) return;
    const cur = currency.toUpperCase();
    const data = this.load();
    const today = this.today();
    const day: Record<string, unknown> = { ...(data[today] ?? {}) };
    day[cur] = Decimal.parse(pyStr(day[cur] ?? "0")).add(amount).toString();
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    fs.writeFileSync(this.statePath, pyJsonDumps({ [today]: day }), { encoding: "utf-8" });
  }
}
