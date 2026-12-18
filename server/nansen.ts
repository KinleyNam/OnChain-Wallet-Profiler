import { NansenClient, NansenRequestError, type NansenCredentials } from './nansen-client';
import {
  analysisIdFor,
  ANALYSIS_TTL_SECONDS,
  type AnalysisRecord,
} from './analysis';
import { classify } from './classification';
import { buildClassificationEvidence, type VerifiedWalletEvidence } from './classification-evidence';
import { attachProfileTransactions } from './profile-transactions';
import {
  CLASSIFICATION_RULE_VERSION,
  MAPPING_VERSION,
} from './classification-rules';
import {
  protocolDefinitions,
  type Movement,
  type ProtocolUsage,
  type Transaction,
  type WalletData,
} from '../lib/wallet-data';
import { collectPageReceipts, type VerifiedReceipt } from './alchemy';
import { ETHEREUM_START_DATE } from '../lib/lifetime';
import {
  extractDefiActions,
  extractStakingPositions,
  reconstructRetainedHoldings,
  type PipelineTransaction,
} from './profile-pipelines';

const API = 'https://api.nansen.ai/api/v1/profiler/address';
const DEFI_API = 'https://api.nansen.ai/api/v1/portfolio/defi-holdings';
const DEX_API = 'https://api.nansen.ai/api/v1/profiler/dex-trades';
const DAY = 86_400_000;
const PAGINATION = {
  'current-balance': { perPage: 1000, maxPages: 10 },
  'historical-balances': { perPage: 1000, maxPages: null },
  counterparties: { perPage: 1000, maxPages: 10 },
} as const;
type Page<T> = { data: T[]; pagination?: { is_last_page?: boolean } };
type Balance = {
  token_address: string;
  token_symbol: string;
  token_name: string;
  token_amount: number | string;
  price_usd: number | string;
  value_usd: number | string;
};
type TokenInfo = {
  token_address?: string;
  token_symbol: string;
  token_amount: number | string;
  value_usd: number | string;
  from_address: string;
  to_address: string;
  from_address_label?: string | string[];
  to_address_label?: string | string[];
};
type NansenTransaction = {
  transaction_hash: string;
  block_timestamp: string;
  method: string;
  source_type: string;
  volume_usd: number | string;
  tokens_sent: TokenInfo[];
  tokens_received: TokenInfo[];
};
type NansenHistoricalBalance = {
  block_timestamp: string;
  token_address: string;
  token_symbol: string;
  token_amount: number | string;
  value_usd: number | string;
};
type NansenCounterparty = {
  counterparty_address: string;
  counterparty_address_label?: string[];
  interaction_count: number | string;
  volume_in_usd: number | string;
  volume_out_usd: number | string;
};
type NansenPnlSummary = {
  traded_token_count: number | string;
  traded_times: number | string;
  realized_pnl_usd: number | string;
  realized_pnl_percent: number | string;
  win_rate: number | string;
};
type NansenDexTrade = {
  block_timestamp: string;
  transaction_hash: string;
  trader_address: string;
  token_bought_address: string;
  token_sold_address: string;
};
type NansenDefiHoldings = {
  protocols?: Array<{
    protocol_name: string;
    chain: string;
    total_value_usd: number | string;
    total_assets_usd: number | string;
    total_debts_usd: number | string;
    total_rewards_usd: number | string;
    tokens?: Array<{ position_type?: string }>;
  }>;
};

type Enrichment = {
  historicalBalances?: NansenHistoricalBalance[];
  counterparties?: NansenCounterparty[];
  pnlSummary?: NansenPnlSummary;
  defiHoldings?: NansenDefiHoldings;
  receipts?: VerifiedReceipt[];
};

