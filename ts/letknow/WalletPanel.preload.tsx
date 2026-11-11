// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from 'react';

import { balanceShare, Wallet, withWallet } from './Wallet.preload.ts';
import type { Review } from './Wallet.preload.ts';

type Page =
  | 'Wallets'
  | 'Asset'
  | 'Send'
  | 'Deposit'
  | 'Withdraw'
  | 'Exchange'
  | 'Activity'
  | 'Account'
  | 'Shops';
const actions = ['Deposit', 'Withdraw', 'Exchange', 'Send'] as const;
function date(value: number) {
  return new Date(value).toLocaleString();
}
function providerQr(value: string) {
  const raw = value.replace(/^data:image\/(?:svg\+xml|png);base64,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) return undefined;
  return (
    'data:image/' +
    (raw.startsWith('iVBOR') ? 'png' : 'svg+xml') +
    ';base64,' +
    raw
  );
}
async function scanImage(file: File) {
  type Detector = new (options: { formats: string[] }) => {
    detect(image: ImageBitmap): Promise<Array<{ rawValue: string }>>;
  };
  const DetectorClass = (window as Window & { BarcodeDetector?: Detector })
    .BarcodeDetector;
  if (!DetectorClass)
    throw Error('QR scanning is unavailable. Paste the address or tag.');
  if (file.size > 12 * 1024 * 1024)
    throw Error('Choose an image smaller than 12 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const codes = await new DetectorClass({ formats: ['qr_code'] }).detect(
      bitmap
    );
    if (codes.length !== 1 || !codes[0]?.rawValue)
      throw Error('Choose an image with one QR code.');
    return codes[0].rawValue;
  } finally {
    bitmap.close();
  }
}
export function WalletPanel({
  chatId,
  close,
}: {
  chatId?: string;
  close?: () => void;
}) {
  const [page, setPage] = useState<Page>(chatId ? 'Send' : 'Wallets');
  const [view, setView] = useState<ReturnType<Wallet['view']>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [currency, setCurrency] = useState('');
  const [report, setReport] = useState<'EUR' | 'USD'>('EUR');
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState('All');
  const [funded, setFunded] = useState(false);
  const [fiatInput, setFiatInput] = useState(false);
  const [historyType, setHistoryType] = useState('');
  const [pickerFilter, setPickerFilter] = useState('All');
  const [amount, setAmount] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const passwordId = useId();
  const codeInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [otp, setOtp] = useState('');
  const [target, setTarget] = useState('');
  const [address, setAddress] = useState('');
  const [tag, setTag] = useState('');
  const [comment, setComment] = useState('');
  const [terms, setTerms] = useState('');
  const [agree, setAgree] = useState(false);
  const [contact, setContact] = useState(chatId ?? '');
  const [contacts, setContacts] = useState<
    Awaited<ReturnType<Wallet['contacts']>>
  >([]);
  const [shops, setShops] = useState<string[]>([]);
  const [deposit, setDeposit] =
    useState<Awaited<ReturnType<Wallet['cryptoDeposit']>>>();
  const [banks, setBanks] = useState<Awaited<ReturnType<Wallet['banks']>>>();
  const [bank, setBank] = useState('');
  const [pairs, setPairs] = useState<Awaited<ReturnType<Wallet['pairs']>>>([]);
  const [review, setReview] = useState<Review>();
  const [historyPage, setHistoryPage] = useState(1);
  const [more, setMore] = useState(false);
  const [signout, setSignout] = useState(false);
  const inflight = useRef(false);
  async function run(fn: (w: Wallet) => Promise<void>) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError('');
    setNote('');
    try {
      await withWallet(async w => {
        try {
          await fn(w);
        } finally {
          setView(w.view());
        }
      });
    } catch (e) {
      setError(
        e instanceof Error && e.name !== 'ZodError'
          ? e.message
          : 'Unexpected response from the wallet service.'
      );
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(async w => {
      setView(w.view());
      if (w.view().signedIn) await w.refreshPortfolio();
    });
  }, [chatId]);
  useEffect(() => {
    if (view?.challenge && !busy) codeInput.current?.focus();
  }, [busy, view?.challenge]);
  const assets = view?.portfolio?.currencies ?? [];
  const balances = view?.portfolio?.balances ?? [];
  const selected = currency || balances[0]?.currency || assets[0]?.code || '';
  const current = assets.find(a => a.code === selected);
  const balance = balances.find(b => b.currency === selected);
  const history = view?.history ?? [];
  async function loadPage(w: Wallet, p: Page, c: string) {
    if (p === 'Activity' || p === 'Asset') {
      setHistoryPage(1);
      setMore(await w.activity());
    }
    if (p === 'Shops') setShops(await w.shops());
    if (p === 'Exchange') {
      const list = await w.pairs();
      setPairs(list);
      const pair = list.find(i => i.from === c) ?? list[0];
      setCurrency(pair?.from ?? '');
      setTarget(pair?.to ?? '');
    }
    if (p === 'Withdraw') setTerms(await w.withdrawalPolicy());
    if (p === 'Deposit' && c) {
      if (assets.find(a => a.code === c)?.isFiat) {
        const data = await w.banks(c);
        setBanks(data);
        setBank(String(data.banks[0]?.id ?? ''));
      } else setDeposit(await w.cryptoDeposit(c));
    }
  }
  function go(p: Page, c = selected) {
    setFiatInput(false);
    setHistoryType('');
    setPage(p);
    setCurrency(c);
    setReview(undefined);
    setAmount('');
    setDeposit(undefined);
    setBanks(undefined);
    setBank('');
    setEmail('');
    setAddress('');
    setTag('');
    setComment('');
    setOtp('');
    setCode('');
    setTerms('');
    setAgree(false);
    setSignout(false);
    void run(w => loadPage(w, p, c));
  }
  async function afterLogin(w: Wallet) {
    if (!w.view().signedIn) return;
    setPassword('');
    setCode('');
    try {
      await w.link();
    } catch {
      setNote('Signed in. Open Account to retry your wallet link.');
    }
    await w.refreshPortfolio();
  }
  const display = (v: string | null | undefined) =>
    hidden ? '••••' : (v ?? 'Unavailable');
  const amountInput = (
    <>
      <label>
        Amount
        <input
          inputMode="decimal"
          value={amount}
          onChange={e => setAmount(e.target.value)}
          required
        />
      </label>
      {page === 'Withdraw' && (
        <label>
          Amount currency
          <select
            value={fiatInput ? report : selected}
            onChange={e => {
              setFiatInput(e.target.value === report);
              setAmount('');
            }}
          >
            <option>{selected}</option>
            <option>{report}</option>
          </select>
        </label>
      )}
      {page !== 'Deposit' && balance && (
        <div className="wallet-actions" aria-label="Percentage of balance">
          {[25, 50, 75, 100].map(v => (
            <button
              type="button"
              key={v}
              onClick={() => {
                setFiatInput(false);
                setAmount(balanceShare(balance.balance, v));
              }}
            >
              {v}%
            </button>
          ))}
        </div>
      )}
    </>
  );
  const assetChoices = assets.filter(a =>
    page === 'Withdraw'
      ? a.isCrypto
      : page === 'Exchange'
        ? pairs.some(p => p.from === a.code)
        : true
  );
  const visibleAssets = assetChoices.filter(
    a =>
      pickerFilter === 'All' ||
      (pickerFilter === 'Crypto'
        ? a.isCrypto
        : pickerFilter === 'Fiat'
          ? a.isFiat
          : a.code.startsWith(pickerFilter))
  );
  const currencyInput = (
    <>
      <label>
        Asset filter
        <select
          value={pickerFilter}
          onChange={e => setPickerFilter(e.target.value)}
        >
          {['All', 'Fiat', 'Crypto', 'USDT', 'USDC'].map(f => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <label>
        Currency
        <select value={selected} onChange={e => go(page, e.target.value)}>
          {assetChoices
            .filter(a => a.code === selected || visibleAssets.includes(a))
            .map(a => (
              <option key={a.code} value={a.code}>
                {a.name} ({a.code}) ·{' '}
                {display(
                  balances.find(b => b.currency === a.code)?.balance ?? '0'
                )}
              </option>
            ))}
        </select>
      </label>
    </>
  );
  function historyRows(single: boolean) {
    const entries = history.filter(
      h =>
        !single ||
        [h.currencyCode, h.baseCurrencyCode, h.quotedCurrencyCode].includes(
          selected
        )
    );
    return (
      <>
        <h3>Recent activity</h3>
        {view?.historyAt && <small>Saved {date(view.historyAt)}</small>}
        <label>
          Transaction type
          <select
            value={historyType}
            onChange={e => setHistoryType(e.target.value)}
          >
            <option value="">All</option>
            {[...new Set(entries.map(h => h.operationType))].map(t => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {entries
          .filter(h => !historyType || h.operationType === historyType)
          .map(h => (
            <div className="wallet-row" key={h.operationId}>
              <span>
                {h.operationType}
                <small>{date(h.createdAt * 1000)}</small>
              </span>
              <span>
                {display(h.amount ?? h.baseAmount)}{' '}
                {h.currencyCode ?? h.baseCurrencyCode}
                <small>{h.status}</small>
              </span>
            </div>
          ))}
        {!entries.length && <p>No saved transactions for this view.</p>}
        {more && (
          <button
            onClick={() =>
              void run(async w => {
                setMore(await w.activity(historyPage + 1));
                setHistoryPage(historyPage + 1);
              })
            }
          >
            Load more
          </button>
        )}
      </>
    );
  }
  const signedOut = view != null && !view.signedIn;
  return (
    <section
      className={signedOut ? 'letknow-wallet wallet-sign-in' : 'letknow-wallet'}
      aria-label="LetKnow wallet"
    >
      {(!signedOut || close) && (
        <header>
          {!signedOut && (
            <div>
              <small>LetKnow Pay</small>
              <h1>{review?.title ?? (page === 'Asset' ? selected : page)}</h1>
            </div>
          )}
          {close && (
            <button type="button" onClick={close} disabled={busy}>
              Close
            </button>
          )}
        </header>
      )}
      <fieldset disabled={busy}>
        <legend className="wallet-sr">Wallet controls</legend>
        {view?.signedIn && (
          <nav aria-label="Wallet navigation">
            {(['Wallets', 'Activity', 'Shops', 'Account'] as const).map(p => (
              <button
                aria-current={page === p ? 'page' : undefined}
                key={p}
                onClick={() => go(p)}
              >
                {p}
              </button>
            ))}
          </nav>
        )}
        {!signedOut && error && <p role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        {busy && !signedOut && (
          <p aria-live="polite">Contacting the wallet service…</p>
        )}
        {view?.outcome && (
          <aside>
            <p>{view.outcome}</p>
            <button onClick={() => go('Activity')}>Check activity</button>{' '}
            <button onClick={() => void run(w => w.acknowledge())}>
              I checked the result
            </button>
          </aside>
        )}
        {signedOut && (
          <form
            className="wallet-auth-card"
            onSubmit={e => {
              e.preventDefault();
              void run(async w => {
                await w.login(loginEmail, password, code);
                setPassword('');
                setShowPassword(false);
                await afterLogin(w);
              });
            }}
          >
            <div className="wallet-auth-mark" aria-hidden="true" />
            <div className="wallet-auth-heading">
              <h1>
                {view.challenge ? 'Verify your sign-in' : 'Connect your wallet'}
              </h1>
              <p>
                {view.challenge
                  ? 'Enter the code from your authenticator app.'
                  : 'Sign in to LetKnow Pay to link your wallet to this staging account and pay contacts in chats.'}
              </p>
            </div>
            {view.challenge ? (
              <label>
                Authenticator code
                <input
                  ref={codeInput}
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                />
              </label>
            ) : (
              <>
                <label>
                  Email address
                  <input
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={loginEmail}
                    onChange={e => setLoginEmail(e.target.value)}
                  />
                </label>
                <div className="wallet-auth-password">
                  <label htmlFor={passwordId}>Password</label>
                  <div>
                    <input
                      id={passwordId}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="primary" type="submit" aria-live="polite">
              {busy
                ? view.challenge
                  ? 'Verifying…'
                  : 'Signing in…'
                : view.challenge
                  ? 'Verify code'
                  : 'Sign in'}
            </button>
            {view.challenge && (
              <button
                className="wallet-auth-back"
                type="button"
                onClick={() =>
                  void run(async w => {
                    w.cancelSignIn();
                    setCode('');
                  })
                }
              >
                Back to sign-in
              </button>
            )}
          </form>
        )}
        {view?.signedIn && (
          <>
            {page === 'Wallets' && (
              <>
                <div className="wallet-summary">
                  <span>Total balance</span>
                  <strong>
                    {display(
                      report === 'EUR'
                        ? view.portfolio?.eur
                        : view.portfolio?.usd
                    )}{' '}
                    {report}
                  </strong>
                  <div>
                    <select
                      aria-label="Reporting currency"
                      value={report}
                      onChange={e => setReport(e.target.value as 'EUR' | 'USD')}
                    >
                      <option>EUR</option>
                      <option>USD</option>
                    </select>{' '}
                    <button onClick={() => setHidden(!hidden)}>
                      {hidden ? 'Show balances' : 'Hide balances'}
                    </button>
                  </div>
                  {view.portfolio && (
                    <small>
                      Saved {date(view.portfolio.saved)}
                      {view.portfolio.ratesAt &&
                        ' · Rates ' +
                          date(Number(view.portfolio.ratesAt) * 1000)}
                    </small>
                  )}
                </div>
                <div className="wallet-actions">
                  {actions.map(a => (
                    <button
                      key={a}
                      onClick={() =>
                        go(
                          a,
                          a === 'Withdraw' && !current?.isCrypto
                            ? assets.find(x => x.isCrypto)?.code
                            : selected
                        )
                      }
                    >
                      {a}
                    </button>
                  ))}
                </div>
                <div className="wallet-filters">
                  <label>
                    Assets
                    <select
                      value={filter}
                      onChange={e => setFilter(e.target.value)}
                    >
                      {['All', 'Crypto', 'Fiat'].map(f => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={funded}
                      onChange={e => setFunded(e.target.checked)}
                    />{' '}
                    Hide zero balances
                  </label>
                  <button onClick={() => void run(w => w.refreshPortfolio())}>
                    Refresh
                  </button>
                </div>
                {assets
                  .filter(
                    a =>
                      filter === 'All' ||
                      (filter === 'Crypto' ? a.isCrypto : a.isFiat)
                  )
                  .map(a => {
                    const b = balances.find(i => i.currency === a.code);
                    if (funded && !Number(b?.balance)) return null;
                    return (
                      <button
                        key={a.code}
                        className="wallet-row"
                        onClick={() => go('Asset', a.code)}
                      >
                        <span>
                          {a.name}
                          <small>{a.code}</small>
                        </span>
                        <span>
                          {display(b?.balance ?? '0')}
                          <small>
                            {display(
                              report === 'EUR' ? b?.balance_eur : b?.balance_usd
                            )}{' '}
                            {report}
                          </small>
                        </span>
                      </button>
                    );
                  })}
              </>
            )}
            {page === 'Asset' && (
              <>
                <h2>
                  {display(balance?.balance ?? '0')} {selected}
                </h2>
                <div className="wallet-actions">
                  {actions
                    .filter(a => a !== 'Withdraw' || current?.isCrypto)
                    .map(a => (
                      <button key={a} onClick={() => go(a)}>
                        {a}
                      </button>
                    ))}
                </div>
                {historyRows(true)}
              </>
            )}
            {page === 'Activity' && historyRows(false)}
            {page === 'Shops' && (
              <>
                {shops.length ? (
                  shops.map((s, i) => (
                    <div className="wallet-row" key={s + i}>
                      {s}
                    </div>
                  ))
                ) : (
                  <p>No shops to show.</p>
                )}
              </>
            )}
            {page === 'Account' && (
              <>
                <h2>Wallet account</h2>
                <p>
                  {view.linked
                    ? 'Linked to your Signal account.'
                    : 'Wallet link pending.'}
                </p>
                {!view.linked && (
                  <button onClick={() => void run(w => w.link())}>
                    Link my wallet
                  </button>
                )}
                <button onClick={() => setSignout(true)}>Sign out</button>
                {signout && (
                  <aside>
                    Sign out and clear saved balances and activity?{' '}
                    <button
                      onClick={() =>
                        void run(async w => {
                          await w.logout();
                          setPage('Wallets');
                        })
                      }
                    >
                      Confirm sign-out
                    </button>{' '}
                    <button onClick={() => setSignout(false)}>Cancel</button>
                  </aside>
                )}
              </>
            )}
            {actions.some(a => a === page) && !review && (
              <form
                onSubmit={e => {
                  e.preventDefault();
                  void run(async w => {
                    if (page === 'Send')
                      setReview(
                        await w.transfer(
                          selected,
                          amount,
                          email,
                          contact || undefined,
                          Boolean(chatId && contact === chatId)
                        )
                      );
                    if (page === 'Exchange')
                      setReview(await w.exchange(selected, target, amount));
                    if (page === 'Withdraw')
                      setReview(
                        await w.withdraw(
                          selected,
                          report,
                          fiatInput
                            ? (
                                await w.estimateWithdrawal(
                                  selected,
                                  report,
                                  amount,
                                  true
                                )
                              ).cryptoAmount
                            : amount,
                          address,
                          tag,
                          comment,
                          agree
                        )
                      );
                    if (page === 'Deposit' && current?.isFiat)
                      setReview(
                        await w.fiatDeposit(selected, Number(bank), amount)
                      );
                  });
                }}
              >
                {currencyInput}
                {page === 'Deposit' && deposit && (
                  <>
                    <img
                      width="180"
                      height="180"
                      src={providerQr(deposit.qrCodeSvgBase64)}
                      alt="Deposit address QR code"
                    />
                    <label>
                      Deposit address
                      <input readOnly value={deposit.address} />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        void navigator.clipboard.writeText(deposit.address)
                      }
                    >
                      Copy address
                    </button>
                    <p>{deposit.network}</p>
                    {(deposit.destinationTag ?? deposit.address2) && (
                      <label>
                        Include this destination tag
                        <input
                          readOnly
                          value={
                            deposit.destinationTag ?? deposit.address2 ?? ''
                          }
                        />
                      </label>
                    )}
                  </>
                )}
                {page === 'Deposit' && banks && (
                  <label>
                    Settlement account
                    <select
                      value={bank}
                      onChange={e => setBank(e.target.value)}
                    >
                      {banks.banks.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.bankName} {b.iban}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(page !== 'Deposit' || current?.isFiat) && amountInput}
                {page === 'Send' && (
                  <>
                    {chatId ? (
                      <p>Recipient from this direct chat</p>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void run(async w => setContacts(await w.contacts()))
                          }
                        >
                          Find linked contacts
                        </button>
                        <label>
                          Recipient
                          <select
                            value={contact}
                            onChange={e => setContact(e.target.value)}
                          >
                            <option value="">Use email</option>
                            {contacts.map(c => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!contact && (
                          <label>
                            Recipient email
                            <input
                              type="email"
                              required
                              value={email}
                              onChange={e => setEmail(e.target.value)}
                            />
                          </label>
                        )}
                      </>
                    )}
                  </>
                )}
                {page === 'Exchange' && (
                  <label>
                    Receive
                    <select
                      value={target}
                      onChange={e => setTarget(e.target.value)}
                    >
                      {pairs
                        .filter(p => p.from === selected)
                        .map(p => (
                          <option key={p.to}>{p.to}</option>
                        ))}
                    </select>
                  </label>
                )}
                {page === 'Withdraw' && (
                  <>
                    <label>
                      Withdrawal address
                      <input
                        required
                        value={address}
                        onChange={e => setAddress(e.target.value)}
                      />
                    </label>
                    <label>
                      Destination tag (optional)
                      <input
                        value={tag}
                        onChange={e => setTag(e.target.value)}
                      />
                    </label>
                    {(['Address', 'Tag'] as const).map(field => (
                      <label key={field}>
                        Scan {field.toLowerCase()} from QR image
                        <input
                          type="file"
                          accept="image/*"
                          onChange={e => {
                            const f = e.target.files?.[0];
                            if (f)
                              void scanImage(f)
                                .then(v =>
                                  field === 'Address'
                                    ? setAddress(v)
                                    : setTag(v)
                                )
                                .catch(err => setError(err.message));
                          }}
                        />
                      </label>
                    ))}
                    <label>
                      Comment (optional)
                      <input
                        value={comment}
                        onChange={e => setComment(e.target.value)}
                      />
                    </label>
                    {terms && (
                      <>
                        <a href={terms} target="_blank" rel="noreferrer">
                          Read withdrawal terms
                        </a>
                        <label>
                          <input
                            type="checkbox"
                            required
                            checked={agree}
                            onChange={e => setAgree(e.target.checked)}
                          />{' '}
                          I accept the withdrawal terms
                        </label>
                      </>
                    )}
                  </>
                )}
                {(page !== 'Deposit' || current?.isFiat) && (
                  <button
                    className="primary"
                    disabled={Boolean(view.outcome) || !selected}
                  >
                    Review {page.toLowerCase()}
                  </button>
                )}
              </form>
            )}
            {review && (
              <>
                <dl>
                  {review.lines
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div className="wallet-row" key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                </dl>
                {review.withdrawal && (
                  <>
                    <button
                      onClick={() =>
                        void run(async w => {
                          await w.requestCode(review);
                          setNote('Verification code requested.');
                        })
                      }
                    >
                      Request verification code
                    </button>
                    <label>
                      Verification code
                      <input
                        value={code}
                        onChange={e => setCode(e.target.value)}
                      />
                    </label>
                    <label>
                      Additional OTP (if required)
                      <input
                        value={otp}
                        onChange={e => setOtp(e.target.value)}
                      />
                    </label>
                  </>
                )}
                <button onClick={() => setReview(undefined)}>Back</button>{' '}
                <button
                  className="primary"
                  disabled={Boolean(view.outcome)}
                  onClick={() =>
                    void run(async w => {
                      try {
                        await w.confirm(review, code, otp);
                      } finally {
                        setReview(undefined);
                      }
                    })
                  }
                >
                  {review.confirm}
                </button>
              </>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
export function ChatWallet({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="wallet-entry"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        Send money
      </button>
      <dialog
        aria-label="Chat wallet"
        className="wallet-dialog"
        ref={dialog}
        onClose={() => setOpen(false)}
      >
        {open && (
          <WalletPanel chatId={id} close={() => dialog.current?.close()} />
        )}
      </dialog>
    </>
  );
}
