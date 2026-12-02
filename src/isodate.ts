/**
 * Date handling of the Python implementation: `datetime.fromisoformat` for the inputs the tools
 * accept (YYYY-MM-DD[THH:MM[:SS[.ffffff]]][Z|±HH[:]MM]) and the UTC millisecond format Wise
 * expects. Invalid dates (month 13, Feb 30, ...) raise, as in Python.
 */

export class IsoDateError extends Error {}

export interface PyDateTime {
  /** microseconds since the epoch, UTC */
  us: bigint;
}

function daysInMonth(y: number, m: number): number {
  return [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function daysFromCivil(y: number, m: number, d: number): number {
  // Howard Hinnant's algorithm (proleptic Gregorian), days since 1970-01-01
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z: number): [number, number, number] {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [m <= 2 ? y + 1 : y, m, d];
}

const RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,6}))?(?:([+-])(\d{2}):?(\d{2})(?::?(\d{2})(?:\.(\d{1,6}))?)?)?)?$/;

/** Python `_parse_dt`: fromisoformat after replacing "Z"; naive values are UTC. */
export function parseDt(value: string, dateOnlyTime = "T00:00:00+00:00"): PyDateTime {
  const v = value.replaceAll("Z", "+00:00");
  const s = v.includes("T") ? v : `${v}${dateOnlyTime}`;
  const m = RE.exec(s);
  if (!m) throw new IsoDateError(`Invalid isoformat string: '${value}'`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [hh, mi, ss] = [Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)];
  const frac = (m[7] ?? "").padEnd(6, "0");
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || hh > 23 || mi > 59 || ss > 59) {
    throw new IsoDateError(`Invalid isoformat string: '${value}'`);
  }
  let offsetSec = 0;
  if (m[8]) {
    const oh = Number(m[9]);
    const om = Number(m[10]);
    const os = Number(m[11] ?? 0);
    if (om > 59 || os > 59 || oh > 23) throw new IsoDateError(`Invalid isoformat string: '${value}'`);
    offsetSec = (oh * 3600 + om * 60 + os) * (m[8] === "-" ? -1 : 1);
    if (m[12]) throw new IsoDateError(`Invalid isoformat string: '${value}'`);
  }
  const days = daysFromCivil(y, mo, d);
  const secs = BigInt(days) * 86400n + BigInt(hh * 3600 + mi * 60 + ss) - BigInt(offsetSec);
  return { us: secs * 1000000n + BigInt(frac === "" ? 0 : Number(frac)) };
}

/** `dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"` */
export function formatUtcMillis(dt: PyDateTime): string {
  const us = dt.us;
  const secs = us >= 0n ? us / 1000000n : -((-us + 999999n) / 1000000n);
  const micro = Number(us - secs * 1000000n);
  const days = Number(secs >= 0n ? secs / 86400n : -((-secs + 86399n) / 86400n));
  const sod = Number(secs - BigInt(days) * 86400n);
  const [y, m, d] = civilFromDays(days);
  if (y < 1 || y > 9999) throw new IsoDateError("date value out of range");
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const ms = p(Math.floor(micro / 1000), 3);
  return `${p(y, 4)}-${p(m)}-${p(d)}T${p(Math.floor(sod / 3600))}:${p(Math.floor((sod % 3600) / 60))}:${p(sod % 60)}.${ms}Z`;
}

/** Python `_iso`: normalise a date or date-time into the UTC millisecond format Wise expects. */
export function iso(value: string | null | undefined, opts: { end?: boolean } = {}): string | null {
  if (value === null || value === undefined) return null;
  let v = value;
  if (!v.includes("T") && opts.end) v = v + "T23:59:59.999Z";
  return formatUtcMillis(parseDt(v));
}

/** Current time as PyDateTime (microsecond resolution like datetime.now). */
export function nowDt(): PyDateTime {
  return { us: BigInt(Date.now()) * 1000n };
}

export function addDays(dt: PyDateTime, days: number): PyDateTime {
  return { us: dt.us + BigInt(days) * 86400000000n };
}

/** `(b - a).days` (floor) */
export function daysBetween(a: PyDateTime, b: PyDateTime): number {
  const diff = b.us - a.us;
  const day = 86400000000n;
  return Number(diff >= 0n ? diff / day : -((-diff + day - 1n) / day));
}
