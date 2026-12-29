const assert = require('node:assert/strict');
const test = require('node:test');
const axios = require('axios');
const { SenkoConnector } = require('../dist/connectors/senko/senko.connector');

const signal = new AbortController().signal;
const eur = (amount) => ({ amount, currency: 'EUR', sign: '€' });
const common = {
  plan: 'DE-1',
  price: eur('12.63'),
  paid_until: '2026-08-05',
  auto_renew: true,
  status: 'active',
  deletes_on: null,
};
const location = { city: 'Frankfurt', country: 'DE' };
const os = { type: 'ubuntu', from_iso: false, name: 'Ubuntu 26.04' };
const vds = { ...common, id: 1, name: 'web-1', ipv4: '192.0.2.1', location, os, traffic: null };

function apiError(status, error) {
  return new axios.AxiosError('Request failed', 'ERR_BAD_REQUEST', {}, null, {
    status,
    data: { error },
  });
}

/** `responses` maps a path to its body; an Error value is thrown, a missing list is empty. */
function connector(t, responses, raw = ' snk_fixture\n', paths = []) {
  t.mock.method(axios, 'create', (config) => {
    assert.equal(config.baseURL, 'https://api.senko.digital/v1');
    assert.equal(config.headers.Authorization, 'Bearer snk_fixture');
    return {
      get: async (path, req) => {
        paths.push(path);
        assert.equal(req.signal, signal);
        const body = responses[path] ?? { items: [] };
        if (body instanceof Error) throw body;
        return { data: body };
      },
    };
  });
  return new SenkoConnector(raw);
}

test('maps the main balance without the bonus credit', async (t) => {
  const c = connector(t, {
    '/payments/balance': { balance: eur('-4.10'), bonus: eur('5.00'), credit_limit: eur('0.00') },
  });
  const account = await c.fetchAccount(signal);
  assert.equal(account.balance.toString(), '-4.1');
  assert.equal(account.currency, 'EUR');
});

test('maps every product and skips deleted and unpaid services', async (t) => {
  const c = connector(t, {
    '/vds': {
      items: [
        vds,
        { ...vds, id: 2, status: 'suspended_admin', paid_until: null },
        { ...vds, id: 3, status: 'ordered' },
        { ...vds, id: 4, status: 'deleted' },
        { ...vds, id: 5, status: 'deleting' },
      ],
    },
    '/dedicated': { items: [{ ...common, id: 6, name: 'srv', ip: '192.0.2.6', location, os }] },
    '/game-servers': {
      items: [
        {
          ...common,
          id: 7,
          name: 'game-1',
          ip: null,
          location: { city: null, country: null },
          game: 'minecraft',
        },
      ],
    },
    '/domains': { items: [{ ...common, id: 8, name: 'example.com' }] },
    '/dns-hosting': { items: [{ ...common, id: 9, plan: 'DNS Hosting' }] },
  });
  const services = await c.fetchServices(signal);
  assert.deepEqual(
    services.map((s) => [s.externalId, s.name, s.type, s.period, s.countryCode, s.meta.ip]),
    [
      ['1', 'web-1', 'vps', 'monthly', 'DE', '192.0.2.1'],
      ['2', 'web-1', 'vps', 'monthly', 'DE', '192.0.2.1'],
      ['6', 'srv', 'dedicated', 'monthly', 'DE', '192.0.2.6'],
      ['7', 'game-1', 'other', 'monthly', undefined, null],
      ['8', 'example.com', 'domain', 'yearly', undefined, null],
      ['9', 'DNS Hosting', 'other', 'monthly', undefined, null],
    ],
  );
  assert.equal(services[0].cost.toFixed(2), '12.63');
  assert.equal(services[0].currency, 'EUR');
  assert.equal(services[0].nextBilling.toISOString(), '2026-08-05T00:00:00.000Z');
  assert.equal(services[1].nextBilling, null);
});

