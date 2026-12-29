// Exercise the generated Prisma filters (including nullable service links) in an isolated
// PostgreSQL database. The socket is private to the test, with no external database or port.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../dist/generated/prisma/client');
const { AnalyticsService } = require('../dist/analytics/analytics.service');
const { ServicesService } = require('../dist/services/services.service');
const { PaymentsService } = require('../dist/payments/payments.service');
const { PaymentsRepository } = require('../dist/repositories/payments/payments.repository');
const {
  BalanceSnapshotsRepository,
} = require('../dist/repositories/balance-snapshots/balance-snapshots.repository');
const {
  ProviderAccountsRepository,
} = require('../dist/repositories/provider-accounts/provider-accounts.repository');
const { ProvidersRepository } = require('../dist/repositories/providers/providers.repository');
const { ServicesRepository } = require('../dist/repositories/services/services.repository');
const { ProjectsRepository } = require('../dist/repositories/projects/projects.repository');

async function database(t) {
  const db = new PGlite();
  const host = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const server = new PGLiteSocketServer({ db, path: path.join(host, '.s.PGSQL.5432') });
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ host, port: 5432, database: 'postgres', user: 'postgres', max: 1 }),
  });
  t.after(async () => {
    await prisma.$disconnect();
    await server.stop();
    await db.close();
    fs.rmdirSync(host);
  });
  const dir = path.join(__dirname, '../prisma/migrations');
  for (const name of fs.readdirSync(dir).sort()) {
    if (/^\d/.test(name))
      await db.exec(fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8'));
  }
  await server.start();
  return prisma;
}

test('disabling a model affects analytical spend, not the ledger or real balance runway', async (t) => {
  const db = await database(t);
  const payments = new PaymentsRepository(db);
  const journal = new PaymentsService(payments);
  const services = new ServicesService(new ServicesRepository(db));
  const analytics = new AnalyticsService(
    new ProvidersRepository(db),
    new ProviderAccountsRepository(db),
    new ProjectsRepository(db),
    new ServicesRepository(db),
    payments,
    new BalanceSnapshotsRepository(db),
    { ensure: async () => ({}) },
    {
      getEffectiveSettings: async () => ({ baseCurrency: 'USD' }),
      getRubRates: async () => new Map(),
      getHistoricalRates: async () => ({ ratesOn: () => new Map() }),
      convert: (amount) => amount,
    },
  );
  const { uuid: projectUuid } = await db.project.findFirst();
  const now = Date.now();
  const ago = (days) => new Date(now - days * 86400000);
  const currency = 'USD';
  for (const kind of ['openrouter', 'manual']) {
    await db.provider.create({
      data: {
        uuid: kind,
        name: kind,
        kind,
        accounts: { create: { uuid: kind, balance: '1', balanceCurrency: currency } },
      },
    });
  }
  const owner = (id = 'openrouter') => ({ providerUuid: id, accountUuid: id });
  const model = {
    ...owner(),
    projectUuid,
    type: 'llm',
    currency,
    period: 'monthly',
    cost: '1',
    isActive: false,
    activeOverridden: true,
  };
  const addService = (uuid, fields = {}) =>
    db.service.create({ data: { ...model, uuid, name: uuid, ...fields } });
  const charge = (uuid, serviceUuid, fields = {}) =>
    db.payment.create({
      data: {
        ...owner(),
        uuid,
        externalId: uuid,
        serviceUuid,
        type: 'charge',
        currency,
        amount: '1',
        paymentDate: ago(2),
        ...fields,
      },
    });
  await addService('disabled');
  await charge('excluded', 'disabled', { paymentDate: ago(6), amount: '8' });
  for (const [days, balance] of [
    [4, '20'],
    [2, '1'],
  ]) {
    await db.balanceSnapshot.create({
      data: { accountUuid: 'openrouter', currency, capturedAt: ago(days), balance },
    });
  }
  const summary = await analytics.summary();
  assert.equal(summary.totalSpent, '0.00');
  assert.equal(summary.balanceRunway[0].basis, 'snapshots');
  assert.equal(summary.balanceRunway[0].balance, '1.00');
  assert.equal((await analytics.accountSpend('openrouter')).source, null);
  assert.equal((await payments.earliestPaymentDateByAccount()).has('openrouter'), false);

  await addService('active', { isActive: true, activeOverridden: false });
  await addService('archived', { activeOverridden: false });
  await addService('other', { ...owner('manual') });
  await addService('server', { type: 'vps' });
  const first = await charge('active', 'active');
  await charge('archive', 'archived');
  await charge('other', 'other', owner('manual'));
  await charge('server', 'server');
  await charge('manual', 'disabled', { externalId: null });
  await charge('unlinked', null);
  const visible = (await payments.listForAnalytics()).map((p) => p.uuid).sort();
  assert.deepEqual(visible, ['active', 'archive', 'manual', 'other', 'server', 'unlinked']);
  assert.deepEqual(await payments.firstChargeAt('openrouter'), first.paymentDate);
  assert.deepEqual(
    (await payments.earliestPaymentDateByAccount()).get('openrouter'),
    first.paymentDate,
  );
  assert.equal((await analytics.accountSpend('openrouter')).last30d, '5.00');
  const filtered = await analytics.summary();
  assert.equal(filtered.totalSpent, '6.00');
  assert.equal(filtered.byProvider.find((p) => p.providerUuid === 'openrouter').spent, '5.00');
  const actual = async () =>
    (await analytics.forecast(1, 1)).reduce((sum, p) => sum + Number(p.actual), 0);
  assert.equal(await actual(), 6);
  assert.equal((await analytics.projectStats(projectUuid)).monthlyTotal, '1.00');
  assert.equal((await analytics.forecast(1, 1)).at(-1).projected, '1.00');
  const history = await journal.list({ serviceUuid: 'disabled' });
  assert.deepEqual(await journal.list({ serviceUuid: 'disabled', collapseCharges: true }), history);
  assert.equal(history.total, 2);
  assert.equal(history.items.find((p) => p.uuid === 'excluded').amount, '8.00');
  await services.update('disabled', { isActive: true });
  assert.equal((await analytics.summary()).totalSpent, '14.00');
  assert.equal((await analytics.accountSpend('openrouter')).last30d, '13.00');
  assert.equal(await actual(), 14);
  assert.equal((await analytics.projectStats(projectUuid)).monthlyTotal, '2.00');
  assert.equal((await analytics.forecast(1, 1)).at(-1).projected, '2.00');
  assert.deepEqual(await journal.list({ serviceUuid: 'disabled' }), history);
  await services.update('disabled', { isActive: false });
  await charge('credit', 'disabled', { type: 'topup', amount: '7' });
  assert.equal((await analytics.summary()).totalSpent, '8.00');
  assert.equal(await actual(), 8);
});
