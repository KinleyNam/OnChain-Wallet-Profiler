import { type ComponentProps, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Search,
} from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  currentHoldings,
  hasBalanceSnapshot,
  quantity,
  relativeTime,
  shortAddress,
  timestamp,
  usd,
  type Movement,
  type Transaction,
  type WalletData,
} from '@/lib/wallet-data';
import './wallet-panels.css';
import { AllocationCard, CountUp, DualFlowChart, formatCount, MetricCards } from './dashboard-views';
import { knownTokenName, TokenMark, tokenKey } from './token-mark';

const PAGE_SIZE = 10;
const HOLDINGS_PAGE_SIZE = 7;
const MOVEMENT_PAGE_SIZE = 6;
const ACTIVITY_PAGE_SIZE = 8;
const COUNTERPARTY_PAGE_SIZE = 7;
const smallTokenPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 });
const preciseUsd = (value: number) => value > 0 && value < 0.01 ? smallTokenPrice.format(value) : usd(value);
export const balanceMetricLabels = ['Total balance', 'Tokens held', 'Stablecoin share', 'History records'] as const;

function LedgerSearch({ label, query, onChange }: { label: string; query: string; onChange: (query: string) => void }) {
  return <input className="ledger-search" type="search" aria-label={label} placeholder={label}
    value={query} onChange={(event) => onChange(event.target.value)} />;
}

