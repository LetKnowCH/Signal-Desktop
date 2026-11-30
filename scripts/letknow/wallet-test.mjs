// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const replies = [];
const calls = [];
let row;
let registered = true;
let credentialError;
const { HTTPError } = await import('../../ts/types/HTTPError.std.ts');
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
    itemStorage: {
      get: () => (registered ? '' : undefined),
      user: { getCheckedAci: () => account },
    },
  },
});
mock.module('../../ts/textsecure/WebAPI.preload.ts', {
  namedExports: {
    getWalletCredential: async () => {
      if (credentialError) throw credentialError;
      return 'Basic test';
    },
  },
});
mock.module('node-fetch', {
  defaultExport: async (url, options) => {
    assert.equal(url.origin, 'https://wallet.stage.letknow.info');
    calls.push({ path: url.pathname, query:Object.fromEntries(url.searchParams),options });
    const reply = replies.shift();
    assert.ok(reply, 'unexpected network request');
    if (reply instanceof Error) throw reply;
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json:async()=>reply.body,
      arrayBuffer:async()=>Uint8Array.from(reply.bytes??[]).buffer,
      text: async () => (reply.body ? JSON.stringify(reply.body) : ''),
    };
  },
});
const { withWallet, convertSendAmount } =
  await import('../../ts/letknow/Wallet.preload.ts');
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
test('authenticator setup only requests a key for an inactive wallet', async () => {
  replies.push(ok({ settings: { twoFaIsActive: true } }));
  assert.equal(await withWallet(w => w.authenticatorSetupKey()), null);
  assert.equal(calls.at(-1).path, '/v1/wallet/account');

  replies.push(ok({ settings: { twoFaIsActive: false } }), ok({ secret: 'test-key' }));
  assert.equal(await withWallet(w => w.authenticatorSetupKey()), 'test-key');
  assert.equal(calls.at(-1).path, '/v1/wallet/account/authenticator');
  assert.equal(calls.at(-1).options.method, 'GET');
  await assert.rejects(withWallet(w => w.enableAuthenticator('password', '123')));
  replies.push({ status: 422 }, { status: 204 });
  await assert.rejects(withWallet(w => w.enableAuthenticator('password', '123456')), /Check your wallet password/);
  await withWallet(w => w.enableAuthenticator('password', '123456'));
  assert.equal(calls.at(-1).path, '/v1/wallet/account/authenticator');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { password: 'password', code: '123456' });
  assert.doesNotMatch(row.value, /test-key|password|123456/);
});

test('a wallet linked to the old local directory can link to staging', async () => {
  row.value = JSON.stringify({ ...JSON.parse(row.value), linked: true });
  assert.equal(await withWallet(async w => w.view().linked), false);
  replies.push({ status: 204 });
  await withWallet(w => w.link());
  assert.equal(calls.at(-1).path, '/v1/wallet-link');
  assert.equal(calls.at(-1).options.headers.Authorization, 'Basic test');
  assert.equal(await withWallet(async w => w.view().linked), true);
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
  const executions = calls.filter(c => c.path === '/v1/wallet/transfers');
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
    calls.filter(c => c.path === '/v1/wallet/deposits').length,
    0
  );
  replies.push({ status: 201 });
  await withWallet(w => w.confirm(review, '', ''));
  assert.equal(calls.at(-1).path, '/v1/wallet/deposits');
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
    calls.filter(c => c.path === '/v1/wallet/exchange').length,
    0
  );
});
for (const notificationEmail of [null, 'otp@example.test']) {
  test(`withdrawal with ${notificationEmail ? 'an' : 'no'} OTP email`, async () => {
    replies.push(
      ok({ settings: { notificationEmail } }),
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
      /authenticator code/
    );
    assert.equal(review.emailOtpRequired, Boolean(notificationEmail));
    if (notificationEmail) {
      replies.push(ok({}));
      await withWallet(w => w.requestCode(review));
      assert.ok(calls.at(-1).path === '/v1/wallet/withdrawals/otp');
      await assert.rejects(withWallet(w => w.confirm(review, '654321', '')), /email code/);
    } else {
      await assert.rejects(withWallet(w => w.requestCode(review)));
    }
    replies.push(ok({}));
    await withWallet(w => w.confirm(review, '654321', '123456'));
    const body = JSON.parse(calls.at(-1).options.body);
    assert.equal(body.withdrawAddress, 'test-address');
    assert.equal(body.withdrawDestinationTag, 'test-tag');
    assert.equal(body.otp, notificationEmail ? '123456' : undefined);
    assert.equal(body.code, '654321');
    assert.equal(replies.length, 0);
    await withWallet(w => w.acknowledge());
  });
}