function number(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function reportedNumber(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function tokenColor(identity: string) {
  let hash = 0;
  for (const character of identity.toLowerCase()) {
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  }
  return `hsl(${hash % 360} 70% 68%)`;
}

async function request<T>(
  key: NansenClient,
  endpoint: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Page<T>> {
  const response = await key.request(`${API}/${endpoint}`, payload, endpoint, signal);
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== 'object' ||
    !('data' in result) ||
    !Array.isArray(result.data)
  ) {
    throw new Error(`Nansen ${endpoint} returned an invalid response.`);
  }
  return result as Page<T>;
}

async function requestJson<T>(
  key: NansenClient,
  url: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await key.request(url, payload, 'enrichment', signal);
  return (await response.json()) as T;
}

async function allPages<T>(
  key: NansenClient,
  endpoint: keyof typeof PAGINATION,
  body: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const { perPage, maxPages } = PAGINATION[endpoint];
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    if (maxPages !== null && page > maxPages) {
      throw new Error(
        `Nansen ${endpoint} exceeded the ${maxPages * perPage}-record retrieval limit; analysis was not saved.`,
      );
    }
    const response = await request<T>(key, endpoint, {
      ...body,
      pagination: { page, per_page: perPage },
    }, signal);
    rows.push(...response.data);
    if (
      response.pagination?.is_last_page === true ||
      (response.pagination?.is_last_page === undefined && response.data.length < perPage)
    )
      return rows;
  }
}

async function transactionPages(
  key: NansenClient,
  address: string,
  from: string,
  to: string,
  signal?: AbortSignal,
  onPage?: (rows: NansenTransaction[]) => void,
) {
  const perPage = 100;
  const body = { address, chain: 'ethereum', hide_spam_token: true };
  const fetchRange = async (
    rangeFrom: string,
    rangeTo: string,
  ) => {
    const rows: NansenTransaction[] = [];
    for (let page = 1; ; page++) {
      let response: Page<NansenTransaction>;
      try {
        response = await request<NansenTransaction>(key, 'transactions', {
          ...body,
          date: { from: rangeFrom, to: rangeTo },
          pagination: { page, per_page: perPage },
        }, signal);
      } catch (error) {
        if (signal?.aborted) return { rows, complete: false, timedOut: true };
        throw error;
      }
      rows.push(...response.data);
      onPage?.(response.data);
      if (response.pagination?.is_last_page === true ||
        (response.pagination?.is_last_page === undefined && response.data.length < perPage)) {
        return { rows, complete: true };
      }
    }
  };

  const date = (day: number) => new Date(day).toISOString().slice(0, 10);
  const fetchAdaptive = async (
    rangeFrom: string,
    rangeTo: string,
  ): Promise<{ rows: NansenTransaction[]; complete: boolean; timedOut?: boolean }> => {
    try {
      return await fetchRange(rangeFrom, rangeTo);
    } catch (error) {
      const first = Date.parse(`${rangeFrom}T00:00:00Z`);
      const last = Date.parse(`${rangeTo}T00:00:00Z`);
      const days = Math.round((last - first) / DAY) + 1;
      if (!(error instanceof NansenRequestError) ||
        ![500, 502, 503, 504].includes(error.status) || days <= 30) throw error;
      const olderEnd = first + (Math.floor(days / 2) - 1) * DAY;
      console.warn(`Nansen transactions ${days}-day request failed (${error.status}); splitting the date range.`);
      const newer = await fetchAdaptive(date(olderEnd + DAY), rangeTo);
      if (!newer.complete) return newer;
      const older = await fetchAdaptive(rangeFrom, date(olderEnd));
      return { ...older, rows: [...newer.rows, ...older.rows] };
    }
  };
  return fetchAdaptive(from, to);
}

async function allDexPages(
  key: NansenClient,
  body: Record<string, unknown>,
  onLimit: () => void,
  signal?: AbortSignal,
): Promise<NansenDexTrade[]> {
  const rows: NansenDexTrade[] = [];
  const perPage = 1000;
  const maxPages = 5;
  for (let page = 1; page <= maxPages; page++) {
    const response = await requestJson<Page<NansenDexTrade>>(key, DEX_API, {
      ...body,
      pagination: { page, per_page: perPage },
    }, signal);
    rows.push(...response.data);
    if (
      response.pagination?.is_last_page === true ||
      (response.pagination?.is_last_page === undefined &&
        response.data.length < perPage)
    )
      return rows;
  }
  onLimit();
  return rows;
}

async function optional<T>(name: string, task: Promise<T>): Promise<T | undefined> {
  try {
    return await task;
  } catch (error) {
    console.warn(
      `Nansen ${name} enrichment unavailable:`,
      error instanceof Error ? error.message : 'unknown error',
    );
    return undefined;
  }
}

const PROTOCOL_CONTRACTS = new Map<string, string>([
  ['0x7a250d5630b4cf539739df2c5dacb4c659f2488d', 'Uniswap'],
  ['0xe592427a0aece92de3edee1f18e0157c05861564', 'Uniswap'],
  ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', 'Uniswap'],
  ['0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad', 'Uniswap'],
  ['0x66a9893cc07d91d95644aedd05d03f95e1dba8af', 'Uniswap'],
  ['0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2', 'Aave'],
  ['0x7d2768de32b0b80b7a3454c06bdac7a9a6dc7a9', 'Aave'],
  ['0xae7ab96520de3a18e5e111b5eaab095312d7fe84', 'Lido'],
  ['0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', 'Lido'],
]);

function labels(value: string | string[] | undefined) {
  return Array.isArray(value) ? value.join(' ') : value ?? '';
}

function namedProtocol(value: string) {
  const source = value.toLowerCase();
  if (source.includes('uniswap')) return 'Uniswap';
  if (source.includes('aave')) return 'Aave';
  if (source.includes('lido')) return 'Lido';
  return null;
}

function protocolFor(row: NansenTransaction, receipt?: VerifiedReceipt) {
  const source = [
    row.source_type,
    row.method,
    ...(row.tokens_sent ?? []).flatMap((token) => [labels(token.from_address_label), labels(token.to_address_label)]),
    ...(row.tokens_received ?? []).flatMap((token) => [labels(token.from_address_label), labels(token.to_address_label)]),
  ].join(' ');
  const named = namedProtocol(source);
  if (named) return named;
  const contract = receipt?.toAddress
    ? PROTOCOL_CONTRACTS.get(receipt.toAddress.toLowerCase())
    : undefined;
  if (contract) return contract;
  return row.source_type?.toLowerCase() === 'transfer' ? 'No protocol' : 'Unknown';
}

function protocolName(value: string) {
  const cleaned = value.trim().split(/[:|]/)[0]
    .replace(/(?:[-_ ]ethereum)$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > 60 || /^0x[a-f0-9]+$/i.test(cleaned) ||
      /^(?:unknown|wallet|contract|smart contract|token|exchange|protocol|router|pool|vault|proxy|whale|smart money|high activity)$/i.test(cleaned) ||
      /^(?:coinbase|binance|kraken|okx|bybit|kucoin|bitfinex)\b/i.test(cleaned) ||
      /\b(?:deposit address|hot wallet|cold wallet|token millionaire)\b/i.test(cleaned)) return null;
  const known = namedProtocol(cleaned);
  if (known) return known;
  return cleaned.split(' ').map((part) =>
    part === part.toLowerCase() && /^[a-z]/.test(part)
      ? part[0].toUpperCase() + part.slice(1)
      : part).join(' ');
}

function labelValues(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);
}