function LedgerSearchMenu({ label, query, onChange }: { label: string; query: string; onChange: (query: string) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = menu.current;
    if (!details) return;

    const closeOutside = (event: PointerEvent) => {
      if (details.open && !event.composedPath().includes(details)) details.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.open) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      details.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', closeOutside, true);
    details.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      details.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  return (
    <details ref={menu} className="holdings-search" data-filtered={query.trim() ? true : undefined} onToggle={(event) => {
      if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
    }}>
      <summary aria-label={query.trim() ? `${label} (filter active)` : label}><Search size={16} aria-hidden="true" /></summary>
      <LedgerSearch label={label} query={query} onChange={onChange} />
    </details>
  );
}

function matchesSearch(query: string, ...fields: Array<string | undefined | null>) {
  return fields.some((field) => field?.toLowerCase().includes(query));
}

const holdingColumns = [
  ['Token', 'symbol'], ['Balance', 'balance'], ['Price', 'price'], ['Value', 'value'],
] as const;
type HoldingSort = (typeof holdingColumns)[number][1];

function Pager({
  page,
  total,
  onChange,
  pageSize = PAGE_SIZE,
  compact = false,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
  pageSize?: number;
  compact?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className={`ledger-pagination${compact ? ' ledger-pagination-compact' : ''}`}>
      <span className={compact ? 'sr-only' : undefined} aria-live="polite">
        {total
          ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, total)} of ${total.toLocaleString()}`
          : 'No records'}
      </span>
      <div>
        <button
          type="button"
          className="secondary"
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span className={compact ? 'ledger-page-number' : undefined} aria-label={compact ? `Page ${page + 1} of ${pages}` : undefined}>
          {compact ? page + 1 : `Page ${page + 1} of ${pages}`}
        </span>
        <button
          type="button"
          className="secondary"
          aria-label="Next page"
          disabled={page + 1 >= pages}
          onClick={() => onChange(page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

function useLedgerPreviews() {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const visible = hovered ?? expanded;

  return {
    clear() {
      setExpanded(null);
      setHovered(null);
    },
    forRow(key: string) {
      return {
        open: visible === key,
        hovered: hovered === key,
        toggle() {
          setExpanded(visible === key ? null : key);
          setHovered(null);
        },
        preview(show: boolean) {
          setHovered((current) => show ? key : current === key ? null : current);
        },
      };
    },
  };
}

type LedgerPreview = ReturnType<ReturnType<typeof useLedgerPreviews>['forRow']>;
type PreviewButton = Pick<ComponentProps<'button'>, 'aria-controls' | 'aria-expanded' | 'onClick'>;

function LedgerPreviewRow({ state, columns, children, details }: {
  state: LedgerPreview;
  columns: number;
  children: (button: PreviewButton) => ReactNode;
  details: ReactNode;
}) {
  const id = useId();
  const closePreview = (event: ReactPointerEvent<HTMLTableRowElement>) => {
    if (event.pointerType !== 'mouse') return;
    const next = event.relatedTarget;
    if (next instanceof Element && next.closest('[data-ledger-preview]')?.getAttribute('data-ledger-preview') === id) return;
    state.preview(false);
  };
  const row = { 'data-ledger-preview': id, onPointerLeave: closePreview };
  return <>
    <TableRow {...row} onPointerEnter={(event) => {
      if (event.pointerType === 'mouse') state.preview(true);
    }}>
      {children({
        'aria-controls': id,
        'aria-expanded': state.open,
        onClick: (event) => {
          if (!state.hovered || event.detail === 0) state.toggle();
        },
      })}
    </TableRow>
    <TableRow {...row} className="ledger-preview-row" aria-hidden={!state.open}>
      <TableCell colSpan={columns} className="ledger-preview-cell">
        <div id={id} className="ledger-preview" data-open={state.open ? '' : undefined} inert={!state.open}>
          <div className="ledger-preview-clip">{details}</div>
        </div>
      </TableCell>
    </TableRow>
  </>;
}

function TokenContract({ address, symbol }: { address?: string; symbol: string }) {
  if (tokenKey(address, symbol) === 'native:eth') return <>Native ETH</>;
  return address && /^0x[a-f0-9]{40}$/i.test(address) ? <code>{address}</code> : <>Not reported</>;
}

export function BalancesPanel({ data }: { data: WalletData }) {
  const [page, setPage] = useState(0);
  const previews = useLedgerPreviews();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ column: HoldingSort; ascending: boolean }>({ column: 'value', ascending: false });
  const holdings = useMemo(() => {
    const column = sort.column;
    return currentHoldings(data).filter((holding) => matchesSearch(query.trim().toLowerCase(), holding.symbol, holding.name, holding.tokenAddress))
      .sort((a, b) => {
        const comparison = column === 'symbol' ? a.symbol.localeCompare(b.symbol) : a[column] - b[column];
        return (sort.ascending ? comparison : -comparison) || a.symbol.localeCompare(b.symbol);
      });
  }, [data, query, sort]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(holdings.length / HOLDINGS_PAGE_SIZE) - 1));
  const held = currentHoldings(data);
  const stablecoinValue = held.filter((holding) => ['USDC', 'USDT', 'DAI', 'USDS'].includes(holding.symbol.toUpperCase())).reduce((total, holding) => total + holding.value, 0);
  const snapshot = hasBalanceSnapshot(data);

  return (
    <div className="balances-view">
      <MetricCards items={[
        { label: balanceMetricLabels[0], value: snapshot ? { amount: data.totalBalance, format: usd } : 'Unavailable' },
        { label: balanceMetricLabels[1], value: snapshot ? { amount: held.length, format: formatCount } : 'Unavailable' },
        { label: balanceMetricLabels[2], value: snapshot && data.totalBalance > 0 ? { amount: stablecoinValue / data.totalBalance * 100, format: (value) => `${value.toFixed(1)}%` } : 'Unavailable', tone: 'balance-stablecoin-share' },
        { label: balanceMetricLabels[3], value: data.enrichmentCoverage.historicalBalances ? { amount: data.historicalBalances.length, format: formatCount } : 'Unavailable', note: 'Historical balance points' },
      ]} />
      <div className="design-split balance-split">
      <AllocationCard data={data} />
    <section className="panel holdings-panel">
      <div className="panel-heading">
        <div>
          <h2>Current holdings</h2>
          <p title={`Snapshot as of ${new Date(data.asOf).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' })} UTC`}>Token balances valued in USD</p>
        </div>
        <LedgerSearchMenu label="Search tokens" query={query} onChange={(value) => { setQuery(value); setPage(0); previews.clear(); }} />
      </div>
      <Table className="ledger-table">
        <caption className="sr-only">
          Current Ethereum token balances and USD values
        </caption>
        <TableHeader>
          <TableRow>
            {holdingColumns.map(([label, column]) => (
              <TableHead key={column} aria-sort={sort.column === column ? (sort.ascending ? 'ascending' : 'descending') : undefined}>
                <button className="ledger-sort" type="button" onClick={() => {
                  setSort({ column, ascending: sort.column === column ? !sort.ascending : column === 'symbol' });
                  setPage(0);
                  previews.clear();
                }}>{label} <span aria-hidden="true">{sort.column === column ? (sort.ascending ? '↑' : '↓') : '↕'}</span></button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {holdings.slice(currentPage * HOLDINGS_PAGE_SIZE, (currentPage + 1) * HOLDINGS_PAGE_SIZE).map((h) => (
            <LedgerPreviewRow key={h.tokenAddress} state={previews.forRow(h.tokenAddress)} columns={4} details={
              <div className="transaction-detail">
                <b>Holding details</b>
                <dl className="ledger-detail-fields">
                  <div><dt>Asset</dt><dd>{h.name || h.symbol}</dd></div>
                  <div><dt>Token contract</dt><dd><TokenContract address={h.tokenAddress} symbol={h.symbol} /></dd></div>
                  <div><dt>Snapshot time</dt><dd>{timestamp(data.asOf)} UTC</dd></div>
                  {data.totalBalance > 0 && h.value > 0 && <div><dt>Share of portfolio value</dt><dd>{h.value / data.totalBalance < .001 ? '<0.1%' : `${(h.value / data.totalBalance * 100).toFixed(1)}%`}</dd></div>}
                </dl>
              </div>
            }>
              {(button) => <>
                <TableCell>
                  <div className="asset-name">
                    <TokenMark tokenAddress={h.tokenAddress} symbol={h.symbol} />
                    <div>
                      <button type="button" className="ledger-link" aria-label={`Inspect holding ${h.symbol}`} {...button}>{h.symbol}</button>
                      <small>{h.name}</small>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  {quantity(h.balance)} {h.symbol}
                </TableCell>
                <TableCell>{preciseUsd(h.price)}</TableCell>
                <TableCell>
                  <b>{usd(h.value)}</b>
                </TableCell>
              </>}
            </LedgerPreviewRow>
          ))}
          {!holdings.length && <TableRow><TableCell colSpan={4} className="ledger-empty">{snapshot ? 'No assets found.' : 'No current balance snapshot was available.'}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Pager page={currentPage} total={holdings.length} pageSize={HOLDINGS_PAGE_SIZE} compact onChange={(value) => { setPage(value); previews.clear(); }} />
    </section>
      </div>
    </div>
  );
}

const activityActions = ['Swap', 'Transfer', 'Approve', 'Deposit', 'Withdraw'] as const;
const transactionMethodName = (type: string) => type.split('(', 1)[0].trim() || 'Transaction';

function activityAction(type: string): (typeof activityActions)[number] | undefined {
  const method = transactionMethodName(type).replace(/[\s_-]/g, '').toLowerCase();
  if (/^(swap|exactinput|exactoutput|unoswap)/.test(method)) return 'Swap';
  if (/^(transfer|safetransfer|tokentransfer|received|sent)/.test(method)) return 'Transfer';
  if (/^(approve|permit|increaseallowance|decreaseallowance)/.test(method)) return 'Approve';
  if (/^(deposit|supply)/.test(method)) return 'Deposit';
  if (/^(withdraw|redeem)/.test(method)) return 'Withdraw';
}

export function TransactionTable({
  transactions,
  onProtocol,
  activityLayout = false,
  monthFilter,
}: {
  transactions: Transaction[];
  onProtocol?: (name: string) => void;
  activityLayout?: boolean;
  monthFilter?: { label: string; clear: () => void };
}) {
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const previews = useLedgerPreviews();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return transactions.filter((transaction) => {
      const action = activityLayout ? activityAction(transaction.type) : transaction.type;
      return (type === 'all' || action === type)
        && matchesSearch(term, transaction.hash, transaction.type, action, transaction.protocol, transaction.fromAddress, transaction.toAddress);
    }).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }, [transactions, type, query, activityLayout]);
  const pageSize = activityLayout ? ACTIVITY_PAGE_SIZE : PAGE_SIZE;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const updateQuery = (value: string) => { setQuery(value); setPage(0); previews.clear(); };
  const updateType = (value: string) => { setType(value); setPage(0); previews.clear(); };
  return (
    <div>
      {activityLayout ? (
        <div className="activity-ledger-heading">
          <h2>Transactions</h2>
          <div className="activity-ledger-controls">
            <fieldset className="activity-action-filters">
              <legend className="sr-only">Filter by transaction action</legend>
              {['All', ...activityActions].map((label) => {
                const value = label === 'All' ? 'all' : label;
                return <button type="button" key={label} aria-pressed={type === value} onClick={() => updateType(value)}>{label}</button>;
              })}
            </fieldset>
            <LedgerSearchMenu label="Search transactions" query={query} onChange={updateQuery} />
          </div>
        </div>
      ) : <div className="ledger-toolbar">
        <span>{filtered.length.toLocaleString('en-US')} transactions</span>
        <LedgerSearch label="Search transactions" query={query} onChange={updateQuery} />
        <label>
          Action
          <select
            value={type}
            onChange={(event) => updateType(event.target.value)}
          >
            <option value="all">All actions</option>
            {[...new Set(transactions.map((t) => t.type))].sort().map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>}
      {monthFilter && <div className="activity-month-filter"><span>Showing {monthFilter.label} · UTC</span><button type="button" className="secondary" onClick={monthFilter.clear}>Clear month</button></div>}
      <Table className="ledger-table">
        <caption className="sr-only">
          Transactions. Hover over a row or select a transaction ID to inspect its details.
        </caption>
        <TableHeader>
          <TableRow>
            {[
              activityLayout ? 'Hash' : 'Transaction',
              'Action',
              'Protocol',
              activityLayout ? 'Token movement' : 'Token movements',
              'Value',
              'Age',
            ].map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((t) => (
            <TransactionRows
              key={t.hash}
              transaction={t}
              state={previews.forRow(t.hash)}
              now={now}
              onProtocol={onProtocol}
              activityLayout={activityLayout}
            />
          ))}
          {!filtered.length && (
            <TableRow>
              <TableCell colSpan={6} className="ledger-empty">
                No transactions match the current filters.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <Pager
        page={currentPage}
        total={filtered.length}
        pageSize={pageSize}
        compact={activityLayout}
        onChange={(p) => {
          setPage(p);
          previews.clear();
        }}
      />
    </div>
  );
}
function TransactionRows({
  transaction: t,
  state,
  now,
  onProtocol,
  activityLayout,
}: {
  transaction: Transaction;
  state: LedgerPreview;
  now: number;
  onProtocol?: (name: string) => void;
  activityLayout: boolean;
}) {
  const details = (
    <div className="transaction-detail">
      <b>Transaction details</b>
      <code>{t.hash}</code>
      {t.fromAddress && (
        <div>
          <p><b>Initiated by</b> <code>{t.fromAddress}</code></p>
          <p><b>Receipt status</b> {t.successful ? 'Successful' : 'Failed'}</p>
        </div>
      )}
      {t.movements.map((m) => (
        <div key={m.id}>
          <span>
            {m.direction === 'in' ? 'Incoming' : 'Outgoing'}{' '}
            {quantity(m.amount)} {m.token}
          </span>
          <p>
            <b>From</b> <code>{m.from}</code>
          </p>
          <p>
            <b>To</b> <code>{m.to}</code>
          </p>
        </div>
      ))}
      <small>{t.successful === undefined ? 'Receipt not verified' : t.successful ? 'Successful receipt' : 'Failed receipt'} · {timestamp(t.timestamp)} UTC</small>
    </div>
  );
  return (
    <LedgerPreviewRow state={state} columns={6} details={details}>
      {(button) => <>
        <TableCell>
          <button
            className="ledger-link"
            aria-label={`Inspect transaction ${t.hash}`}
            {...button}
          >
            {shortAddress(t.hash)}
            {activityLayout && <ChevronDown size={12} className="activity-transaction-chevron" aria-hidden="true" />}
          </button>
        </TableCell>
        <TableCell title={activityLayout ? t.type : undefined}>{activityLayout ? activityAction(t.type) ?? transactionMethodName(t.type) : t.type}</TableCell>
        <TableCell>
          {onProtocol ? (
            <button
              className="ledger-link"
              onClick={() => onProtocol(t.protocol)}
            >
              {t.protocol}
            </button>
          ) : (
            t.protocol
          )}
        </TableCell>
        <TableCell>
          <div className="transaction-legs">
            {t.movements.map((m) => (
              <span
                key={m.id}
                className={
                  m.direction === 'in' ? 'movement-in' : 'movement-out'
                }
              >
                {m.direction === 'in' ? '+' : '−'}
                {quantity(m.amount)} {m.token}
              </span>
            ))}
          </div>
        </TableCell>
        <TableCell>{t.valueAvailable === false ? '—' : activityLayout ? preciseUsd(t.value) : usd(t.value)}</TableCell>
        <TableCell>
          <time
            dateTime={t.timestamp}
            title={`${new Date(t.timestamp).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })} UTC`}
          >
            {relativeTime(t.timestamp, now)}
          </time>
        </TableCell>
      </>}
    </LedgerPreviewRow>
  );
}

type MovementAsset = {
  key: string;
  symbol: string;
  tokenAddress?: string;
  incoming: number;
  outgoing: number;
  incomingUsd: number;
  outgoingUsd: number;
};

function movementPrice(movement: Movement) {
  if (movement.usdAvailable === false || !Number.isFinite(movement.usd)) return null;
  return movement.usdAvailable === true || movement.usd > 0 ? movement.usd : null;
}

function MovementToken({ symbol, tokenAddress, name }: { symbol: string; tokenAddress?: string; name?: string }) {
  const label = name || knownTokenName(tokenAddress, symbol);
  return (
    <div className="asset-name">
      <TokenMark tokenAddress={tokenAddress} symbol={symbol} />
      <div><b>{symbol}</b>{label && <small>{label}</small>}</div>
    </div>
  );
}

function MovementAddress({ address, label }: { address: string; label?: string }) {
  if (!address) return <span>—</span>;
  return <span className="movement-address" title={address}>
    {label ? <><b>{label}</b><small>{shortAddress(address)}</small></> : shortAddress(address)}
  </span>;
}

const overviewMovementColumns = ['Transaction', 'Direction', 'Token', 'From', 'To', 'Amount', 'Value', 'Time (UTC)'] as const;
const flowMovementColumns = ['Direction', 'Amount', 'From', 'To', 'Protocol', 'Transaction', 'Time (UTC)'] as const;

function MovementPanel({
  movements,
  title = 'Token movements',
  subtitle,
  walletAddress,
  tokenNames,
}: {
  movements: Movement[];
  title?: string;
  subtitle?: string;
  walletAddress?: string;
  tokenNames?: ReadonlyMap<string, string>;
}) {
  const [token, setToken] = useState('all');
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState('all');
  const [page, setPage] = useState(0);
  const previews = useLedgerPreviews();
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const options = useMemo(() => {
    const symbols = new Map<string, string>();
    for (const movement of movements) symbols.set(tokenKey(movement.tokenAddress, movement.token), movement.token);
    const occurrences = new Map<string, number>();
    for (const symbol of symbols.values()) occurrences.set(symbol, (occurrences.get(symbol) ?? 0) + 1);
    return [...symbols].sort(([, a], [, b]) => a.localeCompare(b)).map(([key, symbol]) => ({
      key,
      label: (occurrences.get(symbol) ?? 0) > 1 && key.startsWith('0x') ? `${symbol} · ${shortAddress(key)}` : symbol,
    }));
  }, [movements]);
  const filtered = useMemo(() => movements.filter(
    (m) =>
      (token === 'all' || tokenKey(m.tokenAddress, m.token) === token) &&
      (direction === 'all' || m.direction === direction) &&
      matchesSearch(query.trim().toLowerCase(), m.hash, m.token, m.tokenAddress, m.from, m.to, m.protocol),
  ).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)), [movements, token, direction, query]);
  const isOverview = Boolean(walletAddress);
  const pageSize = isOverview ? MOVEMENT_PAGE_SIZE : PAGE_SIZE;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const columns = isOverview ? overviewMovementColumns : flowMovementColumns;

  async function copyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      window.setTimeout(() => setCopiedHash((current) => current === hash ? null : current), 1600);
    } catch {
      setCopiedHash(null);
    }
  }

  return (
    <section className="panel movements-panel">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="ledger-toolbar">
          <LedgerSearchMenu label="Search movements" query={query} onChange={(value) => { setQuery(value); setPage(0); previews.clear(); }} />
          <div className="ledger-filters">
            <select aria-label="Token" value={token} onChange={(event) => { setToken(event.target.value); setPage(0); previews.clear(); }}>
              <option value="all">All tokens</option>
              {options.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="Direction" value={direction} onChange={(event) => { setDirection(event.target.value); setPage(0); previews.clear(); }}>
              <option value="all">Both ways</option>
              <option value="in">Incoming</option>
              <option value="out">Outgoing</option>
            </select>
          </div>
        </div>
      </div>
      <Table className="ledger-table">
        <caption className="sr-only">Token transfer ledger</caption>
        <TableHeader><TableRow>
          {columns.map((column) => <TableHead key={column}>{column}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((movement) => {
            const price = movementPrice(movement);
            const isWallet = (address: string) => walletAddress?.toLowerCase() === address?.toLowerCase();
            const protocol = !['Unknown', 'No protocol'].includes(movement.protocol) ? movement.protocol : undefined;
            const cells = (button: PreviewButton) => ({
              Transaction: (
                <span className="hash-copy" title={movement.hash}>
                  <button type="button" className="ledger-link" aria-label={`Inspect ${movement.token} transfer ${movement.hash}`} {...button}>{shortAddress(movement.hash)}</button>
                  <button type="button" onClick={() => void copyHash(movement.hash)}
                    aria-label={copiedHash === movement.hash ? 'Transaction ID copied' : `Copy transaction ID ${movement.hash}`}
                    title={copiedHash === movement.hash ? 'Copied' : 'Copy transaction ID'}>
                    <Copy size={13} aria-hidden="true" />
                  </button>
                </span>
              ),
              Direction: (
                <span className={`movement-direction movement-${movement.direction}`}>
                  {movement.direction === 'in' ? <ArrowDownLeft size={13} aria-hidden="true" /> : <ArrowUpRight size={13} aria-hidden="true" />}
                  {movement.direction === 'in' ? 'Incoming' : 'Outgoing'}
                </span>
              ),
              Token: <MovementToken tokenAddress={movement.tokenAddress} symbol={movement.token} name={tokenNames?.get(tokenKey(movement.tokenAddress, movement.token))} />,
              From: <MovementAddress address={movement.from} label={isWallet(movement.from) ? 'This wallet' : isOverview && movement.direction === 'in' ? protocol : undefined} />,
              To: <MovementAddress address={movement.to} label={isWallet(movement.to) ? 'This wallet' : isOverview && movement.direction === 'out' ? protocol : undefined} />,
              Amount: <b>{quantity(isOverview ? Math.abs(movement.amount) : movement.amount)}{!isOverview && ` ${movement.token}`}</b>,
              Value: price === null ? <span title="USD value unavailable">—</span> : preciseUsd(price),
              Protocol: movement.protocol,
              'Time (UTC)': timestamp(movement.timestamp),
            });
            return (
              <LedgerPreviewRow key={movement.id} state={previews.forRow(movement.id)} columns={columns.length} details={
                <div className="transaction-detail">
                  <b>Transfer details</b>
                  <dl className="ledger-detail-fields">
                    <div><dt>Transaction hash</dt><dd><code>{movement.hash}</code></dd></div>
                    <div><dt>From</dt><dd><code>{movement.from || 'Not reported'}</code></dd></div>
                    <div><dt>To</dt><dd><code>{movement.to || 'Not reported'}</code></dd></div>
                    <div><dt>Token contract</dt><dd><TokenContract address={movement.tokenAddress} symbol={movement.token} /></dd></div>
                    <div><dt>Protocol</dt><dd>{movement.protocol}</dd></div>
                    <div><dt>USD valuation</dt><dd>{price === null ? 'Unavailable' : <>{preciseUsd(price)}{movement.usdPriceSource === 'alchemy-daily' ? ' (historical daily price)' : ''}</>}</dd></div>
                  </dl>
                </div>
              }>
                {(button) => {
                  const row = cells(button);
                  return columns.map((column) => <TableCell key={column}>{row[column]}</TableCell>);
                }}
              </LedgerPreviewRow>
            );
          })}
          {!filtered.length && <TableRow><TableCell colSpan={columns.length} className="ledger-empty">No token movements match these filters.</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Pager page={currentPage} total={filtered.length} pageSize={pageSize} compact={isOverview} onChange={(value) => { setPage(value); previews.clear(); }} />
    </section>
  );
}

export function TokenMovementsPanel({ data }: { data: WalletData }) {
  const [page, setPage] = useState(0);
  const tokenNames = new Map(data.holdings.map(({ tokenAddress, symbol, name }) => [tokenKey(tokenAddress, symbol), name]));
  const heldKeys = new Set(currentHoldings(data).map(({ tokenAddress, symbol }) => tokenKey(tokenAddress, symbol)));
  const byAsset = new Map<string, MovementAsset>();
  let pricedCount = 0;
  let unpricedCount = 0;
  for (const movement of data.movements) {
    const key = tokenKey(movement.tokenAddress, movement.token);
    const asset = byAsset.get(key) ?? {
      key, symbol: movement.token, tokenAddress: movement.tokenAddress,
      incoming: 0, outgoing: 0, incomingUsd: 0, outgoingUsd: 0,
    };
    const price = movementPrice(movement);
    const amount = Math.abs(movement.amount);
    if (amount > 0) {
      if (price === null) unpricedCount += 1;
      else pricedCount += 1;
    }
    if (movement.direction === 'in') {
      asset.incoming += amount;
      asset.incomingUsd += price ?? 0;
    } else {
      asset.outgoing += amount;
      asset.outgoingUsd += price ?? 0;
    }
    byAsset.set(key, asset);
  }
  const assets = [...byAsset.values()].sort((a, b) =>
    (b.incomingUsd + b.outgoingUsd) - (a.incomingUsd + a.outgoingUsd) || a.symbol.localeCompare(b.symbol),
  );
  const totalIn = assets.reduce((total, asset) => total + asset.incomingUsd, 0);
  const totalOut = assets.reduce((total, asset) => total + asset.outgoingUsd, 0);
  const chartItems = assets.filter(({ key, incomingUsd, outgoingUsd }) => heldKeys.has(key) && (incomingUsd > 0 || outgoingUsd > 0))
    .map(({ key, symbol, incomingUsd, outgoingUsd }) => ({ id: key, label: symbol, incoming: incomingUsd, outgoing: outgoingUsd }));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(assets.length / MOVEMENT_PAGE_SIZE) - 1));
  const estimates = pricedCount > 0 && unpricedCount > 0 ? 'Estimated USD totals from priced movements' : 'Estimated totals in USD';
  return (
    <div className="token-movements-view">
      <div className="design-split movement-charts">
        <AllocationCard data={data} />
        <DualFlowChart
          title="Token movement"
          subtitle="Inflow vs outflow for current holdings"
          items={chartItems}
          limit={6}
          compactAxis
          emptyMessage={!hasBalanceSnapshot(data) ? 'Current balances are unavailable.' : 'No priced movements were found for currently held tokens.'}
        />
      </div>
      <MovementPanel movements={data.movements} walletAddress={data.address} tokenNames={tokenNames} />
      <section className="panel movement-summary">
        <div className="panel-heading"><div><h2>Movement summary</h2><p>{estimates} · Rows show token amounts</p></div></div>
        <div className="movement-totals">
          {([['Total incoming', totalIn], ['Total outgoing', totalOut], ['Total net', totalIn - totalOut]] as const).map(([label, value]) => (
            <div key={label}><span>{label}</span><strong>{pricedCount ? <CountUp amount={value} format={usd} /> : 'Unavailable'}</strong></div>
          ))}
        </div>
        <Table className="ledger-table movement-summary-table">
          <caption className="sr-only">Total movements by token in token units</caption>
          <TableHeader><TableRow>{['Token', 'Incoming', 'Outgoing', 'Net'].map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {assets.slice(currentPage * MOVEMENT_PAGE_SIZE, (currentPage + 1) * MOVEMENT_PAGE_SIZE).map((asset) => {
              const net = asset.incoming - asset.outgoing;
              return (
                <TableRow key={asset.key}>
                  <TableCell><MovementToken tokenAddress={asset.tokenAddress} symbol={asset.symbol} name={tokenNames.get(asset.key)} /></TableCell>
                  <TableCell>{quantity(asset.incoming)}</TableCell>
                  <TableCell>{quantity(asset.outgoing)}</TableCell>
                  <TableCell>{net > 0 ? '+' : ''}{quantity(net)}</TableCell>
                </TableRow>
              );
            })}
            {!assets.length && <TableRow><TableCell colSpan={4} className="ledger-empty">No token movements were returned.</TableCell></TableRow>}
          </TableBody>
        </Table>
        <Pager page={currentPage} total={assets.length} pageSize={MOVEMENT_PAGE_SIZE} compact onChange={setPage} />
      </section>
    </div>
  );
}

export const fundFlowMetricLabels = ['Total inflow', 'Total outflow', 'Net flow', 'Top counterparty share'] as const;

export function CounterpartiesPanel({ data }: { data: WalletData }) {
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const { rows, transactions } = useMemo(() => {
    const labels = new Map(data.flows.map((flow) => [flow.name.toLowerCase(), flow.label]));
    const transactions = new Map(data.transactions.map((transaction) => [transaction.hash.toLowerCase(), transaction]));
    const wallet = data.address.toLowerCase();
    const byAddress = new Map<string, { address: string; label?: string; hashes: Set<string>; movements: Movement[] }>();
    function add(otherAddress: string | null | undefined, hash: string, movement?: Movement) {
      const address = otherAddress?.trim().toLowerCase();
      if (!address || address === wallet || !/^0x[0-9a-f]{40}$/.test(address) || /^0x0{40}$/.test(address) || !hash) return;
      const row = byAddress.get(address) ?? { address, label: labels.get(address), hashes: new Set<string>(), movements: [] };
      row.hashes.add(hash.toLowerCase());
      if (movement) row.movements.push(movement);
      byAddress.set(address, row);
    }
    for (const transaction of transactions.values()) {
      if (transaction.successful === false) continue;
      if (transaction.fromAddress?.toLowerCase() === wallet) add(transaction.toAddress, transaction.hash);
      if (transaction.toAddress?.toLowerCase() === wallet) add(transaction.fromAddress, transaction.hash);
    }
    for (const movement of data.movements) {
      if (transactions.get(movement.hash.toLowerCase())?.successful === false) continue;
      const otherAddress = movement.direction === 'in' ? movement.from : movement.to;
      add(movement.counterparty || otherAddress, movement.hash, movement);
    }
    return {
      rows: [...byAddress.values()].sort((a, b) => b.hashes.size - a.hashes.size || a.address.localeCompare(b.address)),
      transactions,
    };
  }, [data]);

  const term = query.trim().toLowerCase();
  const filtered = rows.filter(({ address, label }) => matchesSearch(term, address, label));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / COUNTERPARTY_PAGE_SIZE) - 1));
  const selectedRow = rows.find((row) => row.address === selected);
  const selectedTransactions = [...(selectedRow?.hashes ?? [])].flatMap((hash) => transactions.get(hash) ?? []);
  const transferOnly = selectedRow?.movements.filter(({ hash }) => !transactions.has(hash.toLowerCase())) ?? [];
  return <section className="panel flow-panel counterparty-directory">
      <div className="panel-heading">
        <h2>Counterparties</h2>
        <LedgerSearchMenu label="Search counterparties" query={query} onChange={(value) => { setQuery(value); setPage(0); }} />
      </div>
      <Table className="ledger-table counterparty-table">
        <caption className="sr-only">Addresses linked to the wallet in the available transactions and transfers.</caption>
        <TableHeader><TableRow>
          <TableHead scope="col">Counterparty</TableHead><TableHead scope="col">Interactions</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {filtered.slice(currentPage * COUNTERPARTY_PAGE_SIZE, (currentPage + 1) * COUNTERPARTY_PAGE_SIZE).map((row) => <TableRow key={row.address}>
            <TableCell><button type="button" className="flow-counterparty counterparty-link" aria-label={`View transactions for ${row.address}`} title={row.address} onClick={() => setSelected(row.address)}>
              {row.label && <b>{row.label}</b>}<small>{shortAddress(row.address)}</small>
            </button></TableCell>
            <TableCell>{formatCount(row.hashes.size)}</TableCell>
          </TableRow>)}
          {!filtered.length && <TableRow><TableCell colSpan={2} className="ledger-empty">
            {term ? 'No counterparties match your search.' : 'No counterparty addresses were found in the available activity.'}
          </TableCell></TableRow>}
        </TableBody>
      </Table>
      <Pager page={currentPage} total={filtered.length} pageSize={COUNTERPARTY_PAGE_SIZE} compact onChange={setPage} />
      <Dialog open={!!selectedRow} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="protocol-dialog">
          <DialogTitle>{selectedRow?.label || 'Counterparty transactions'}</DialogTitle>
          <DialogDescription>{selectedRow?.address}</DialogDescription>
          {selectedTransactions.length > 0 && <TransactionTable key={selected} transactions={selectedTransactions} />}
          {transferOnly.length > 0 && <MovementPanel key={`transfers-${selected}`} movements={transferOnly} title="Linked transfers" />}
        </DialogContent>
      </Dialog>
    </section>;
}

export function FundFlows({ data }: { data: WalletData }) {
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<{ address: string; direction: 'in' | 'out' } | null>(null);
  const { ranked, transferHashes } = useMemo(() => {
    const hashes = new Map<string, Set<string>>();
    for (const movement of data.movements) {
      if (!movement.counterparty || !movement.hash) continue;
      const key = movement.counterparty.toLowerCase();
      const existing = hashes.get(key) ?? new Set<string>();
      existing.add(movement.hash.toLowerCase());
      hashes.set(key, existing);
    }
    return {
      ranked: [...data.flows].sort((a, b) => (b.incoming + b.outgoing) - (a.incoming + a.outgoing)),
      transferHashes: hashes,
    };
  }, [data.flows, data.movements]);

  const term = query.trim().toLowerCase();
  const flows = ranked.filter((flow) => matchesSearch(term, flow.name, flow.label));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(flows.length / COUNTERPARTY_PAGE_SIZE) - 1));
  const incoming = ranked.length ? ranked.reduce((sum, flow) => sum + flow.incoming, 0) : data.incoming;
  const outgoing = ranked.length ? ranked.reduce((sum, flow) => sum + flow.outgoing, 0) : data.outgoing;
  const gross = incoming + outgoing;
  const net = incoming - outgoing;
  const dedicated = ranked.some((flow) => flow.source === 'nansen-counterparties');
  const valuation = dedicated ? 'complete' : data.usdValuation ?? 'complete';
  const available = valuation !== 'unavailable';
  const share = (amount: number) => available && gross > 0 ? `${(amount / gross * 100).toFixed(1)}%` : '—';
  const top = ranked[0];
  const labelFor = (flow: WalletData['flows'][number]) => flow.label || shortAddress(flow.name);
  const chartRows = ranked.filter((flow) => flow.incoming > 0 || flow.outgoing > 0)
    .map((flow) => ({ id: flow.name, label: labelFor(flow), incoming: flow.incoming, outgoing: flow.outgoing }));
  const selectedFlow = ranked.find((flow) => flow.name === selected?.address);
  const transferDetails = selected ? data.movements.filter((movement) =>
    movement.counterparty?.toLowerCase() === selected.address.toLowerCase() && movement.direction === selected.direction,
  ) : [];

  return (
    <div className="fund-flows-view">
      <MetricCards items={[
        { label: fundFlowMetricLabels[0], value: available ? { amount: incoming, format: usd } : 'Unavailable', note: 'Received', tone: 'fund-inflow' },
        { label: fundFlowMetricLabels[1], value: available ? { amount: outgoing, format: usd } : 'Unavailable', note: 'Sent', tone: 'fund-outflow' },
        { label: fundFlowMetricLabels[2], value: available ? { amount: net, format: (value) => `${value > 0 ? '+' : ''}${usd(value)}` } : 'Unavailable', note: 'Inflow minus outflow', tone: 'fund-net' },
        { label: fundFlowMetricLabels[3], value: top && available && gross > 0 ? { amount: top.incoming + top.outgoing, format: share } : top ? '—' : 'Unavailable', note: top ? labelFor(top) : undefined },
      ]} />

      <DualFlowChart
        title="Flow by counterparty"
        subtitle={valuation === 'partial' ? 'Incoming and outgoing USD totals for priced movements' : 'Incoming and outgoing USD totals'}
        items={chartRows}
        unavailable={!available}
        limit={6}
        compactAxis
      />

      <section className="panel flow-panel">
        <div className="panel-heading">
          <h2>Counterparties</h2>
          <LedgerSearchMenu label="Search counterparties" query={query} onChange={(value) => { setQuery(value); setPage(0); setSelected(null); }} />
        </div>
        <Table className="ledger-table flow-table">
          <caption className="sr-only">Fund flows by counterparty, valued in USD</caption>
          <TableHeader><TableRow>
            {['Counterparty', 'Incoming', 'Outgoing', 'Transactions', 'Share of flow'].map((label) => <TableHead key={label}>{label}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>
            {flows.slice(currentPage * COUNTERPARTY_PAGE_SIZE, (currentPage + 1) * COUNTERPARTY_PAGE_SIZE).map((flow) => {
              const count = flow.interactionCount ?? transferHashes.get(flow.name.toLowerCase())?.size;
              return (
                <TableRow key={flow.name}>
                  <TableCell><div className="flow-counterparty" title={flow.name}>
                    <b>{flow.label || 'Unlabelled'}</b><small>{shortAddress(flow.name)}</small>
                  </div></TableCell>
                  {(['in', 'out'] as const).map((direction) => {
                    const value = direction === 'in' ? flow.incoming : flow.outgoing;
                    const pressed = selected?.address === flow.name && selected.direction === direction;
                    return <TableCell key={direction}>
                      {value > 0 && available
                        ? <button type="button" className="flow-value-button" aria-pressed={pressed}
                            onClick={() => setSelected(pressed ? null : { address: flow.name, direction })}>{usd(value)}</button>
                        : available ? usd(value) : '—'}
                    </TableCell>;
                  })}
                  <TableCell title={flow.interactionCount !== undefined ? 'Provider-reported activity count' : undefined}>{count?.toLocaleString() ?? '—'}</TableCell>
                  <TableCell>{share(flow.incoming + flow.outgoing)}</TableCell>
                </TableRow>
              );
            })}
            {!flows.length && <TableRow><TableCell colSpan={5} className="ledger-empty">
              {term ? 'No counterparties match your search.' : 'No counterparty flows were available.'}
            </TableCell></TableRow>}
          </TableBody>
        </Table>
        <Pager page={currentPage} total={flows.length} pageSize={COUNTERPARTY_PAGE_SIZE} compact onChange={setPage} />
      </section>

      {selected && selectedFlow && (
        <div className="flow-selection">
          <span>{selected.direction === 'in' ? 'Incoming from' : 'Outgoing to'} <b>{labelFor(selectedFlow)}</b></span>
          <button type="button" className="secondary" onClick={() => setSelected(null)}>Close transfers</button>
        </div>
      )}
      {selected && selectedFlow && <MovementPanel
        key={`${selected.address}-${selected.direction}`}
        movements={transferDetails}
        title="Transfers behind these flows"
        subtitle={`Showing available ${selected.direction === 'in' ? 'incoming transfers from' : 'outgoing transfers to'} ${labelFor(selectedFlow)}.`}
      />}
    </div>
  );
}