test('send conversions preserve large decimal amounts and round down asset units', () => {
  assert.equal(
    convertSendAmount('12345678901234567890.05', '1', '1', false, true),
    '12345678901234567890.05'
  );
  assert.equal(convertSendAmount('1', '1', '3', true, false), '0.33333333');
  assert.equal(convertSendAmount('1', '3', '2', false, false), '0.67');
  assert.equal(convertSendAmount('1', '0', '1', true, false), undefined);
});

test('asset date range does not replace the saved 30-day history', async () => {
  const item = {
    operationId: 'old',
    operationType: 'CRYPTO_DEPOSIT',
    status: 'success',
    createdAt: 12345,
  };
  replies.push(
    ok({ data: [item], hasMorePages: false }),
    ok({ data: [], hasMorePages: false })
  );
  await withWallet(w => w.activity());
  assert.deepEqual((await withWallet(w => w.activityPage(1, 7))).data, []);
  assert.equal(
    await withWallet(async w => w.view().history[0].operationId),
    'old'
  );
});

test('exchange preview is read only and review requests a fresh quote', async () => {
  await withWallet(w => w.acknowledge());
  const pairs = ok({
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
  });
  const terms = receive =>
    ok({
      baseCurrency: 'BTC',
      quotedCurrency: 'EUR',
      baseAmount: receive,
      baseNetAmount: receive,
      quotedAmount: '10',
      quotedNetAmount: '10',
      processingFeeAmount: '0',
      processingFeeCurrency: 'EUR',
      rate: '10',
    });
  replies.push(pairs, terms('1'), pairs, terms('0.9'));
  const preview = await withWallet(w => w.estimateExchange('EUR', 'BTC', '10'));
  assert.equal(preview.receive, '1');
  await assert.rejects(withWallet(w => w.confirm(preview, '', '')));
  const reviewed = await withWallet(w => w.exchange('EUR', 'BTC', '10'));
  assert.equal(
    reviewed.lines.find(([label]) => label === 'Receive')[1],
    '0.9 BTC'
  );
  assert.equal(
    calls.filter(c => c.path === '/v1/wallet/exchange').length,
    0
  );
});

test('contact lookup distinguishes an unlinked desktop from a directory refusal', async () => {
  window.ConversationController = {
    getAll: () => [
      {
        get: () => 'private',
        isBlocked: () => false,
        getAci: () => 'contact',
        id: 'chat',
        getTitle: () => 'Recipient',
      },
    ],
  };
  const before = calls.length;
  try {
    registered = false;
    await assert.rejects(
      withWallet(w => w.contacts()),
      /relink this device/
    );
    registered = true;
    credentialError = new HTTPError('chat rejected device', {
      code: 401,
      headers: {},
    });
    await assert.rejects(
      withWallet(w => w.contacts()),
      /relink this device/
    );
    assert.equal(calls.length, before);
    credentialError = undefined;
    replies.push({ status: 401 }, ok({ acis: ['contact'] }));
    await assert.rejects(
      withWallet(w => w.contacts()),
      /Wallet service returned HTTP 401/
    );
    assert.deepEqual(await withWallet(w => w.contacts()), [
      { id: 'chat', name: 'Recipient' },
    ]);
  } finally {
    registered = true;
    credentialError = undefined;
    delete window.ConversationController;
  }
});