function protocolLikeLabel(value: string) {
  return /\b(?:router|pool|vault|protocol|staking|lending|marketplace|swap|seaport|factory)\b/i.test(value) &&
    !/^(?:coinbase|binance|kraken|okx|bybit|kucoin|bitfinex)\b/i.test(value);
}

// Display discovery is deliberately separate from VerifiedWalletEvidence. A
// Nansen label must not become a classification action.
function expandDisplayedProtocols(
  data: WalletData,
  wallet: string,
  rows: NansenTransaction[],
  counterparties: NansenCounterparty[] | undefined,
  receipts: VerifiedReceipt[] | undefined,
) {
  const byHash = new Map(rows.map((row) => [row.transaction_hash.toLowerCase(), row]));
  const receiptByHash = new Map((receipts ?? []).map((receipt) => [receipt.hash.toLowerCase(), receipt]));
  const labelsByAddress = new Map((counterparties ?? []).map((row) => [
    row.counterparty_address.toLowerCase(), row.counterparty_address_label ?? [],
  ]));
  const discovered = new Map<string, 'nansen-labeled-contract' | 'nansen-labeled-counterparty'>();
  const canonicalNames = new Map<string, string>();
  for (const transaction of data.transactions) {
    if (!['Unknown', 'No protocol'].includes(transaction.protocol)) continue;
    const receipt = receiptByHash.get(transaction.hash.toLowerCase());
    const row = byHash.get(transaction.hash.toLowerCase());
    const target = receipt?.toAddress?.toLowerCase();
    if (!row) continue;
    const verifiedCall = target && receipt?.successful &&
      receipt.fromAddress.toLowerCase() === wallet &&
      row.method && !/^transfer(?:\(|$)/i.test(row.method.trim());
    const directLabels = verifiedCall ? [
      ...(labelsByAddress.get(target) ?? []),
      ...[...(row.tokens_sent ?? []), ...(row.tokens_received ?? [])]
        .filter((token) => token.from_address?.toLowerCase() === target ||
          token.to_address?.toLowerCase() === target)
        .flatMap((token) => [
          ...labelValues(token.from_address?.toLowerCase() === target ? token.from_address_label : undefined),
          ...labelValues(token.to_address?.toLowerCase() === target ? token.to_address_label : undefined),
        ]),
    ] : [];
    const transferLabels = [
      ...(row.tokens_sent ?? [])
        .filter((token) => token.from_address?.toLowerCase() === wallet)
        .flatMap((token) => [
          ...labelValues(token.to_address_label),
          ...(labelsByAddress.get(token.to_address?.toLowerCase()) ?? []),
        ]),
      ...(row.tokens_received ?? [])
        .filter((token) => token.to_address?.toLowerCase() === wallet)
        .flatMap((token) => [
          ...labelValues(token.from_address_label),
          ...(labelsByAddress.get(token.from_address?.toLowerCase()) ?? []),
        ]),
    ].filter(protocolLikeLabel);
    const directName = directLabels.map(protocolName)
      .find((candidate): candidate is string => Boolean(candidate));
    const name = directName ?? transferLabels.map(protocolName)
      .find((candidate): candidate is string => Boolean(candidate));
    if (!name) continue;
    const canonical = canonicalNames.get(name.toLowerCase()) ?? name;
    canonicalNames.set(name.toLowerCase(), canonical);
    transaction.protocol = canonical;
    for (const movement of transaction.movements) movement.protocol = canonical;
    discovered.set(canonical, directName ? 'nansen-labeled-contract' : 'nansen-labeled-counterparty');
  }

  const eligible = data.transactions.filter((transaction) => transaction.successful !== false);
  const counts = new Map<string, number>();
  for (const transaction of eligible)
    counts.set(transaction.protocol, (counts.get(transaction.protocol) ?? 0) + 1);
  const entries: ProtocolUsage[] = protocolDefinitions.map((definition) => ({
    ...definition,
    count: counts.get(definition.name) ?? 0,
    share: eligible.length ? (counts.get(definition.name) ?? 0) / eligible.length * 100 : 0,
    evidence: 'supported-mapping',
  }));
  for (const [name, count] of counts) {
    if (entries.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) continue;
    entries.push({
      name, letter: name.slice(0, 1).toUpperCase(),
      type: discovered.get(name) === 'nansen-labeled-contract'
        ? 'Nansen-labeled contract call' : 'Nansen-labeled transfer counterparty',
      color: '#9f8ac8',
      count, share: eligible.length ? count / eligible.length * 100 : 0,
      evidence: discovered.get(name) ?? 'nansen-labeled-counterparty',
    });
  }
  data.protocols = entries
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function normalizeNansen(
  address: string,
  days: number,
  asOf: string,
  balances: Balance[],
  rows: NansenTransaction[],
  enrichment: Enrichment = {},
): WalletData {
  const normalized = address.toLowerCase();
  const end = Date.parse(asOf);
  const start = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`) - (days - 1) * DAY;
  const uniqueRows = [
    ...new Map(
      rows.map((row) => [row.transaction_hash.toLowerCase(), row]),
    ).values(),
  ];
  const receiptByHash = new Map(
    (enrichment.receipts ?? []).map((receipt) => [receipt.hash, receipt]),
  );
  const transactions: Transaction[] = uniqueRows
    .map((row) => {
      const receipt = receiptByHash.get(row.transaction_hash.toLowerCase());
      const protocol = protocolFor(row, receipt);
      const movements: Movement[] = [
        ...(row.tokens_sent ?? []).map((token, i) => ({
          token,
          direction: 'out' as const,
          i,
        })),
        ...(row.tokens_received ?? []).map((token, i) => ({
          token,
          direction: 'in' as const,
          i,
        })),
      ].map(({ token, direction, i }) => {
        const from = token.from_address ?? '';
        const to = token.to_address ?? '';
        const counterparty = direction === 'in' ? from : to;
        return {
          id: `${row.transaction_hash}:${direction}:${i}`,
          hash: row.transaction_hash,
          timestamp: row.block_timestamp,
          token: token.token_symbol || 'Unknown',
          tokenAddress: token.token_address,
          amount: number(token.token_amount),
          usd: number(token.value_usd),
          usdAvailable: number(token.token_amount) === 0 || number(token.value_usd) > 0,
          direction,
          from,
          to,
          protocol,
          counterparty,
        };
      });
      return {
        hash: row.transaction_hash,
        timestamp: row.block_timestamp,
        type: row.method || row.source_type || 'Transaction',
        protocol,
        movements,
        value: number(row.volume_usd),
        ...(receipt
          ? {
              fromAddress: receipt.fromAddress,
              toAddress: receipt.toAddress,
              successful: receipt.successful,
            }
          : {}),
      };
    })
    .filter(
      (row) =>
        Number.isFinite(Date.parse(row.timestamp)) &&
        Date.parse(row.timestamp) >= start &&
        Date.parse(row.timestamp) < end,
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const movements = transactions.flatMap((row) => row.movements);
  const countsByDay = new Map<string, number>();
  for (const transaction of transactions) {
    const day = transaction.timestamp.slice(0, 10);
    countsByDay.set(day, (countsByDay.get(day) ?? 0) + 1);
  }
  const daily = Array.from({ length: days }, (_, i) =>
    countsByDay.get(new Date(start + i * DAY).toISOString().slice(0, 10)) ?? 0,
  );
  const holdings = balances
    .map((item) => ({
      tokenAddress: item.token_address,
      symbol: item.token_symbol || 'Unknown',
      name: item.token_name || item.token_symbol || 'Unknown token',
      price: number(item.price_usd),
      color: tokenColor(item.token_address || item.token_symbol || 'unknown'),
      balance: number(item.token_amount),
      value: number(item.value_usd),
    }))
    .sort((a, b) => b.value - a.value);
  const protocolTransactionCount = transactions.filter(
    (row) => row.successful !== false,
  ).length;
  const protocols = protocolDefinitions.map((item) => {
    const count = transactions.filter(
      (row) => row.protocol === item.name && row.successful !== false,
    ).length;
    return {
      ...item,
      count,
      share: protocolTransactionCount ? (count / protocolTransactionCount) * 100 : 0,
    };
  });
  const movementIncoming = movements
    .filter((item) => item.direction === 'in')
    .reduce((sum, item) => sum + item.usd, 0);
  const movementOutgoing = movements
    .filter((item) => item.direction === 'out')
    .reduce((sum, item) => sum + item.usd, 0);
  const flowTotals = new Map<string, { name: string; incoming: number; outgoing: number }>();
  for (const movement of movements) {
    if (!movement.counterparty) continue;
    const flow = flowTotals.get(movement.counterparty) ?? {
      name: movement.counterparty,
      incoming: 0,
      outgoing: 0,
    };
    if (movement.direction === 'in') flow.incoming += movement.usd;
    else flow.outgoing += movement.usd;
    flowTotals.set(movement.counterparty, flow);
  }
  const transactionFlows = [...flowTotals.values()].map((flow) => ({
    ...flow,
    source: 'transactions' as const,
  })).sort(
    (a, b) => b.incoming + b.outgoing - a.incoming - a.outgoing,
  );
  const dedicatedFlows = enrichment.counterparties?.map((row) => ({
    name: row.counterparty_address,
    label: row.counterparty_address_label?.filter(Boolean).join(', ') || undefined,
    interactionCount: number(row.interaction_count),
    incoming: number(row.volume_in_usd),
    outgoing: number(row.volume_out_usd),
    source: 'nansen-counterparties' as const,
  })).sort((a, b) => b.incoming + b.outgoing - a.incoming - a.outgoing);
  const flows = dedicatedFlows ?? transactionFlows;
  const incoming = dedicatedFlows
    ? dedicatedFlows.reduce((sum, flow) => sum + flow.incoming, 0)
    : movementIncoming;
  const outgoing = dedicatedFlows
    ? dedicatedFlows.reduce((sum, flow) => sum + flow.outgoing, 0)
    : movementOutgoing;
  const historicalBalances = (enrichment.historicalBalances ?? []).map((row) => ({
    timestamp: row.block_timestamp,
    tokenAddress: row.token_address,
    symbol: row.token_symbol || 'Unknown',
    amount: number(row.token_amount),
    value: number(row.value_usd),
  })).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const pnlSummary = enrichment.pnlSummary;
  const rawWinRate = reportedNumber(pnlSummary?.win_rate);
  const tradePerformance = pnlSummary ? {
    tradedTokenCount: reportedNumber(pnlSummary.traded_token_count),
    tradedTimes: reportedNumber(pnlSummary.traded_times),
    realizedPnlUsd: reportedNumber(pnlSummary.realized_pnl_usd),
    realizedPnlPercent: reportedNumber(pnlSummary.realized_pnl_percent),
    winRate: rawWinRate !== null && rawWinRate >= 0 && rawWinRate <= 100
      ? (rawWinRate > 1 ? rawWinRate / 100 : rawWinRate)
      : null,
  } : null;
  const defiPositions = (enrichment.defiHoldings?.protocols ?? [])
    .filter((item) => item.chain.toLowerCase() === 'ethereum')
    .map((item) => ({
      protocol: item.protocol_name,
      chain: item.chain,
      totalValue: number(item.total_value_usd),
      totalAssets: number(item.total_assets_usd),
      totalDebts: number(item.total_debts_usd),
      totalRewards: number(item.total_rewards_usd),
      positionTypes: [...new Set((item.tokens ?? []).map((token) => token.position_type).filter((value): value is string => Boolean(value)))],
    }))
    .sort((a, b) => b.totalValue - a.totalValue);
  const oldest = transactions.at(-1)?.timestamp ?? null;
  const newest = transactions[0]?.timestamp ?? null;
  return {
    transactions,
    movements,
    daily,
    holdings,
    protocols,
    incoming,
    outgoing,
    flows,
    historicalBalances,
    tradePerformance,
    balanceSnapshotAvailable: true,
    defiPositions,
    enrichmentCoverage: {
      historicalBalances: enrichment.historicalBalances !== undefined,
      counterparties: enrichment.counterparties !== undefined,
      tradePerformance: tradePerformance !== null && Object.values(tradePerformance).some((metric) => metric !== null),
      defiPositions: enrichment.defiHoldings !== undefined,
    },
    totalBalance: holdings.reduce((sum, item) => sum + item.value, 0),
    volume: incoming + outgoing,
    counterparties: flows.length,
    firstActivity: oldest,
    lastActivity: newest,
    walletAgeDays: oldest ? Math.floor((end - Date.parse(oldest)) / DAY) : 0,
    daysSinceLastActivity: newest
      ? Math.floor((end - Date.parse(newest)) / DAY)
      : null,
    asOf,
    start: new Date(start).toISOString(),
    address: normalized,
    days,
  };
}

export async function createNansenAnalysis(
  address: string,
  periodDays: number,
  credentials: NansenCredentials,
  ethereumRpcUrl?: string,
  signal?: AbortSignal,
): Promise<AnalysisRecord> {
  const key = credentials instanceof NansenClient ? credentials : new NansenClient(credentials);
  const normalized = address.toLowerCase();
  const asOf = new Date().toISOString();
  const from = ETHEREUM_START_DATE;
  const to = asOf.slice(0, 10);
  // Balance snapshots are used for the fixed 90-day holding and staking rules.
  const historyFrom = new Date(
    Date.parse(`${to}T00:00:00Z`) - 89 * DAY,
  ).toISOString().slice(0, 10);
  const dexFrom = new Date(
    Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`) - 29 * DAY,
  )
    .toISOString()
    .slice(0, 10);
  let dexComplete = true;
  const started = performance.now();
  const timings: Record<string, number> = {};
  const timed = <T>(stage: string, task: Promise<T>) => {
    const start = performance.now();
    return task.finally(() => { timings[stage] = Math.round(performance.now() - start); });
  };
  const receiptCollector = ethereumRpcUrl ? collectPageReceipts(ethereumRpcUrl) : undefined;
  const historyTask = timed('transactionHistoryMs', transactionPages(
    key, normalized, from, to, signal,
    receiptCollector ? (rows) => receiptCollector.enqueue(rows.map((row) => row.transaction_hash)) : undefined,
  ));
  const balanceTask = timed('currentBalancesMs', allPages<Balance>(key, 'current-balance', {
    address: normalized,
    chain: 'ethereum',
    hide_spam_token: true,
  }, signal).catch((error: unknown) => {
    if (signal?.aborted) return undefined;
    throw error;
  }));

  // Fixed fan-out: five independent enrichment lanes. Each paginated lane
  // keeps just one request in flight, alongside history and current balances.
  const enrichmentTask = timed('enrichmentMs', Promise.all([
      optional(
        'historical balances',
        allPages<NansenHistoricalBalance>(key, 'historical-balances', {
          address: normalized,
          chain: 'ethereum',
          date: { from: historyFrom, to },
          filters: { hide_spam_tokens: true },
        }, signal),
      ),
      optional(
        'counterparties',
        allPages<NansenCounterparty>(key, 'counterparties', {
          address: normalized,
          chain: 'ethereum',
          date: { from, to },
          group_by: 'wallet',
          source_input: 'Combined',
          order_by: [{ field: 'total_volume_usd', direction: 'DESC' }],
        }, signal),
      ),
      optional(
        'PnL summary',
        requestJson<NansenPnlSummary>(key, `${API}/pnl-summary`, {
          address: normalized,
          chain: 'ethereum',
          date: { from, to },
        }, signal),
      ),
      optional(
        'DeFi holdings',
        requestJson<NansenDefiHoldings>(key, DEFI_API, {
          wallet_address: normalized,
        }, signal),
      ),
      optional(
        'DEX trades',
        allDexPages(key, {
          address: normalized,
          chain: 'ethereum',
          date: { from: dexFrom, to },
          order_by: [{ field: 'block_timestamp', direction: 'DESC' }],
        }, () => { dexComplete = false; }, signal),
      ),
  ]));
  const receiptTask = receiptCollector && historyTask.then((history) =>
    timed('receiptDrainMs', receiptCollector.finish(history.rows.map((row) => row.transaction_hash))),
  );

  const [balanceSnapshot, history, [historicalBalances, counterparties, pnlSummary, defiHoldings, dexTrades], receipts] =
    await Promise.all([balanceTask, historyTask, enrichmentTask, receiptTask]).catch((error: unknown) => {
      receiptCollector?.cancel();
      throw error;
    });
  const balances = balanceSnapshot ?? [];
  const { rows: transactions, complete: transactionsComplete, timedOut } = history;
  if (timedOut && !transactions.length) signal?.throwIfAborted();
  const classifyStarted = performance.now();
  const data = normalizeNansen(
    normalized,
    periodDays,
    asOf,
    balances,
    transactions,
    { historicalBalances, counterparties, pnlSummary, defiHoldings, receipts },
  );
  data.balanceSnapshotAvailable = balanceSnapshot !== undefined;
  data.transactionCoverage = {
    complete: transactionsComplete,
    limit: null,
    fetched: transactions.length,
    timedOut,
  };
  // These endpoints do not verify transaction initiator/status, continuous
  // balances, staking deposit history, or lifetime history.
  // Keep classifier inputs unknown until a verified source supplies them.
  const uniqueTransactionCount = new Set(
    transactions.map((row) => row.transaction_hash.toLowerCase()),
  ).size;
  const receiptCoverage =
    receipts !== undefined && receipts.length === uniqueTransactionCount;
  data.verifiedTransactionCoverage = receiptCoverage;
  const timestampByHash = new Map(
    transactions.map((row) => [row.transaction_hash.toLowerCase(), row.block_timestamp]),
  );
  const receiptByHash = new Map(
    (receipts ?? []).map((receipt) => [receipt.hash.toLowerCase(), receipt]),
  );
  const pipelineTransactions: PipelineTransaction[] = transactions.map((row) => {
    const receipt = receiptByHash.get(row.transaction_hash.toLowerCase());
    const token = (item: TokenInfo) => ({
      tokenAddress: item.token_address,
      symbol: item.token_symbol,
      amount: number(item.token_amount),
      valueUsd: number(item.value_usd),
      fromAddress: item.from_address,
      toAddress: item.to_address,
    });
    return {
      hash: row.transaction_hash.toLowerCase(),
      timestamp: row.block_timestamp,
      method: row.method || row.source_type || '',
      protocol: protocolFor(row, receipt),
      fromAddress: receipt?.fromAddress,
      successful: receipt?.successful,
      tokensSent: (row.tokens_sent ?? []).map(token),
      tokensReceived: (row.tokens_received ?? []).map(token),
    };
  });
  const dexByHash = new Map<
    string,
    { hash: string; timestamp: string; traderAddress: string; tokenIds: Set<string> }
  >();
  for (const trade of dexTrades ?? []) {
    const hash = trade.transaction_hash.toLowerCase();
    const existing = dexByHash.get(hash) ?? {
      hash,
      timestamp: trade.block_timestamp,
      traderAddress: trade.trader_address.toLowerCase(),
      tokenIds: new Set<string>(),
    };
    if (trade.token_bought_address)
      existing.tokenIds.add(`ethereum:${trade.token_bought_address.toLowerCase()}`);
    if (trade.token_sold_address)
      existing.tokenIds.add(`ethereum:${trade.token_sold_address.toLowerCase()}`);
    dexByHash.set(hash, existing);
  }
  const verifiedDexTrades = [...dexByHash.values()].map((trade) => ({
    hash: trade.hash,
    timestamp: trade.timestamp,
    traderAddress: trade.traderAddress,
    successful: receiptByHash.get(trade.hash)?.successful ?? false,
    tokenIds: [...trade.tokenIds],
  }));
  const partialActivity = !transactionsComplete || !dexComplete ||
    [...dexByHash.keys()].some((hash) => !receiptByHash.has(hash));
  const verifiedDefiActions = extractDefiActions(normalized, pipelineTransactions);
  const retainedHoldings = reconstructRetainedHoldings({
    cutoff: asOf,
    balances: balances.map((balance) => ({
      tokenAddress: balance.token_address,
      symbol: balance.token_symbol,
      amount: number(balance.token_amount),
      priceUsd: number(balance.price_usd),
      valueUsd: number(balance.value_usd),
    })),
    historical: (historicalBalances ?? []).map((balance) => ({
      timestamp: balance.block_timestamp,
      tokenAddress: balance.token_address,
      symbol: balance.token_symbol,
      amount: number(balance.token_amount),
      valueUsd: number(balance.value_usd),
    })),
    transactions: pipelineTransactions,
  });
  const verifiedStakingPositions = extractStakingPositions({
    wallet: normalized,
    cutoff: asOf,
    balances: balances.map((balance) => ({
      tokenAddress: balance.token_address,
      symbol: balance.token_symbol,
      amount: number(balance.token_amount),
      priceUsd: number(balance.price_usd),
      valueUsd: number(balance.value_usd),
    })),
    historical: (historicalBalances ?? []).map((balance) => ({
      timestamp: balance.block_timestamp,
      tokenAddress: balance.token_address,
      symbol: balance.token_symbol,
      amount: number(balance.token_amount),
      valueUsd: number(balance.value_usd),
    })),
    transactions: pipelineTransactions,
    positions: (defiHoldings?.protocols ?? [])
      .filter((position) => position.chain.toLowerCase() === 'ethereum')
      .map((position) => ({
        protocolId: position.protocol_name,
        totalValueUsd: number(position.total_value_usd),
        positionTypes: (position.tokens ?? [])
          .map((token) => token.position_type)
          .filter((value): value is string => Boolean(value)),
      })),
  });
  const verifiedThirtyDayTransactions =
    periodDays >= 30 && transactionsComplete && receiptCoverage;
  const verifiedNinetyDayHistory =
    periodDays >= 90 && transactionsComplete && receiptCoverage &&
    balanceSnapshot !== undefined && historicalBalances !== undefined;
  const verifiedStakingHistory =
    verifiedNinetyDayHistory && defiHoldings !== undefined;
  const verifiedEvidence: VerifiedWalletEvidence = {
      address: normalized,
      cutoff: asOf,
      coverage: {
        transactions30d: verifiedThirtyDayTransactions,
        transactions90d: transactionsComplete && receiptCoverage && periodDays >= 90,
        lifetimeTransactions: false,
        dexTrades30d:
          verifiedThirtyDayTransactions && !partialActivity && dexTrades !== undefined,
        defiActions30d: verifiedThirtyDayTransactions,
        holdingHistory90d: verifiedNinetyDayHistory,
        stakingPositionsAndDeposits: verifiedStakingHistory,
      },
      transactions: (receipts ?? []).map((receipt) => ({
        hash: receipt.hash,
        timestamp: timestampByHash.get(receipt.hash) ?? asOf,
        fromAddress: receipt.fromAddress,
        successful: receipt.successful,
      })),
      dexTrades: verifiedDexTrades.filter((trade) => receiptByHash.has(trade.hash)),
      defiActions: verifiedDefiActions,
      holdings: retainedHoldings,
      stakingPositions: verifiedStakingPositions,
    };
  const profiles = attachProfileTransactions(
    classify(buildClassificationEvidence(verifiedEvidence)),
    verifiedEvidence,
  );
  if (partialActivity) {
    for (const profile of profiles) {
      if (profile.status === 'NOT_ASSESSED') continue;
      profile.dataCoverage = 'incomplete';
      profile.evidence += ' Existing scoring rules applied to fetched, verified activity only; history and ratios may be partial.';
    }
  }
  expandDisplayedProtocols(data, normalized, transactions, counterparties, receipts);
  console.info('Nansen analysis timing (ms)', {
    ...timings,
    normalizationAndClassificationMs: Math.round(performance.now() - classifyStarted),
    totalMs: Math.round(performance.now() - started),
    transactions: transactions.length,
    receiptsVerified: receipts?.length ?? 0,
    historyComplete: transactionsComplete,
  });
  return {
    analysisId: analysisIdFor(normalized, periodDays),
    address: normalized,
    network: 'ethereum-mainnet',
    periodDays,
    status: 'complete',
    source: 'nansen',
    sources: receipts?.length ? ['nansen', 'alchemy'] : ['nansen'],
    generatedAt: new Date().toISOString(),
    analysisCutoff: asOf,
    providerDataCutoff: null,
    expiresAt: new Date(Date.now() + ANALYSIS_TTL_SECONDS * 1000).toISOString(),
    ruleVersion: CLASSIFICATION_RULE_VERSION,
    mappingVersion: MAPPING_VERSION,
    data,
    profiles,
    primaryProfile:
      profiles
        .filter((item) => item.assigned)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0]?.name ??
      (profiles.some((item) => item.status === 'NOT_ASSESSED')
        ? 'Not enough data to classify'
        : 'No profile matched'),
  };
}
