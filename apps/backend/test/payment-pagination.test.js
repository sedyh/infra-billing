const assert = require('node:assert/strict');
const test = require('node:test');
const { PaymentsService } = require('../dist/payments/payments.service');
const { PaymentsRepository } = require('../dist/repositories/payments/payments.repository');
const { database } = require('./test-database');

test('equal payment dates have stable page boundaries and group order', async (t) => {
  const db = await database(t);
  const journal = new PaymentsService(new PaymentsRepository(db));
  const {
    uuid: providerUuid,
    accounts: [account],
  } = await db.provider.create({
    data: { name: 'Example', kind: 'manual', accounts: { create: {} } },
    include: { accounts: true },
  });
  // The newest payment has the lowest ID. The middle date spans seven pages.
  const data = Array.from({ length: 325 }, (_, i) => ({
    providerUuid,
    accountUuid: account.uuid,
    uuid: String(i).padStart(3, '0'),
    amount: i + 1,
    currency: 'USD',
    type: i >= 60 && i <= 63 ? 'charge' : 'topup',
    paymentDate: new Date(i === 0 ? '2025-01-03' : i === 324 ? '2025-01-01' : '2025-01-02'),
  }));
  await db.payment.createMany({ data });
  const expected = [data[0], ...data.slice(1, -1).reverse(), data.at(-1)];
  for (const collapseCharges of [false, true]) {
    await t.test(collapseCharges ? 'expanded groups' : 'individual payments', async () => {
      const rows = [];
      for (let page = 1; page <= 7; page++) {
        const { items, total } = await journal.list({ page, pageSize: 50, collapseCharges });
        assert.equal(total, collapseCharges ? 322 : 325);
        rows.push(...items.flatMap((row) => row.items ?? [row]));
      }
      assert.equal(new Set(rows.map((row) => row.uuid)).size, data.length);
      assert.deepEqual(
        rows.map((row) => [row.uuid, Number(row.amount)]),
        expected.map((row) => [row.uuid, row.amount]),
      );
    });
  }
});
