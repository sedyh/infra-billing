import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRates } from '@/api/rates';
import { useSettings } from '@/api/settings';
import { tableMoney } from '@/utils/tableMoney';

const Context = createContext(tableMoney(undefined));
export const useTableMoney = () => useContext(Context);

export function TableMoneyProvider({ children }: { children: ReactNode }) {
  const { data: settings } = useSettings();
  const { data: rates, isPending } = useRates();
  const base = settings?.showTableAmountsInBaseCurrency === false ? null : settings?.baseCurrency;
  const money = useMemo(() => tableMoney(base, rates, isPending), [base, rates, isPending]);
  return <Context.Provider value={money}>{children}</Context.Provider>;
}

export function TableValue({ value }: { value: string | null }) {
  const { t } = useTranslation();
  if (value !== null) return value;
  const hint = t('common.noExchangeRate');
  return (
    <span title={hint}>
      —<span className="sr-only">{hint}</span>
    </span>
  );
}

export function TableBalances({ balances }: { balances: { amount: string; currency: string }[] }) {
  const money = useTableMoney();
  if (!balances.length) return '—';
  if (money.base !== null) return <TableValue value={money.total(balances)} />;
  return balances.map((b) => (
    <span className="block" key={b.currency}>
      {money.current(b.amount, b.currency)}
    </span>
  ));
}