test('imports received payments and charges linked to their service', async (t) => {
  const payment = {
    id: 1,
    number: '212598',
    created_on: '2026-07-01',
    amount: eur('12.63'),
    status: 'credited',
    type: 'payment',
    payer: null,
    method: { id: 49, name: 'Bank transfer' },
  };
  const expense = {
    id: 1,
    name: 'DE-1 (192.0.2.1, host)\n, Month',
    service_id: 1,
    type: 'virtual_server',
    charged_on: '2026-07-05',
    amount: eur('12.63'),
    tax: eur('1.93'),
    unpaid: eur('0.00'),
  };
  const c = connector(t, {
    '/payments': {
      items: [
        payment,
        { ...payment, id: 2, status: 'paid', method: null },
        { ...payment, id: 3, status: 'pending' },
        { ...payment, id: 4, status: 'refunded' },
        { ...payment, id: 5, type: 'partner_payout', method: null },
      ],
    },
    '/payments/expenses': {
      items: [
        expense,
        { ...expense, id: 2, service_id: null, type: null },
        { ...expense, id: 3, amount: eur('0.00') },
        { ...expense, id: 4, service_id: 6, type: 'ip', name: 'Add-on IPv4  - 1 pcs. (DE-1 #1)' },
        { ...expense, id: 5, service_id: 6, type: 'ip', name: 'Add-on IPv4' },
      ],
    },
  });
  const rows = await c.fetchPayments(signal);
  assert.deepEqual(
    rows.map((r) => [r.externalId, r.type, r.description, r.serviceExternalId]),
    [
      ['payment:1', 'topup', '212598: Bank transfer', undefined],
      ['payment:2', 'topup', '212598', undefined],
      ['expense:1', 'charge', 'DE-1 (192.0.2.1, host), Month', '1'],
      ['expense:2', 'charge', 'DE-1 (192.0.2.1, host), Month', undefined],
      ['expense:4', 'charge', 'Add-on IPv4 - 1 pcs. (DE-1 #1)', '1'],
      ['expense:5', 'charge', 'Add-on IPv4', '6'],
    ],
  );
  assert.equal(rows[2].amount.toFixed(2), '12.63');
});

test('treats a section that is off for the account as empty', async (t) => {
  const c = connector(t, {
    '/vds': { items: [vds] },
    '/game-servers': apiError(404, { code: 'feature_disabled', message: 'Not available.' }),
  });
  assert.equal((await c.fetchServices(signal)).length, 1);
});

test('fails on any other error or a malformed list instead of deactivating services', async (t) => {
  const failed = connector(t, {
    '/domains': apiError(503, { code: 'upstream_unavailable', message: 'Try again later.' }),
  });
  await assert.rejects(failed.fetchServices(signal), /\/domains: upstream_unavailable: Try again/);
  t.mock.restoreAll();
  const malformed = connector(t, { '/vds': { data: [] } });
  await assert.rejects(malformed.fetchServices(signal), /Senko: unexpected \/vds response/);
});

test('names the address a restricted token was used from', async (t) => {
  const c = connector(t, {
    '/payments/balance': apiError(403, {
      code: 'api_token_ip_not_allowed',
      message: 'This API token cannot be used from this IP address.',
      details: { client_ip: '192.0.2.9' },
    }),
  });
  await assert.rejects(c.fetchAccount(signal), (e) => {
    assert.match(e.message, /api_token_ip_not_allowed: .* Request came from 192\.0\.2\.9\./);
    assert.doesNotMatch(e.message, /snk_/);
    return true;
  });
});

const scoped = JSON.stringify({ token: 'snk_fixture', vpsIds: ['1', '2'] });

test('scoped sync only returns selected servers and explicitly linked charges', async (t) => {
  const paths = [];
  const expense = {
    id: 1,
    type: 'virtual_server',
    service_id: 1,
    name: 'Private note',
    charged_on: '2026-07-05',
    amount: eur('10'),
  };
  const c = connector(
    t,
    {
      '/vds': { items: [vds, { ...vds, id: 3 }, { ...vds, id: 2 }] },
      '/payments/expenses': {
        items: [
          expense,
          { ...expense, id: 2, service_id: null },
          { ...expense, id: 3, service_id: 3, type: 'ip', name: 'Other (#1)' },
          { ...expense, id: 4, service_id: 2, type: 'ip', name: 'Other (#3)' },
        ],
      },
    },
    scoped,
    paths,
  );
  assert.equal(c.partialServiceList, true);
  assert.equal((await c.fetchAccount(signal)).balance, null);
  assert.deepEqual(
    (await c.fetchServices(signal)).map((s) => s.externalId),
    ['1', '2'],
  );
  const rows = await c.fetchPayments(signal);
  assert.deepEqual(
    rows.map((r) => [r.type, r.externalId, r.serviceExternalId, r.description]),
    [
      ['charge', 'expense:1', '1', undefined],
      ['charge', 'expense:4', '2', undefined],
    ],
  );
  assert.deepEqual(paths, ['/vds', '/payments/expenses']);
});

