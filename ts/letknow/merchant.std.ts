// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';

const shopStatus = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform(Boolean);
export const shopSummary = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  shop_id: z.string(),
  status: shopStatus,
});
export const shopDetail = z.object({
  name: z.string(),
  callbackUrl: z.string(),
  callbackUrlWithdraw: z.string().nullish(),
  ips: z.string(),
  status: shopStatus,
  shopKey: z.string(),
});
export type ShopSettings = {
  name: string;
  callback: string;
  withdrawal: string;
  ips: string;
  active: boolean;
};
export const invoiceOrder = z.object({
  order_id: z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i),
  createdAt: z.number(),
  order_amount: z.union([z.number(), z.string()]).transform(String),
  order_currency_code: z.string(),
  store_operation_id: z.string().nullish(),
  shop_name: z.string().nullish(),
  customer_id: z.string().nullish(),
  step: z.string(),
  step_label: z.string().nullish(),
});
export type Invoice = {
  url: string;
  expiresAt: number;
  amount: string;
  currency: string;
  attempt: string;
  shopName: string;
  customer: string;
  step: string;
  stepLabel: string;
};
export function validInvoiceAmount(amount: string, currency: string) {
  const precision = currency === 'USDT' ? 6 : 2;
  return (
    ['EUR', 'USD', 'USDT'].includes(currency) &&
    amount.length <= 16 &&
    /^\d+(\.\d+)?$/.test(amount) &&
    (amount.split('.')[1]?.length ?? 0) <= precision &&
    Number(amount) >= 0.01
  );
}
export const activityTypes: Record<string, string> = {
  All: '',
  Deposit:
    'CRYPTO_DEPOSIT,MERCHANT_CRYPTO_DEPOSIT_AND_SELL,API_CRYPTO_DEPOSIT_AND_SELL',
  Withdrawal: 'CRYPTO_WITHDRAW,SELL_CRYPTO_TO_BANK,SELL_CRYPTO_TO_CARD',
  Exchange: 'BUY_CRYPTO_BY_WALLET,SELL_CRYPTO_TO_WALLET',
  Send: 'SEND_TO_USER,RECEIVE_FROM_USER',
  'Shop payment': 'SHOP_PAYMENT',
};
export type ActivityQuery = {
  dateFrom: number;
  dateTo: number;
  types?: string;
  searchQuery?: string;
  clientInfoQuery?: string;
  states?: string;
  approvalStates?: string;
};
export const exportFormats = {
  CSV: { route: 'csv', extension: 'csv', mime: 'text/csv' },
  XLSX: {
    route: 'xls',
    extension: 'xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
} as const;
export type ExportFormat = keyof typeof exportFormats;
export const readable = (value: string) =>
  value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .toLowerCase()
    .replace(/^./, s => s.toUpperCase());
export function receiptSections(raw: unknown) {
  const sections: Record<string, Record<string, string>> = {};
  for (const [section, cells] of Object.entries(
    z.record(z.string(), z.unknown()).parse(raw)
  )) {
    if (!cells || typeof cells !== 'object' || Array.isArray(cells)) continue;
    const rows: Record<string, string> = Object.create(null);
    for (const [key, field] of Object.entries(cells)) {
      if (
        !field ||
        typeof field !== 'object' ||
        !('value' in field) ||
        field.value == null
      )
        continue;
      const v = String(field.value);
      rows[key] =
        field.isDate && /^\d+$/.test(v)
          ? new Date(Number(v) * 1000).toLocaleString()
          : v;
    }
    if (Object.keys(rows).length)
      Object.defineProperty(sections, section, {
        value: rows,
        enumerable: true,
      });
  }
  const breakdown = sections.transactionDetails;
  if (breakdown) {
    const units = new Set<string>();
    for (const [key, value] of Object.entries(breakdown)) {
      const prefix = key.replace(/Amount$/, '');
      const candidates =
        key === 'amount'
          ? ['amountCurrencyCode', 'currencyCode']
          : key === 'withdrawalNetAmount'
            ? ['withdrawalNetAmountCurrencyCode', 'withdrawalCurrencyCode']
            : key.endsWith('Amount')
              ? [key + 'CurrencyCode', prefix + 'CurrencyCode']
              : [];
      const unit = candidates.find(k => breakdown[k]);
      if (unit) {
        breakdown[key] = value + ' ' + breakdown[unit];
        units.add(unit);
      }
    }
    for (const key of units) delete breakdown[key];
  }
  return sections;
}
