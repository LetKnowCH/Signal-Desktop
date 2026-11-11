// SPDX-License-Identifier: AGPL-3.0-only
import fetch from 'node-fetch';
import { Agent } from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { z } from 'zod';
import { DataReader, DataWriter } from '../sql/Client.preload.ts';
import { itemStorage } from '../textsecure/Storage.preload.ts';
import { getWalletCredential } from '../textsecure/WebAPI.preload.ts';

const host = 'https://monolith.letknow.com/mobile/';
const directory = 'https://localhost:18443/v1/wallet-link';
const directoryAgent = new Agent({
  ca: '-----BEGIN CERTIFICATE-----\nMIIBijCCATCgAwIBAgIUEcp4ojKuZH4KvL2XNtYuwZQ113cwCgYIKoZIzj0EAwIw\nFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTEwMzE5NDQyNFoXDTI3MDUwMjE5\nNDQyNFowFDESMBAGA1UEAwwJbG9jYWxob3N0MFkwEwYHKoZIzj0CAQYIKoZIzj0D\nAQcDQgAEtJ8AyuPXHxHyBAQr5riH5SHuKot5XkHuiSB1HU8ZkpSFaC0HL11BED1w\navXpQdzBAQ7JhMkPUyioA+Dcy0QyZaNgMF4wHQYDVR0OBBYEFMsTR/EKg6fASH42\nC/UZQhkJXHq5MBoGA1UdEQQTMBGCCWxvY2FsaG9zdIcEfwAAATAMBgNVHRMBAf8E\nAjAAMBMGA1UdJQQMMAoGCCsGAQUFBwMBMAoGCCqGSM49BAMCA0gAMEUCIQCj78u0\nHefTwa7xp1KHyad6dcjyqSR+r0bFCM7vxCSW8wIgSHdrDlQSRK8WYzKIUuVDWuXP\nOB6JcLai7ybUtRwqSWY=\n-----END CERTIFICATE-----\n',
});
export function walletEnabled(): boolean {
  return (
    window.SignalContext.config.serverUrl === 'https://chat.stage.letknow.info'
  );
}
type Fields = Record<string, string | boolean | number>;
const money = z.union([z.string(), z.number()]).transform(String);
const balance = z.object({
  currency: z.string(),
  balance: money,
  balance_eur: money.nullish(),
  balance_usd: money.nullish(),
});
const asset = z.object({
  code: z.string(),
  name: z.string(),
  isCrypto: z.boolean(),
  isFiat: z.boolean(),
});
const activity = z.object({
  operationId: z.string(),
  operationType: z.string(),
  status: z.string(),
  createdAt: z.number(),
  currencyCode: z.string().nullish(),
  amount: money.nullish(),
  baseCurrencyCode: z.string().nullish(),
  baseAmount: money.nullish(),
  quotedCurrencyCode: z.string().nullish(),
  quotedAmount: money.nullish(),
});
type Session = {
  access: string;
  refresh: string;
  expires: number;
  end: number;
};
export type Portfolio = {
  balances: Array<z.infer<typeof balance>>;
  currencies: Array<z.infer<typeof asset>>;
  eur?: string | null;
  usd?: string | null;
  ratesAt?: string | null;
  saved: number;
};
export type Activity = z.infer<typeof activity>;
type State = {
  owner: string;
  deviceId: string;
  session?: Session;
  linked?: boolean;
  portfolio?: Portfolio;
  history?: Activity[];
  historyAt?: number;
  outcome?: string;
};
export type Review = {
  title: string;
  lines: Array<[string, string]>;
  confirm: string;
  withdrawal?: boolean;
};
type Attempt = {
  review: Review;
  path: string;
  body: Fields;
  status: number;
  expires: number;
  email?: string;
  conversationId?: string;
  receipt?: boolean;
};
let attempt: Attempt | undefined;
let held = false;
let challenge: string | undefined;
class HttpError extends Error {
  constructor(readonly status: number) {
    super('Wallet service returned HTTP ' + status);
  }
}
async function request(
  url: URL,
  method = 'GET',
  fields?: Fields | { acis: string[] },
  authorization?: string
) {
  const local = url.origin === new URL(directory).origin;
  const proxy = window.SignalContext.config.walletProxy;
  const response = await fetch(url, {
    method,
    redirect: 'error',
    size: 2 * 1024 * 1024,
    signal: AbortSignal.timeout(20000),
    agent: local
      ? directoryAgent
      : proxy
        ? new HttpsProxyAgent(proxy)
        : undefined,
    headers: {
      Accept: 'application/json',
      ...(authorization && { Authorization: authorization }),
      ...(fields && { 'Content-Type': 'application/json' }),
    },
    body: fields ? JSON.stringify(fields) : undefined,
  });
  if (!response.ok) throw new HttpError(response.status);
  const raw = await response.text();
  return {
    status: response.status,
    data: raw ? (JSON.parse(raw) as unknown) : undefined,
  };
}
function endpoint(path: string, query?: Fields) {
  const url = new URL(path, host);
  for (const [key, value] of Object.entries(query ?? {}))
    url.searchParams.set(key, String(value));
  return url;
}
function owner() {
  if (!walletEnabled()) throw Error('Wallet requires LetKnow staging.');
  return itemStorage.user.getCheckedAci();
}
async function save(state: State) {
  if (owner() !== state.owner) throw Error('The linked account changed.');
  await DataWriter.createOrUpdateItem({
    id: 'letknowWallet',
    value: JSON.stringify(state),
  });
}
export async function withWallet<T>(
  fn: (wallet: Wallet) => Promise<T>
): Promise<T> {
  if (held) throw Error('Another wallet action is in progress.');
  held = true;
  try {
    const aci = owner();
    const raw = (await DataReader.getItemById('letknowWallet'))?.value;
    let state: State | undefined =
      typeof raw === 'string' ? JSON.parse(raw) : undefined;
    if (state?.owner !== aci) {
      attempt = undefined;
      challenge = undefined;
      state = { owner: aci, deviceId: crypto.randomUUID() };
      await save(state);
    }
    return await fn(new Wallet(state));
  } finally {
    held = false;
  }
}
const decimalAmount = /^\d{1,40}(\.\d{1,18})?$/;
function scaled(value: string) {
  if (!decimalAmount.test(value)) throw Error('Invalid monetary amount.');
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole + frac.padEnd(18, '0'));
}
export function exceedsWalletBalance(amount: string, balance?: string) {
  return (
    balance !== undefined &&
    decimalAmount.test(balance) &&
    decimalAmount.test(amount) &&
    scaled(amount) > scaled(balance)
  );
}
function withdrawalTotal(amount: string, fee: string, networkFee: string) {
  const digits = (scaled(amount) + scaled(fee) + scaled(networkFee))
    .toString()
    .padStart(19, '0');
  return (digits.slice(0, -18) + '.' + digits.slice(-18))
    .replace(/0+$/, '')
    .replace(/\.$/, '');
}
export function balanceShare(value: string, percent: number) {
  const n = ((scaled(value) * BigInt(percent)) / 100n)
    .toString()
    .padStart(19, '0');
  return (n.slice(0, -18) + '.' + n.slice(-18))
    .replace(/0+$/, '')
    .replace(/\.$/, '');
}
// Convert against the same balance report displayed to the user.
export function convertSendAmount(
  amount: string,
  units: string,
  reported: string,
  fiatInput: boolean,
  fiatAsset: boolean
) {
  if (![amount, units, reported].every(s => /^\d{1,40}(\.\d{1,18})?$/.test(s)))
    return undefined;
  const base = scaled(units),
    fiat = scaled(reported);
  if (!base || !fiat) return undefined;
  const places = fiatInput && !fiatAsset ? 8 : 2;
  const denominator = (fiatInput ? fiat : base) * 10n ** BigInt(18 - places);
  const numerator = scaled(amount) * (fiatInput ? base : fiat);
  const digits = (
    (numerator + (fiatInput ? 0n : denominator / 2n)) /
    denominator
  )
    .toString()
    .padStart(places + 1, '0');
  return digits.slice(0, -places) + '.' + digits.slice(-places);
}
function positive(value: string) {
  if (scaled(value) === 0n) throw Error('Enter an amount above zero.');
}
function check(ok: boolean) {
  if (!ok) throw Error('The quote changed or is invalid. Request a new quote.');
}
async function directoryCall(
  path: string,
  fields: Fields | { acis: string[] }
) {
  const auth = await getWalletCredential();
  return (await request(new URL(directory + path), 'POST', fields, auth)).data;
}
const tuple = (key: string, value: string): [string, string] => [key, value];
export class Wallet {
  constructor(private readonly state: State) {}
  view() {
    const { linked, portfolio, history, historyAt, outcome, session } =
      this.state;
    return {
      linked,
      portfolio,
      history,
      historyAt,
      outcome,
      signedIn: Boolean(session),
      challenge: Boolean(challenge),
    };
  }
  private async accept(data: unknown) {
    const token = z
      .object({
        data: z.object({
          accessToken: z.string().min(1),
          refreshToken: z.string().min(1),
          expiresIn: z.number(),
          refreshExpiresIn: z.number(),
          sessionExpiresAt: z.string(),
        }),
      })
      .parse(data).data;
    this.state.session = {
      access: token.accessToken,
      refresh: token.refreshToken,
      expires: Date.now() + 1000 * token.expiresIn,
      end: Math.min(
        Date.parse(token.sessionExpiresAt),
        Date.now() + 1000 * token.refreshExpiresIn
      ),
    };
    await save(this.state);
  }
  cancelSignIn() {
    challenge = undefined;
  }
  async login(email: string, password: string, code: string) {
    if (this.state.session || this.state.outcome)
      throw Error('Check your current wallet first.');
    const verifying = Boolean(challenge);
    const reply = await (
      challenge
        ? request(endpoint('2fa/verify'), 'POST', {
            challengeId: challenge,
            code,
          })
        : request(endpoint('login'), 'POST', {
            email: email.trim(),
            password,
            deviceName: 'LetKnow Desktop Staging',
            deviceId: this.state.deviceId,
          })
    ).catch((error: unknown) => {
      if (error instanceof HttpError) {
        if (error.status === 401)
          throw Error(
            verifying
              ? 'Check the authenticator code and try again.'
              : 'Check your email address and password and try again.'
          );
        if (error.status === 429)
          throw Error('Too many attempts. Wait a moment and try again.');
      }
      if (!(error instanceof HttpError))
        throw Error(
          'Could not reach LetKnow Pay. Check your connection and try again.'
        );
      throw error;
    });
    if (reply.status === 202) {
      challenge = z
        .object({ data: z.object({ challengeId: z.string() }) })
        .parse(reply.data).data.challengeId;
      return;
    }
    check(reply.status === 200);
    challenge = undefined;
    await this.accept(reply.data);
  }
  private async token(force = false) {
    const s = this.state.session;
    if (!s || !(s.end > Date.now())) {
      await this.clear();
      throw Error('Sign in to your wallet.');
    }
    if (force || s.expires <= Date.now() + 5000) {
      try {
        await this.accept(
          (
            await request(endpoint('refresh'), 'POST', {
              refreshToken: s.refresh,
            })
          ).data
        );
      } catch (error) {
        if (error instanceof HttpError && [401, 403].includes(error.status))
          await this.clear();
        throw error;
      }
    }
    return this.state.session!.access;
  }
  private async read(path: string, query?: Fields, fields?: Fields) {
    const get = async (refresh: boolean) =>
      request(
        endpoint(path, query),
        fields ? 'POST' : 'GET',
        fields,
        'Bearer ' + (await this.token(refresh))
      );
    try {
      return (await get(false)).data;
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 401)) throw error;
      return (await get(true)).data;
    }
  }
  async link() {
    await directoryCall('', { accessToken: await this.token() });
    this.state.linked = true;
    await save(this.state);
  }
  private async clear() {
    const { owner: account, deviceId, outcome } = this.state;
    for (const key of [
      'session',
      'linked',
      'portfolio',
      'history',
      'historyAt',
    ] as const)
      delete this.state[key];
    attempt = undefined;
    challenge = undefined;
    await save({ ...this.state, owner: account, deviceId, outcome });
  }
  async logout() {
    const token = this.state.session?.refresh;
    await this.clear();
    if (token)
      await request(endpoint('logout'), 'POST', { refreshToken: token });
  }
  async refreshPortfolio() {
    const report = z
      .object({
        balances: balance.array(),
        total_balance_eur: money.nullish(),
        total_balance_usd: money.nullish(),
        rates_updated_at: money.nullish(),
      })
      .parse(await this.read('v2/merchant/get-balances'));
    const currencies = asset.array().parse(await this.read('currencies/list'));
    this.state.portfolio = {
      balances: report.balances,
      currencies,
      eur: report.total_balance_eur,
      usd: report.total_balance_usd,
      ratesAt: report.rates_updated_at,
      saved: Date.now(),
    };
    await save(this.state);
  }
  async activityPage(page: number, days: number) {
    const now = Math.floor(Date.now() / 1000);
    return z
      .object({ data: activity.array(), hasMorePages: z.boolean() })
      .parse(
        await this.read('activities/list', {
          dateFrom: now - days * 86400,
          dateTo: now,
          page,
          perPage: 50,
        })
      );
  }
  async activity(page = 1) {
    const result = await this.activityPage(page, 30);
    this.state.history = [
      ...new Map(
        [...(page === 1 ? [] : (this.state.history ?? [])), ...result.data].map(
          row => [row.operationId, row]
        )
      ).values(),
    ].slice(0, 150);
    this.state.historyAt = Date.now();
    await save(this.state);
    return result.hasMorePages && this.state.history.length < 150;
  }
  async shops() {
    return z
      .array(z.object({ name: z.string() }))
      .parse(await this.read('merchant/get-stores-minimal'))
      .map(x => x.name);
  }
  async cryptoDeposit(currency: string) {
    const row = z
      .object({
        currency: z.string(),
        network: z.string().nullish(),
        address: z.string().min(1),
        qrCodeSvgBase64: z.string().max(2000000),
        address2: z.string().nullish(),
        destinationTag: money.nullish(),
      })
      .parse(
        await this.read('merchant/get-crypto-deposit-address', { currency })
      );
    check(row.currency === currency);
    return row;
  }
  async banks(currencyCode: string) {
    const result = z
      .object({
        banks: z.array(
          z.object({
            id: z.number(),
            currencyCode: z.string(),
            bankName: z.string(),
            iban: z.string().nullish(),
            swift: z.string().nullish(),
            beneficiaryName: z.string().nullish(),
            beneficiaryAddress: z.string().nullish(),
            bankAddress: z.string().nullish(),
            bankCountry: z.string().nullish(),
            mode: z.string().nullish(),
            intermediaryBankName: z.string().nullish(),
            intermediaryBankRoutingCode: z.string().nullish(),
          })
        ),
        referenceNumber: z.string().nullish(),
      })
      .parse(await this.read('merchant/get-user-banks', { currencyCode }));
    return {
      ...result,
      banks: result.banks.filter(b => b.currencyCode === currencyCode),
    };
  }
  private review(a: Omit<Attempt, 'expires'>) {
    if (this.state.outcome)
      throw Error('Check the previous transaction first.');
    attempt = {
      ...a,
      expires: a.status === 201 ? Infinity : performance.now() + 60000,
    };
    return a.review;
  }
  async fiatDeposit(currency: string, bankId: number, amount: string) {
    positive(amount);
    const bankData = await this.banks(currency);
    const bank = bankData.banks.find(b => b.id === bankId);
    if (!bank) throw Error('Select a settlement account.');
    const quote = z
      .object({
        currencyCode: z.string(),
        netAmount: money,
        fee: money,
        amount: money,
      })
      .parse(
        await this.read('merchant/get-estimate-deposit-fee', { bankId, amount })
      );
    check(
      quote.currencyCode === currency &&
        scaled(quote.netAmount) === scaled(amount) &&
        scaled(quote.amount) === scaled(amount) + scaled(quote.fee)
    );
    const labels = {
      iban: 'Account number',
      swift: 'BIC',
      beneficiaryName: 'Beneficiary',
      beneficiaryAddress: 'Beneficiary address',
      bankName: 'Bank',
      bankAddress: 'Bank address',
      bankCountry: 'Bank country',
      mode: 'Transfer method',
      intermediaryBankName: 'Intermediary bank',
      intermediaryBankRoutingCode: 'Routing code',
    } as const;
    const details = Object.entries(labels).flatMap(([k, label]) => {
      const v = bank[k as keyof typeof labels];
      return v ? [tuple(label, v)] : [];
    });
    return this.review({
      path: 'merchant/create-deposit-intention',
      status: 201,
      body: { bankId, amount },
      review: {
        title: 'Bank transfer instructions',
        confirm: 'I sent the bank transfer',
        lines: [
          ...details,
          tuple('Reference', bankData.referenceNumber ?? ''),
          tuple('Fee', quote.fee + ' ' + currency),
          tuple('Transfer total', quote.amount + ' ' + currency),
        ],
      },
    });
  }
  private async contactEmail(id: string) {
    const c = window.ConversationController.get(id);
    const aci = c?.getAci();
    if (
      !c ||
      !aci ||
      c.get('type') !== 'private' ||
      c.isBlocked() ||
      aci === owner()
    )
      throw Error('Choose a linked direct chat.');
    return z
      .object({ email: z.email() })
      .parse(await directoryCall('/recipient', { aci })).email;
  }
  async contacts() {
    const items = window.ConversationController.getAll().filter(
      c =>
        c.get('type') === 'private' &&
        !c.isBlocked() &&
        c.getAci() &&
        c.getAci() !== owner()
    );
    const matched = new Set<string>();
    for (let i = 0; i < items.length; i += 50) {
      const batch = items.slice(i, i + 50);
      const reply = z.object({ acis: z.array(z.string()) }).parse(
        await directoryCall('/contacts', {
          acis: batch.map(c => c.getAci()!),
        })
      );
      for (const aci of reply.acis) matched.add(aci);
    }
    return items
      .filter(c => matched.has(c.getAci()!))
      .map(c => ({ id: c.id, name: c.getTitle() }));
  }
  async transfer(
    currency: string,
    amount: string,
    email: string,
    conversationId?: string,
    receipt = false
  ) {
    positive(amount);
    const dest = conversationId
      ? await this.contactEmail(conversationId)
      : z.email().parse(email.trim());
    const holder = z
      .object({ firstName: z.string(), lastName: z.string() })
      .parse(
        await this.read('merchant/internal-transfer/check-recipient', {
          email: dest,
        })
      );
    const terms = z
      .object({
        currencyCode: z.string(),
        amount: money,
        totalFeeAmount: money,
        amountWithFee: money,
      })
      .parse(
        await this.read('merchant/internal-transfer/estimate', undefined, {
          currencyCode: currency,
          amount,
        })
      );
    check(
      terms.currencyCode === currency &&
        scaled(terms.amount) === scaled(amount) &&
        scaled(terms.amountWithFee) ===
          scaled(amount) + scaled(terms.totalFeeAmount)
    );
    const review = {
      title: 'Review transfer',
      confirm: 'Send money',
      lines: [
        tuple('Recipient', holder.firstName + ' ' + holder.lastName),
        tuple('Email', dest),
        tuple('Amount', amount + ' ' + currency),
        tuple('Fee', terms.totalFeeAmount + ' ' + currency),
        tuple('Total', terms.amountWithFee + ' ' + currency),
      ],
    };
    return this.review({
      path: 'merchant/internal-transfer/execute',
      body: { email: dest, currencyCode: currency, amount },
      email: dest,
      conversationId,
      status: 204,
      review,
      receipt,
    });
  }
  async pairs() {
    const config = z
      .object({
        items: z.array(z.object({ key: z.string(), value: z.unknown() })),
      })
      .parse(
        await this.read('global-configuration/get-public-config-items', {
          key: 'public_exchange_pairs',
        })
      );
    const list = z
      .array(
        z.object({
          baseCurrency: z.string(),
          quotedCurrency: z.string(),
          buyEnabled: z.boolean(),
          sellEnabled: z.boolean(),
        })
      )
      .parse(
        config.items.find(i => i.key === 'public_exchange_pairs')?.value ?? []
      );
    return list.flatMap(p => [
      ...(p.buyEnabled
        ? [{ from: p.quotedCurrency, to: p.baseCurrency, buy: true }]
        : []),
      ...(p.sellEnabled
        ? [{ from: p.baseCurrency, to: p.quotedCurrency, buy: false }]
        : []),
    ]);
  }
  async estimateExchange(from: string, to: string, amount: string) {
    positive(amount);
    const pair = (await this.pairs()).find(p => p.from === from && p.to === to);
    if (!pair) throw Error('Choose a supported exchange pair.');
    const body = {
      baseCurrency: pair.buy ? to : from,
      quotedCurrency: pair.buy ? from : to,
      amount,
      operationType: pair.buy ? 'buy' : 'sell',
      estimateType: pair.buy ? 'from-quoted' : 'from-base',
    };
    const q = z
      .object({
        baseCurrency: z.string(),
        quotedCurrency: z.string(),
        baseAmount: money,
        quotedAmount: money,
        baseNetAmount: money,
        quotedNetAmount: money,
        processingFeeAmount: money,
        processingFeeCurrency: z.string(),
        rate: money,
      })
      .parse(await this.read('merchant/exchange/calculate', body));
    check(
      q.baseCurrency === body.baseCurrency &&
        q.quotedCurrency === body.quotedCurrency &&
        scaled(pair.buy ? q.quotedAmount : q.baseAmount) === scaled(amount) &&
        q.processingFeeCurrency === body.quotedCurrency
    );
    const receive = pair.buy ? q.baseNetAmount : q.quotedNetAmount;
    positive(receive);
    scaled(q.processingFeeAmount);
    return {
      body,
      receive,
      rate: q.rate,
      fee: q.processingFeeAmount,
      feeCurrency: q.processingFeeCurrency,
    };
  }
  async exchange(from: string, to: string, amount: string) {
    const { body, receive, rate, fee, feeCurrency } =
      await this.estimateExchange(from, to, amount);
    return this.review({
      review: {
        title: 'Review exchange',
        confirm: 'Exchange',
        lines: [
          tuple('Pay', amount + ' ' + from),
          tuple('Receive', receive + ' ' + to),
          tuple(
            'Rate',
            rate + ' ' + body.quotedCurrency + ' per ' + body.baseCurrency
          ),
          tuple('Fee', fee + ' ' + feeCurrency),
        ],
      },
      body,
      status: 200,
      path: 'merchant/exchange/execute',
    });
  }
  async estimateWithdrawal(
    currency: string,
    fiat: string,
    amount: string,
    fiatInput: boolean
  ) {
    positive(amount);
    const estimate = z
      .object({
        cryptoCurrency: z.string(),
        fiatCurrency: z.string(),
        cryptoAmount: money,
        fiatAmount: money,
        fee: money,
        networkFee: money,
      })
      .parse(
        await this.read('merchant/crypto-withdraw/estimate', undefined, {
          cryptoCurrency: currency,
          fiatCurrency: fiat,
          convertDirection: fiatInput ? 2 : 1,
          [fiatInput ? 'fiatAmount' : 'cryptoAmount']: amount,
        })
      );
    check(
      estimate.cryptoCurrency === currency &&
        estimate.fiatCurrency === fiat &&
        scaled(fiatInput ? estimate.fiatAmount : estimate.cryptoAmount) ===
          scaled(amount)
    );
    positive(estimate.cryptoAmount);
    return {
      ...estimate,
      total: withdrawalTotal(
        estimate.cryptoAmount,
        estimate.fee,
        estimate.networkFee
      ),
    };
  }
  async withdrawalPolicy() {
    const cfg = z
      .object({
        LEGAL_LINKS: z.array(z.object({ key: z.string(), url: z.string() })),
      })
      .parse((await request(endpoint('configs/list'))).data);
    const terms = cfg.LEGAL_LINKS.find(
      x => x.key === 'TERMS_AND_CONDITIONS'
    )?.url;
    if (!terms || new URL(terms).protocol !== 'https:')
      throw Error('Withdrawal terms unavailable.');
    return terms;
  }
  async withdraw(
    currency: string,
    fiat: string,
    amount: string,
    address: string,
    tag: string,
    comment: string,
    agree: boolean
  ) {
    positive(amount);
    check(agree && Boolean(address.trim()));
    const body = {
      cryptoCurrency: currency,
      fiatCurrency: fiat,
      cryptoAmount: amount,
      withdrawAddress: address,
      ...(tag && { withdrawDestinationTag: tag }),
    };
    const q = z
      .object({
        cryptoCurrency: z.string(),
        fiatCurrency: z.string(),
        cryptoAmount: money,
        fiatAmount: money,
        fee: money,
        networkFee: money,
      })
      .parse(
        await this.read('merchant/crypto-withdraw/validate', undefined, {
          ...body,
          agreeTC: true,
          convertDirection: 1,
        })
      );
    check(
      q.cryptoCurrency === currency &&
        q.fiatCurrency === fiat &&
        scaled(q.cryptoAmount) === scaled(amount)
    );
    return this.review({
      body: { ...body, ...(comment && { comment }) },
      status: 200,
      path: 'merchant/crypto-withdraw',
      review: {
        title: 'Review withdrawal',
        confirm: 'Withdraw',
        withdrawal: true,
        lines: [
          tuple('Address', address),
          tuple('Tag', tag),
          tuple('Amount', amount + ' ' + currency),
          tuple('Fiat estimate', q.fiatAmount + ' ' + fiat),
          tuple('Fee', q.fee),
          tuple('Network fee', q.networkFee),
          tuple(
            'Total',
            withdrawalTotal(amount, q.fee, q.networkFee) + ' ' + currency
          ),
        ],
      },
    });
  }
  async requestCode(review: Review) {
    check(
      attempt?.review === review &&
        Boolean(review.withdrawal) &&
        performance.now() < attempt!.expires
    );
    await request(
      endpoint('merchant/crypto-withdraw/send-otp'),
      'POST',
      {},
      'Bearer ' + (await this.token())
    );
  }
  async confirm(review: Review, code: string, otp: string) {
    const a = attempt;
    check(Boolean(a && a.review === review && !this.state.outcome));
    if (!a) throw Error('Review again.');
    if (a.conversationId)
      check((await this.contactEmail(a.conversationId)) === a.email);
    const auth = await this.token();
    check(performance.now() < a.expires);
    if (review.withdrawal && !code.trim())
      throw Error('Enter the verification code.');
    attempt = undefined;
    this.state.outcome =
      'Result unknown. Check wallet activity before another submission.';
    await save(this.state);
    if (owner() !== this.state.owner)
      throw Error('The linked account changed.');
    const fields = review.withdrawal
      ? { ...a.body, code, ...(otp && { otp }) }
      : a.body;
    const reply = await request(
      endpoint(a.path),
      'POST',
      fields,
      'Bearer ' + auth
    );
    check(reply.status === a.status);
    this.state.outcome = 'The wallet accepted the request.';
    await save(this.state);
    if (a.conversationId && a.receipt) {
      await window.ConversationController.get(
        a.conversationId
      )?.enqueueMessageForSend(
        {
          body:
            'Sent ' +
            a.body.amount +
            ' ' +
            a.body.currencyCode +
            ' with LetKnow Pay.',
          attachments: [],
        },
        { dontClearDraft: true }
      );
    }
  }
  async acknowledge() {
    delete this.state.outcome;
    await save(this.state);
  }
}