test('shop settings accept integer flags and submit one write with the provider field names',async()=>{
  replies.push(ok({items:[{id:1,name:'Shop',shop_id:'public',status:1}],lastPage:3}));
  assert.equal((await withWallet(w=>w.shops(2,'Shop'))).items[0].status,true);
  assert.deepEqual(calls.at(-1).query,{page:'2',perPage:'25',searchQuery:'Shop'});
  replies.push(ok({name:'Shop',shopKey:'test-only',callbackUrl:'https://example.test/pay',ips:'',status:0}));
  assert.equal((await withWallet(w=>w.shopSettings(1))).status,false);
  const settings={name:'Shop',callback:'https://example.test/pay',withdrawal:'',ips:'2001:db8::1, 192.0.2.1',active:true};
  const start=calls.length;
  await assert.rejects(withWallet(w=>w.saveShop(1,{...settings,ips:'bad'})),/IP addresses/);
  replies.push({status:401});
  await assert.rejects(withWallet(w=>w.saveShop(1,settings)),/could not save/);
  assert.equal(calls.length,start+1);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body),{id:1,name:'Shop',callback_url:settings.callback,callback_url_withdraw:null,ips:'2001:db8::1,192.0.2.1',status:true});
});
test('invoices reuse the attempt, validate the checkout URL and merge local labels into merchant history',async()=>{
  const id='cbdc559d-3379-4d4a-8a0c-d929f3965778';
  const url='https://payment.letknow.com/'+id;
  const create=()=>withWallet(w=>w.createInvoice(1,'Shop',id,'1.25','USD','Example'));
  replies.push({status:400,body:{error:'shop_ip_denied'}});
  await assert.rejects(create(),/IP address/);
  replies.push(ok({orderUrl:'http://example.test',expiresAt:Date.now()+60000}));
  await assert.rejects(create(),/Could not confirm/);
  replies.push(ok({orderUrl:url,expiresAt:Date.now()+60000}));
  assert.equal((await create()).url,url);
  assert.equal(calls.at(-1).path,'/v1/invoices');
  assert.equal(calls.at(-1).options.headers.Authorization,'Bearer fake-access');
  assert.equal(JSON.parse(calls.at(-1).options.body).attempt,id);
  replies.push(ok({items:[{order_id:id,createdAt:3600,order_amount:'1.25',order_currency_code:'USD',step:'paid'}],lastPage:2}));
  const order=(await withWallet(w=>w.invoices(1))).items[0];
  assert.deepEqual([order.customer,order.shopName,order.step,order.expiresAt],['Example','Shop','paid',10800000]);
  assert.equal(calls.at(-1).query.dateFrom,'1');
  assert.equal(replies.length,0);
});
test('activity applies server filters, preserves receipt units, and exports binary data',async()=>{
  const query={dateFrom:1,dateTo:9,states:'pending',types:'SHOP_PAYMENT',clientInfoQuery:'shop'};
  replies.push(ok({data:[],hasMorePages:false}),ok({count:3}),ok({data:[],hasMorePages:true}));
  await withWallet(w=>w.merchantActivity(query,2,false,false));
  assert.equal(calls.at(-1).query.clientInfoQuery,'shop');
  assert.equal(await withWallet(w=>w.pendingCount()),3);
  await withWallet(w=>w.merchantActivity(query,1,true,false));
  assert.deepEqual(calls.at(-1).query,{page:'1',perPage:'50'});
  replies.push(ok({transactionDetails:{amount:{value:'10'},currencyCode:{value:'EUR'},networkFeeAmount:{value:'0.1'},networkFeeCurrencyCode:{value:'BTC'},empty:{value:null}}}));
  const detail=await withWallet(w=>w.receipt('abc'));
  assert.deepEqual({...detail.transactionDetails},{amount:'10 EUR',networkFeeAmount:'0.1 BTC'});
  replies.push({status:200,bytes:[80,75,0,255]});
  assert.deepEqual([...await withWallet(w=>w.exportActivity(query,'XLSX'))],[80,75,0,255]);
  assert.equal(calls.at(-1).path,'/v1/wallet/activity/export/xls');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body),query);
});
