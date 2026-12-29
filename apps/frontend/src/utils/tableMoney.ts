import type { Payment, PaymentChargeGroup, Rate } from '@infra/shared';
import Decimal from 'decimal.js';
import { formatMoney } from './format';

type Money = { amount: string; currency: string };

// null is a missing quote, distinct from an absent balance or an unpriced service.
// undefined: settings pending, null: the owner explicitly chose native amounts.
export function tableMoney(
  base: string | null | undefined,
  rates: Rate[] = [],
  loadingRates = false,
) {
  const quotes = new Map(rates.map((r) => [r.code, r.rate]));
  quotes.set('RUB', '1');

  function convert(amount: string, currency: string, payment?: Payment): Decimal | null {
    const value = new Decimal(amount);
    if (!base || base === currency) return value;
    const fx = payment?.tableFx;
    // A cached payment from another base must never be labelled with the new currency.
    if (payment && fx?.baseCurrency !== base) return null;
    const source = payment ? fx?.sourceRate : quotes.get(currency);
    const target = payment ? fx?.baseRate : quotes.get(base);
    if (
      !source ||
      !target ||
      !Number.isFinite(Number(source)) ||
      !Number.isFinite(Number(target)) ||
      Number(source) <= 0 ||
      Number(target) <= 0
    )
      return null;
    return value.mul(source).div(target).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  function current(amount: string | null, currency: string | null, cost = false) {
    if (base === undefined || amount == null || (cost && Number(amount) === 0))
      return formatMoney(null);
    if (!currency) return base ? null : formatMoney(amount);
    if (loadingRates && base && currency !== base) return formatMoney(null);
    const result = convert(amount, currency);
    return result === null ? null : formatMoney(result.toFixed(2), base ?? currency);
  }

  function payment(p: Payment, amount = p.amountOverride ?? p.amount) {
    if (base === undefined) return formatMoney(null);
    const result = convert(amount, p.currency, p);
    return result === null ? null : formatMoney(result.toFixed(2), base ?? p.currency);
  }

  // Add displayed cents, so expanding a group never changes its total.
  function total(rows: Money[] | Payment[]) {
    if (base === undefined) return formatMoney(null);
    if (!base || !rows.length) return null;
    let sum = new Decimal(0);
    for (const row of rows) {
      const p = 'paymentDate' in row ? row : undefined;
      if (!p && loadingRates && row.currency !== base) return formatMoney(null);
      const value = convert(p?.amountOverride ?? row.amount, row.currency, p);
      if (value === null) return null;
      sum = sum.plus(value);
    }
    return formatMoney(sum.toFixed(2), base);
  }

  function group(g: PaymentChargeGroup) {
    return base === null ? formatMoney(g.amount, g.currency) : total(g.items);
  }
  return { base, current, payment, group, total };
}
