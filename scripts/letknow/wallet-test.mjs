// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const replies = [];
const calls = [];
let row;
let account = 'staging-owner';
globalThis.window = {
  SignalContext: { config: { serverUrl: 'https://chat.stage.letknow.info' } },
};
mock.module('../../ts/sql/Client.preload.ts', {
  namedExports: {
    DataReader: { getItemById: async () => row },
    DataWriter: {
      createOrUpdateItem: async item => {
        row = item;
      },
    },
  },
});
mock.module('../../ts/textsecure/Storage.preload.ts', {
  namedExports: {
    itemStorage: { user: { getCheckedAci: () => account } },
  },
});
mock.module('../../ts/textsecure/WebAPI.preload.ts', {
  namedExports: {
    getWalletCredential: async () => 'Basic test',
  },
});
mock.module('node-fetch', {
  defaultExport: async (url, options) => {
    calls.push({ path: url.pathname, options });
    const reply = replies.shift();
    assert.ok(reply, 'unexpected network request');
    if (reply instanceof Error) throw reply;
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      text: async () => (reply.body ? JSON.stringify(reply.body) : ''),
    };
  },
});
const { withWallet } = await import('../../ts/letknow/Wallet.preload.ts');
const ok = body => ({ status: 200, body });
const login = ok({
  data: {
    accessToken: 'fake-access',
    refreshToken: 'fake-refresh',
    expiresIn: 3600,
    refreshExpiresIn: 7200,
    sessionExpiresAt: new Date(Date.now() + 7200000).toISOString(),
  },
});
const holder = ok({ firstName: 'Test', lastName: 'Recipient' });
const quote = ok({
  currencyCode: 'EUR',
  amount: '0.10',
  totalFeeAmount: '0.02',
  amountWithFee: '0.12',
});

test('a 2FA challenge creates no session until verification succeeds', async () => {
  replies.push(
    { status: 202, body: { data: { challengeId: 'challenge' } } },
    login
  );
  await withWallet(w => w.login('test@example.org', 'test', ''));
  assert.equal(await withWallet(async w => w.view().signedIn), false);
  await withWallet(w => w.login('', '', '123456'));
  assert.equal(await withWallet(async w => w.view().signedIn), true);
});
test('rejects a fee mismatch and an invalid amount before execution', async () => {
  replies.push(holder, ok({ ...quote.body, amountWithFee: '0.11' }));
  await assert.rejects(
    withWallet(w => w.transfer('EUR', '0.1', 'test@example.org')),
    /quote/
  );
  await assert.rejects(
    withWallet(w => w.transfer('EUR', '-5', 'test@example.org')),
    /amount/
  );
});
test('an uncertain submission survives reopening and cannot execute twice', async () => {
  replies.push(holder, quote, new Error('lost response'));
  const reviewed = await withWallet(w =>
    w.transfer('EUR', '0.1', 'test@example.org')
  );
  await assert.rejects(
    withWallet(w => w.confirm(reviewed, '', '')),
    /lost response/
  );
  assert.match(await withWallet(async w => w.view().outcome), /unknown/);
  await assert.rejects(withWallet(w => w.confirm(reviewed, '', '')));
  const executions = calls.filter(c => c.path.endsWith('/execute'));
  assert.equal(executions.length, 1);
  assert.equal(executions[0].options.redirect, 'error');
  assert.equal(
    executions[0].options.headers.Authorization,
    'Bearer fake-access'
  );
});
test('switching the Signal account clears the old session and cached result', async () => {
  account = 'second-staging-owner';
  const view = await withWallet(async w => w.view());
  assert.equal(view.signedIn, false);
  assert.equal(view.outcome, undefined);
  assert.equal(replies.length, 0);
});
test('a deposit instruction uses the selected bank and requires acknowledgement before it is recorded', async () => {
  replies.push(
    login,
    ok({
      banks: [{ id: 4, bankName: 'Example Bank', currencyCode: 'EUR' }],
      referenceNumber: 'TEST',
    }),
    ok({ currencyCode: 'EUR', netAmount: '10', fee: '1', amount: '11' })
  );
  await withWallet(w => w.login('test@example.org', 'test', ''));
  const review = await withWallet(w => w.fiatDeposit('EUR', 4, '10'));
  assert.ok(
    review.lines.some(
      ([label, value]) => label === 'Reference' && value === 'TEST'
    )
  );
  assert.equal(
    calls.filter(c => c.path.endsWith('create-deposit-intention')).length,
    0
  );
  replies.push({ status: 201 });
  await withWallet(w => w.confirm(review, '', ''));
  assert.equal(calls.at(-1).path, '/mobile/merchant/create-deposit-intention');
  await withWallet(w => w.acknowledge());
});
test('exchange rejects a quote for another currency', async () => {
  replies.push(
    ok({
      items: [
        {
          key: 'public_exchange_pairs',
          value: [
            {
              baseCurrency: 'BTC',
              quotedCurrency: 'EUR',
              buyEnabled: true,
              sellEnabled: false,
            },
          ],
        },
      ],
    }),
    ok({
      baseCurrency: 'BTC',
      quotedCurrency: 'USD',
      baseAmount: '1',
      quotedAmount: '10',
      baseNetAmount: '1',
      quotedNetAmount: '10',
      processingFeeAmount: '0',
      processingFeeCurrency: 'USD',
      rate: '10',
    })
  );
  await assert.rejects(
    withWallet(w => w.exchange('EUR', 'BTC', '10')),
    /quote/
  );
  assert.equal(
    calls.filter(c => c.path.endsWith('exchange/execute')).length,
    0
  );
});
test('withdrawal requires a code and preserves the reviewed address and tag', async () => {
  replies.push(
    ok({
      cryptoCurrency: 'BTC',
      fiatCurrency: 'EUR',
      cryptoAmount: '1',
      fiatAmount: '10',
      fee: '0.01',
      networkFee: '0.001',
    })
  );
  const review = await withWallet(w =>
    w.withdraw('BTC', 'EUR', '1', 'test-address', 'test-tag', '', true)
  );
  await assert.rejects(
    withWallet(w => w.confirm(review, '', '')),
    /verification code/
  );
  replies.push(ok({}));
  await withWallet(w => w.confirm(review, '654321', ''));
  const body = JSON.parse(calls.at(-1).options.body);
  assert.equal(body.withdrawAddress, 'test-address');
  assert.equal(body.withdrawDestinationTag, 'test-tag');
  assert.equal(body.code, '654321');
  assert.equal(replies.length, 0);
});
