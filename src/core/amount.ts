/**
 * Amounts are bigint base units everywhere. 21B coins x 1e8 = 2.1e18, which a
 * JS number cannot hold exactly, so a number never touches an amount.
 */
import { COIN, DECIMALS, MAX_MONEY, TICKER } from './networks';
export { TICKER };

export class AmountError extends Error {}

const AMOUNT_RE = /^(\d+)(?:\.(\d{0,8}))?$/;

/** Parses a decimal coin string ("12.5", "0.00000001", "21000000000") into base units. */
export function parseAmount(input: string): bigint {
  const s = input.trim().replace(/[_\s]/g, '').replace(/,/g, '');
  if (s === '' || s === '.') throw new AmountError('Enter an amount.');
  const m = AMOUNT_RE.exec(s.startsWith('.') ? '0' + s : s);
  if (!m) {
    if (/^\d*\.\d{9,}$/.test(s)) throw new AmountError(`At most ${DECIMALS} decimal places.`);
    throw new AmountError('Not a valid amount.');
  }
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? '').padEnd(DECIMALS, '0') || '0');
  const value = whole * COIN + frac;
  if (value > MAX_MONEY) throw new AmountError('More than the total supply of 21,000,000,000.');
  return value;
}

export interface FormatOptions {
  /** Keep all 8 decimals (default trims trailing zeros, keeps at least `minDecimals`). */
  fixed?: boolean;
  minDecimals?: number;
  /** Group thousands with commas. */
  group?: boolean;
  /** Always show a sign for positive values. */
  sign?: boolean;
}

export function formatAmount(value: bigint, opts: FormatOptions = {}): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  let whole = (abs / COIN).toString();
  let frac = (abs % COIN).toString().padStart(DECIMALS, '0');
  if (!opts.fixed) {
    const min = opts.minDecimals ?? 0;
    frac = frac.replace(/0+$/, '');
    if (frac.length < min) frac = frac.padEnd(min, '0');
  }
  if (opts.group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = neg ? '-' : opts.sign && abs > 0n ? '+' : '';
  return sign + whole + (frac ? '.' + frac : '');
}

export function formatWithTicker(value: bigint, opts: FormatOptions = {}): string {
  return `${formatAmount(value, { group: true, ...opts })} ${TICKER}`;
}
