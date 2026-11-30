// SPDX-License-Identifier: AGPL-3.0-only
import { isLetKnow } from './isLetKnow.dom.ts';
import fetch from 'node-fetch';
import { isIP } from 'node:net';
import {
  exportFormats,
  invoiceOrder,
  receiptSections,
  shopDetail,
  shopSummary,
  validInvoiceAmount,
} from './merchant.std.ts';
import type {
  ActivityQuery,
  ExportFormat,
  Invoice,
  ShopSettings,
} from './merchant.std.ts';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { z } from 'zod';
import { DataReader, DataWriter } from '../sql/Client.preload.ts';
import { itemStorage } from '../textsecure/Storage.preload.ts';
import { isDone as isRegistrationDone } from '../util/registration.preload.ts';
import { HTTPError } from '../types/HTTPError.std.ts';
import { getWalletCredential } from '../textsecure/WebAPI.preload.ts';

const walletOrigin = 'https://wallet.stage.letknow.info';
const host = walletOrigin + '/v1/wallet/';
const directory = walletOrigin + '/v1/wallet-link';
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
  merchantApproval: z
    .object({
      currentCount: z.number(),
      requiredCount: z.number(),
      isApprovedByCurrentUser: z.boolean(),
    })
    .nullish(),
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
  linkedDirectory?: string;
  portfolio?: Portfolio;
  history?: Activity[];
  historyAt?: number;
  invoices?: Invoice[];
  outcome?: string;
};
export type Review = {
  title: string;
  lines: Array<[string, string]>;
  confirm: string;
  withdrawal?: boolean;
  emailOtpRequired?: boolean;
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
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly reason?: string
  ) {
    super('Wallet service returned HTTP ' + status);
  }
}
async function fetchWallet(
  url: URL,
  method = 'GET',
  fields?: Record<string, unknown>,
  authorization?: string,
  accept = 'application/json'
) {
  if (url.origin !== walletOrigin) throw Error('Unexpected wallet endpoint.');
  const proxy = window.SignalContext.config.walletProxy;
  const response = await fetch(url, {
    method,
    redirect: 'error',
    size: (accept === 'application/json' ? 2 : 64) * 1024 * 1024,
    signal: AbortSignal.timeout(20000),
    agent: proxy ? new HttpsProxyAgent(proxy) : undefined,
    headers: {
      Accept: accept,
      ...(authorization && { Authorization: authorization }),
      ...(fields && { 'Content-Type': 'application/json' }),
    },
    body: fields ? JSON.stringify(fields) : undefined,
  });
  if (!response.ok) {
    let reason: string | undefined;
    if (url.pathname === '/v1/invoices' && response.status === 400) {
      const body = await response.json().catch(() => undefined);
      reason = z.object({ error: z.string() }).safeParse(body).data?.error;
    }
    throw new HttpError(response.status, reason);
  }
  return response;
}
async function request(
  url: URL,
  method = 'GET',
  fields?: Record<string, unknown>,
  authorization?: string
) {
  const response = await fetchWallet(url, method, fields, authorization);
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
  if (!isLetKnow()) throw Error('Wallet requires LetKnow staging.');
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
export class WalletDeviceLinkError extends Error {
  constructor() {
    super('Open Chats and relink this device to use wallet contacts.');
  }
}

function requireLinkedDevice() {
  if (!isRegistrationDone()) throw new WalletDeviceLinkError();
}

async function directoryCall(
  path: string,
  fields: Fields | { acis: string[] }
) {
  requireLinkedDevice();
  const auth = await getWalletCredential().catch((error: unknown) => {
    if (error instanceof HTTPError && error.code === 401) {
      throw new WalletDeviceLinkError();
    }
    throw error;
  });
  return (await request(new URL(directory + path), 'POST', fields, auth)).data;
}
const tuple = (key: string, value: string): [string, string] => [key, value];
export class Wallet {
  constructor(private readonly state: State) {}
  view() {
    const { linkedDirectory, portfolio, history, historyAt, outcome, session } =
      this.state;
    return {
      linked: linkedDirectory === walletOrigin,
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
        ? request(endpoint('login/verify'), 'POST', {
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
            await request(endpoint('session/refresh'), 'POST', {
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
  async authenticatorSetupKey(): Promise<string | null> {
    const { settings } = z
      .object({
        settings: z.object({ twoFaIsActive: z.boolean() }),
      })
      .parse(await this.read('account'));
    if (settings.twoFaIsActive) return null;
    return z
      .object({ secret: z.string().trim().min(1) })
      .parse(await this.read('account/authenticator')).secret;
  }

  async enableAuthenticator(password: string, code: string) {
    if (!password || !/^\d{6}$/.test(code))
      throw Error('Enter your wallet password and six-digit code.');
    try {
      const response = await request(
        endpoint('account/authenticator'),
        'POST',
        { password, code },
        'Bearer ' + (await this.token())
      );
      if (response.status !== 204) throw Error('Unexpected response.');
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) return;
      if (error instanceof HttpError && error.status === 422)
        throw Error('Check your wallet password and authenticator code.');
      throw Error(
        'Reopen these settings to check whether the authenticator was enabled.'
      );
    }
  }

  async link() {
    await directoryCall('', { accessToken: await this.token() });
    this.state.linkedDirectory = walletOrigin;
    await save(this.state);
  }
  private async clear() {
    const { owner: account, deviceId, outcome } = this.state;
    for (const key of [
      'session',
      'linkedDirectory',
      'portfolio',
      'history',
      'historyAt',
      'invoices',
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
      .parse(await this.read('balances'));
    const currencies = asset.array().parse(await this.read('currencies'));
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
    return this.merchantActivity(
      { dateFrom: now - days * 86400, dateTo: now },
      page,
      false,
      false
    );
  }
  async activity(page = 1) {
    const now = Math.floor(Date.now() / 1000);
    const result = await this.merchantActivity(
      { dateFrom: now - 30 * 86400, dateTo: now },
      page,
      false,
      true
    );
    return result.hasMorePages && (this.state.history?.length ?? 0) < 150;
  }
  async merchantActivity(
    query: ActivityQuery,
    page: number,
    pending: boolean,
    cache: boolean
  ) {
    const params = { page, perPage: 50 };
    const raw = pending
      ? await this.read('activity/pending', params)
      : await this.read('activity', { ...query, ...params });
    const result = z
      .object({ data: activity.array(), hasMorePages: z.boolean() })
      .parse(raw);
    if (cache && !pending && (!query.types || result.data.length)) {
      const saved = this.state.history ?? [];
      const oldest = Math.min(...result.data.map(item => item.createdAt));
      const previous =
        page !== 1 || query.types
          ? saved
          : result.hasMorePages
            ? saved.filter(item => item.createdAt < oldest)
            : [];
      this.state.history = [
        ...new Map(
          [...previous, ...result.data].map(item => [item.operationId, item])
        ).values(),
      ]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 150);
      this.state.historyAt = Date.now();
      await save(this.state);
    }
    return result;
  }
  async pendingCount() {
    return z
      .object({ count: z.number() })
      .parse(await this.read('activity/pending/count')).count;
  }
  async receipt(id: string) {
    return receiptSections(
      await this.read('activity/detail', { operationId: id })
    );
  }
  async exportActivity(query: ActivityQuery, format: ExportFormat) {
    const { route, mime } = exportFormats[format];
    const load = async (force: boolean) =>
      fetchWallet(
        endpoint('activity/export/' + route),
        'POST',
        query,
        'Bearer ' + (await this.token(force)),
        mime
      );
    let response;
    try {
      response = await load(false);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 401)) throw e;
      response = await load(true);
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  async shops(page: number, search: string) {
    return z.object({ items: shopSummary.array(), lastPage: z.number() }).parse(
      await this.read('shops', {
        page,
        perPage: 25,
        searchQuery: search,
      })
    );
  }
  async shopSettings(id: number) {
    return shopDetail.parse(await this.read('shops/detail', { id }));
  }
  async saveShop(id: number | undefined, settings: ShopSettings) {
    const { name, callback, withdrawal, ips, active } = settings;
    const addresses = ips.trim() ? ips.split(',').map(a => a.trim()) : [];
    if (!name.trim() || name.trim().length > 255)
      throw Error('Enter a shop name of up to 255 characters.');
    for (const value of [
      callback,
      ...(withdrawal.trim() ? [withdrawal] : []),
    ]) {
      if (
        !URL.canParse(value) ||
        !['https:', 'http:'].includes(new URL(value).protocol)
      )
        throw Error('Enter a valid HTTP or HTTPS callback URL.');
    }
    if (addresses.length > 20 || addresses.some(a => !isIP(a)))
      throw Error('Enter up to 20 valid IP addresses.');
    const token = await this.token();
    try {
      const response = await fetchWallet(
        endpoint(id == null ? 'shops' : 'shops/update'),
        'POST',
        {
          ...(id != null && { id }),
          name: name.trim(),
          callback_url: callback.trim(),
          callback_url_withdraw: withdrawal.trim() || null,
          ips: addresses.join(','),
          status: active,
        },
        'Bearer ' + token
      );
      if (response.status !== (id == null ? 201 : 200)) throw Error();
    } catch (e) {
      if (e instanceof HttpError && e.status < 500)
        throw Error(
          e.status === 422
            ? 'Check the shop name, callback URLs and IP addresses.'
            : 'Your account could not save this shop.'
        );
      throw Error(
        'Check the shop list before saving again. The service did not confirm the change.'
      );
    }
  }
  async invoices(page: number) {
    const result = z
      .object({ items: invoiceOrder.array(), lastPage: z.number() })
      .parse(
        await this.read('invoice-orders', {
          page,
          perPage: 25,
          dateFrom: 1,
          orderBy: 'created',
          orderByDirection: 'desc',
        })
      );
    const local = new Map(this.state.invoices?.map(link => [link.url, link]));
    return {
      lastPage: result.lastPage,
      items: result.items.map((row): Invoice => {
        const url = new URL(row.order_id, 'https://payment.letknow.com/').href;
        return {
          url,
          expiresAt: (row.createdAt + 7200) * 1000,
          amount: row.order_amount,
          currency: row.order_currency_code,
          attempt: row.store_operation_id || row.order_id,
          shopName: row.shop_name || local.get(url)?.shopName || '',
          customer: row.customer_id || local.get(url)?.customer || '',
          step: row.step,
          stepLabel: row.step_label ?? '',
        };
      }),
    };
  }
  async createInvoice(
    storeId: number,
    shopName: string,
    attemptId: string,
    amount: string,
    currency: string,
    customer: string
  ): Promise<Invoice> {
    if (
      !validInvoiceAmount(amount, currency) ||
      !customer.trim() ||
      customer.trim().length > 199
    )
      throw Error('Check the amount and customer reference.');
    const token = await this.token();
    try {
      const reply = await request(
        new URL('/v1/invoices', directory),
        'POST',
        {
          storeId,
          attempt: attemptId,
          amount,
          currency,
          customerId: customer.trim(),
        },
        'Bearer ' + token
      );
      if (reply.status !== 200) throw Error();
      const result = z
        .object({ orderUrl: z.string(), expiresAt: z.number().positive() })
        .parse(reply.data);
      const url = new URL(result.orderUrl);
      if (url.protocol !== 'https:' || url.username || url.password)
        throw Error();
      const link = {
        url: url.href,
        expiresAt: result.expiresAt,
        amount,
        currency,
        attempt: attemptId,
        shopName,
        customer: customer.trim(),
        step: 'new',
        stepLabel: '',
      };
      this.state.invoices = [
        link,
        ...(this.state.invoices ?? []).filter(
          item => item.attempt !== attemptId
        ),
      ];
      await save(this.state);
      return link;
    } catch (e) {
      const reasons: Record<string, string> = {
        shop_ip_denied:
          "This shop does not allow the payment service's IP address.",
        merchant_api_disabled: 'API access is disabled for this merchant.',
        business_account_required:
          'This shop needs a business account to create payment links.',
        currency_unavailable: 'Choose another currency.',
        shop_signature_rejected:
          'The provider rejected the shop signature. Check the shop settings.',
      };
      const statuses: Record<number, string> = {
        400: 'Check the amount and payment page settings.',
        422: 'Check the amount and payment page settings.',
        401: 'Sign in again to create a payment link.',
        403: 'Check your shop access and payment page settings.',
        404: 'Check your shop access and payment page settings.',
        409: 'Check your payment orders before creating another link.',
        429: 'Too many requests. Try again later.',
      };
      throw Error(
        (e instanceof HttpError &&
          (reasons[e.reason ?? ''] ?? statuses[e.status])) ||
          'Could not confirm the payment link. Retry with the same details.'
      );
    }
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
      .parse(await this.read('deposits/address', { currency }));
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
      .parse(await this.read('deposits/banks', { currencyCode }));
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
      .parse(await this.read('deposits/fee', { bankId, amount }));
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
      path: 'deposits',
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
    requireLinkedDevice();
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
        await this.read('transfers/recipient', {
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
        await this.read('transfers/estimate', undefined, {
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
      path: 'transfers',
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
        await this.read('exchange/config', {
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
      .parse(await this.read('exchange/quote', body));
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
      path: 'exchange',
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
        await this.read('withdrawals/estimate', undefined, {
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
      .parse((await request(endpoint('config'))).data);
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
    const { settings } = z
      .object({
        settings: z.object({ notificationEmail: z.string().nullish() }),
      })
      .parse(await this.read('account'));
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
        await this.read('withdrawals/validate', undefined, {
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
      path: 'withdrawals',
      review: {
        title: 'Review withdrawal',
        confirm: 'Withdraw',
        withdrawal: true,
        emailOtpRequired: settings.notificationEmail != null,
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
        Boolean(review.emailOtpRequired) &&
        performance.now() < attempt!.expires
    );
    await request(
      endpoint('withdrawals/otp'),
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
    if (review.withdrawal && !/^\d{6}$/.test(code))
      throw Error('Enter the six-digit authenticator code.');
    if (review.emailOtpRequired && !/^\d{6}$/.test(otp))
      throw Error('Enter the six-digit email code.');
    attempt = undefined;
    this.state.outcome =
      'Result unknown. Check wallet activity before another submission.';
    await save(this.state);
    if (owner() !== this.state.owner)
      throw Error('The linked account changed.');
    const fields = review.withdrawal
      ? { ...a.body, code, ...(review.emailOtpRequired && { otp }) }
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
