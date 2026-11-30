export interface Rational {
  num: bigint;
  den: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Parses "30000/1001", "25", "25/1" or an integer into a reduced rational.
 * Returns undefined for FFprobe's "0/0" (unknown) and anything malformed.
 * Decimal strings such as "29.97" are rejected on purpose: they are lossy.
 */
export function parseRational(value: unknown): Rational | undefined {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return undefined;
    return { num: BigInt(value), den: 1n };
  }
  if (typeof value !== 'string') return undefined;
  const m = /^\s*(\d+)\s*(?:[/:]\s*(\d+)\s*)?$/.exec(value);
  if (!m) return undefined;
  const num = BigInt(m[1] as string);
  const den = m[2] === undefined ? 1n : BigInt(m[2]);
  if (den === 0n) return undefined;
  const g = gcd(num, den) || 1n;
  return { num: num / g, den: den / g };
}

export function rationalEquals(a: Rational, b: Rational): boolean {
  return a.num * b.den === b.num * a.den;
}

export function compareRational(a: Rational, b: Rational): number {
  const l = a.num * b.den;
  const r = b.num * a.den;
  return l < r ? -1 : l > r ? 1 : 0;
}

export function formatRational(r: Rational): string {
  return r.den === 1n ? `${r.num}` : `${r.num}/${r.den}`;
}
