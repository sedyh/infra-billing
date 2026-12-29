import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
await vite.ssrLoadModule('/src/i18n/index.ts');
const { tableMoney } = await vite.ssrLoadModule('/src/utils/tableMoney.ts');
const { TableMoneyProvider } = await vite.ssrLoadModule('/src/components/TableMoney.tsx');
const { ServicesTable } = await vite.ssrLoadModule('/src/pages/services/ServicesTable.tsx');
const { DashboardHero } = await vite.ssrLoadModule('/src/pages/dashboard/DashboardHero.tsx');
const { GeneralSettingsCard } = await vite.ssrLoadModule(
  '/src/pages/settings/GeneralSettingsCard.tsx',
);
const { invalidateCurrencyQueries } = await vite.ssrLoadModule('/src/api/rates.ts');

const rates = [
  { code: 'USD', rate: '6' },
  { code: 'EUR', rate: '4' },
];
const settings = { baseCurrency: 'EUR', rateSource: 'manual', syncIntervalHours: 4 };
const native = { ...settings, showTableAmountsInBaseCurrency: false };
const missing = /No exchange rate available|Нет курса для пересчета/;
function render(child, prefs, quotes) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  if (prefs) client.setQueryData(['settings'], prefs);
  if (quotes) client.setQueryData(['rates'], quotes);
  return renderToStaticMarkup(
    h(QueryClientProvider, { client }, h(TableMoneyProvider, null, child)),
  );
}

test('loaded service rows wait for settings and preserve the original billing period', () => {
  const table = h(ServicesTable, {
    services: ['yearly', 'onetime'].map((period, i) => ({
      uuid: period,
      name: period,
      period,
      type: 'vps',
      cost: String(12 + i),
      monthlyCost: '1',
      currency: 'USD',
    })),
    selectedUuids: new Set(),
    accountOf: () => undefined,
    projectOf: () => undefined,
    serviceTypeLabel: () => 'Server',
    periodLabel: (p) => p,
  });
  assert.doesNotMatch(render(table, undefined, rates), /USD|EUR/);
  const waiting = render(table, settings);
  assert.doesNotMatch(waiting, /USD|EUR/);
  assert.doesNotMatch(waiting, missing);
  assert.match(render(table, settings, []), missing);
  for (const prefs of [settings, native, { ...settings, showTableAmountsInBaseCurrency: true }]) {
    const html = render(table, prefs, rates);
    assert.deepEqual(
      html.match(/\d+,\d{2} (?:EUR|USD)/g),
      prefs === native ? ['12,00 USD', '13,00 USD'] : ['18,00 EUR', '19,50 EUR'],
    );
  }
});

test('settings cannot submit defaults while pending and render a labelled opt-out', () => {
  const form = h(GeneralSettingsCard);
  assert.doesNotMatch(render(form), /<form/);
  const html = render(form, native);
  assert.match(html, /for="settings-table-currency"/);
  assert.match(html, /aria-checked="false"/);
  assert.match(render(form, settings), /aria-checked="true"/);
});

test('upcoming total uses displayed prices and requires both quotes for every row', () => {
  const upcomingBillings = ['USD', 'EUR'].map((currency, i) => ({
    currency,
    serviceUuid: String(i),
    cost: '2',
    costBase: '99',
    daysUntil: 1,
  }));
  const hero = h(DashboardHero, {
    summary: { upcomingBillings },
    base: 'EUR',
    attentionCount: 0,
    attentionState: 'ok',
  });
  assert.match(render(hero, settings, rates), /5,00 EUR/);
  for (const rate of rates) {
    const html = render(hero, settings, [rate]);
    assert.match(html, missing);
    assert.doesNotMatch(html, /198,00|5,00 EUR|99,00/);
  }
});

test('payment groups sum individually rounded dated quotes, including zero overrides', () => {
  const money = tableMoney('EUR', rates);
  const make = (sourceRate, amountOverride) => ({
    amount: '1',
    amountOverride,
    currency: 'USD',
    paymentDate: '2025-01-01',
    tableFx: { sourceRate, baseRate: '1', baseCurrency: 'EUR' },
  });
  const items = [make('1.005', null), make('1.015', '1'), make('2', '0')];
  const group = { amount: '2', currency: 'USD', items };
  assert.deepEqual(
    items.map((p) => money.payment(p)),
    ['1,01 EUR', '1,02 EUR', '0,00 EUR'],
  );
  assert.equal(money.group(group), '2,03 EUR');
  assert.equal(tableMoney(null).payment(items[2]), '0,00 USD');
  assert.equal(tableMoney(null).group(group), '2,00 USD');
  assert.equal(tableMoney('RUB', rates).group(group), null);
  assert.equal(money.payment({ ...items[0], tableFx: undefined }), null);
  assert.equal(money.group({ ...group, items: [...items, make('0', null)] }), null);
});

test('currency changes invalidate payments and duplicates alongside quotes and analytics', () => {
  const keys = [];
  invalidateCurrencyQueries({ invalidateQueries: ({ queryKey }) => keys.push(queryKey) });
  assert.deepEqual(keys, [['rates'], ['analytics'], ['payments'], ['duplicate-payments']]);
});

test('native upcoming rows keep their price but never reuse an unconverted estimate', () => {
  const hero = h(DashboardHero, {
    summary: {
      upcomingBillings: [
        { serviceUuid: 'a', currency: 'RUB', cost: '6', costBase: '6', daysUntil: 1 },
        { serviceUuid: 'b', currency: 'EUR', cost: '1', costBase: '1', daysUntil: 2 },
      ],
    },
    base: 'EUR',
    attentionCount: 0,
    attentionState: 'ok',
  });
  const waiting = render(hero, native);
  assert.match(waiting, /6,00 RUB/);
  assert.doesNotMatch(waiting, missing);
  assert.doesNotMatch(waiting, /[67],00 EUR|≈ —/);
  const unavailable = render(hero, native, []);
  assert.match(unavailable, /6,00 RUB/);
  assert.match(unavailable, missing);
  assert.doesNotMatch(unavailable, /[67],00 EUR|≈ —/);
  const ready = render(hero, native, rates);
  assert.match(ready, /title="[^"]*≈ 1,50 EUR"/);
  assert.match(ready, /≈ 2,50 EUR/);
  assert.match(ready, /6,00 RUB/);
  assert.doesNotMatch(ready.replace(/title="[^"]*"/g, ''), /1,50 EUR|[67],00 EUR/);
});