test('scoped sync rejects partial, ambiguous and unavailable inventories without remote details', async (t) => {
  const responses = {};
  const c = connector(t, responses, scoped);
  for (const items of [
    [vds],
    [vds, vds, { ...vds, id: 2 }],
    [vds, { ...vds, id: 2, status: 'deleted' }],
  ]) {
    responses['/vds'] = { items };
    await assert.rejects(c.fetchServices(signal), /Senko: .*VPS/);
  }
  responses['/vds'] = apiError(403, { code: 'private', message: 'private' });
  await assert.rejects(c.fetchServices(signal), { message: 'Senko: failed to fetch /vds' });
  responses['/payments/expenses'] = { items: ['private'] };
  await assert.rejects(c.fetchPayments(signal), {
    message: 'Senko: unexpected /payments/expenses response',
  });
});

test('malformed selections cannot become account-wide credentials', () => {
  for (const vpsIds of [
    undefined,
    null,
    [],
    [1],
    ['0'],
    ['-1'],
    ['01'],
    ['1', '1'],
    ['1.1'],
    ['9007199254740992'],
  ]) {
    assert.throws(
      () => new SenkoConnector(JSON.stringify({ token: 'snk_fixture', vpsIds })),
      /Invalid Senko credentials/,
    );
  }
  for (const raw of [
    '{',
    '[]',
    'null',
    scoped.slice(0, -1),
    JSON.stringify({ token: '', vpsIds: ['1'] }),
  ]) {
    assert.throws(() => new SenkoConnector(raw), /Invalid Senko credentials/);
  }
});

test('account DTOs and token rotation retain the encrypted VPS selection', async () => {
  const { randomBytes } = require('node:crypto');
  const { CryptoService } = require('../dist/crypto/crypto.service');
  const { ProviderCredentialsService } = require('../dist/providers/provider-credentials.service');
  const { ProvidersService } = require('../dist/providers/providers.service');
  const { ProviderAccountsService } = require('../dist/providers/provider-accounts.service');
  const { CreateProviderDto } = require('../dist/providers/dto/provider.dto');
  const {
    CreateProviderAccountDto,
    UpdateProviderAccountDto,
  } = require('../dist/providers/dto/provider-account.dto');
  const crypto = new CryptoService({ encryptionKey: randomBytes(32).toString('base64') });
  const credentials = new ProviderCredentialsService(crypto);
  const provider = { uuid: 'p', kind: 'senko', accounts: [] };
  const row = { uuid: 'a', provider };
  const accounts = {
    create: async (data) => Object.assign(row, data),
    update: async (_, data) => Object.assign(row, data),
    findByUuid: async () => row,
    findCredentials: async () => row,
  };
  const providers = new ProvidersService(
    { findWithAccounts: async () => provider },
    accounts,
    credentials,
  );
  const service = new ProviderAccountsService(accounts, credentials);
  const first = CreateProviderDto.create({
    name: 'Example',
    kind: 'senko',
    account: { token: scoped },
  });
  assert.equal(first.account.token, scoped);
  const dto = CreateProviderAccountDto.create({ label: 'Selected', token: scoped });
  const created = await providers.addAccount(provider.uuid, dto);
  assert.equal(created.hasToken, true);
  assert.equal(created.token, undefined);
  assert.deepEqual(await service.revealCredentials(row.uuid), { token: 'snk_fixture' });
  const update = (patch) => service.update(row.uuid, UpdateProviderAccountDto.create(patch));
  const stored = row.credentialsEnc;
  await update({ isEnabled: true });
  assert.equal(row.credentialsEnc, stored);
  await update({ token: 'snk_replacement' });
  assert.deepEqual(JSON.parse(crypto.decrypt(row.credentialsEnc)), {
    token: 'snk_replacement',
    vpsIds: ['1', '2'],
  });
  await assert.rejects(
    update({ token: '{"token":"snk_fixture","vpsIds":[]}' }),
    /Invalid Senko credentials/,
  );
  row.credentialsEnc = crypto.encrypt('{');
  await assert.rejects(update({ token: 'snk_replacement' }), /Invalid Senko credentials/);
  row.credentialsEnc = new Uint8Array();
  await assert.rejects(update({ token: 'snk_replacement' }), /Invalid Senko credentials/);
  const full = credentials.buildCredentials('senko', { token: 'snk_fixture' });
  assert.equal(
    crypto.decrypt(credentials.buildCredentials('senko', { token: 'snk_replacement' }, full)),
    'snk_replacement',
  );
});
