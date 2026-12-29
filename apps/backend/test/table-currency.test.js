const assert = require('node:assert/strict');
const test = require('node:test');
const Decimal = require('decimal.js');
const { database } = require('./test-database');
const { SettingsService } = require('../dist/settings/settings.service');
const { SettingsRepository } = require('../dist/repositories/settings/settings.repository');
const { UpdateSettingsDto } = require('../dist/settings/dto/settings.dto');
const { CurrencyService } = require('../dist/currency/currency.service');
const { HistoricalRates } = require('../dist/currency/historical-rates');
const { PaymentsController } = require('../dist/payments/payments.controller');
const { ProviderAccountsController } = require('../dist/providers/provider-accounts.controller');

test('existing settings opt in on upgrade and unrelated patches preserve an explicit opt-out', async (t) => {
  const prisma = await database(t, async (db, name) => {
    if (name === '20261229120000_table_base_currency') {
      await db.exec(
        "INSERT INTO settings (id,base_currency) VALUES (1,'EUR') ON CONFLICT (id) DO UPDATE SET base_currency='EUR'",
      );
    }
  });
  const service = () =>
    new SettingsService(new SettingsRepository(prisma), {}, { getNextSyncAt: () => null });
  const old = await service().get();
  assert.equal(old.baseCurrency, 'EUR');
  assert.equal(old.showTableAmountsInBaseCurrency, true);
  await service().update(UpdateSettingsDto.create({ showTableAmountsInBaseCurrency: false }));
  await service().update(UpdateSettingsDto.create({ baseCurrency: 'USD' }));
  assert.equal((await service().get()).showTableAmountsInBaseCurrency, false);
  await service().update(UpdateSettingsDto.create({ showTableAmountsInBaseCurrency: true }));
  assert.equal((await service().get()).showTableAmountsInBaseCurrency, true);
  await prisma.settings.deleteMany();
  assert.equal((await service().get()).showTableAmountsInBaseCurrency, true);
});

test('one historical lookup per page covers groups and duplicates without rewriting payments', async () => {
  const settings = { baseCurrency: 'EUR', showTableAmountsInBaseCurrency: true };
  const currency = new CurrencyService({ find: async () => settings });
  let calls = 0;
  currency.getHistoricalRates = async () => {
    calls++;
    return new HistoricalRates(
      [
        { code: 'USD', day: '2026-03-01', rate: new Decimal(2) },
        { code: 'USD', day: '2026-03-03', rate: new Decimal(4) },
      ],
      new Map([['EUR', new Decimal(3)]]),
    );
  };
  const make = (date) => ({ paymentDate: date, amount: '1.00', currency: 'USD' });
  const a = make('2026-03-03T01:00:00+02:00'),
    b = make('2026-03-03T00:00:00Z');
  const missing = { ...a, currency: 'ZZZ' };
  const page = { items: [{ items: [a, b] }, missing] };
  await new PaymentsController({ list: async () => page }, currency).list({});
  assert.equal(calls, 1);
  assert.deepEqual(a.tableFx, { baseCurrency: 'EUR', sourceRate: '2', baseRate: '3' });
  assert.equal(b.tableFx.sourceRate, '4');
  assert.equal(a.amount, '1.00');
  assert.equal(a.currency, 'USD');
  assert.equal(missing.tableFx, undefined);
  const pair = { manual: make(a.paymentDate), imported: make(b.paymentDate) };
  await new ProviderAccountsController(
    { duplicatePayments: async () => ({ items: [pair] }) },
    currency,
  ).duplicatePayments('account');
  assert.equal(calls, 2);
  assert.deepEqual(pair.manual.tableFx, a.tableFx);
  assert.deepEqual(pair.imported.tableFx, b.tableFx);
  settings.showTableAmountsInBaseCurrency = false;
  await currency.attachTableRates([make(a.paymentDate)]);
  assert.equal(calls, 2);
});
