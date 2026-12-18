import Fastify, { type FastifyReply } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createProfilePdf } from './profile-pdf';
import {
  ANALYSIS_TTL_SECONDS,
  ETHEREUM_ADDRESS,
  type AnalysisRecord,
} from './analysis';
import type { AnalysisStore } from './store';
import { calculateIndicators } from './indicators';
import { reconcileWalletAnalysis, WalletAnalysisTimeout } from './wallet-provider';
import { lifetimeDays } from '../lib/lifetime';

type IdParams = { analysisId: string };
type ProtocolParams = IdParams & { protocolId: string };
type PageQuery = { limit?: string; offset?: string };

export function parsePagination(query: PageQuery) {
  if ((query.limit !== undefined && !/^\d+$/.test(query.limit)) ||
      (query.offset !== undefined && !/^\d+$/.test(query.offset))) return null;
  const limit = query.limit === undefined ? 50 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (limit < 1 || limit > 100 || !Number.isSafeInteger(offset)) return null;
  return { limit, offset };
}

function paginate<T>(items: T[], query: PageQuery) {
  const selected = parsePagination(query);
  if (!selected) return null;
  return {
    items: items.slice(selected.offset, selected.offset + selected.limit),
    total: items.length,
    limit: selected.limit,
    offset: selected.offset,
    nextOffset: selected.offset + selected.limit < items.length
      ? selected.offset + selected.limit
      : null,
  };
}

function summary(record: AnalysisRecord) {
  return {
    analysisId: record.analysisId,
    address: record.address,
    network: record.network,
    periodDays: record.periodDays,
    status: record.status,
    source: record.source,
    sources: record.sources ?? [record.source],
    generatedAt: record.generatedAt,
    analysisCutoff: record.analysisCutoff,
    providerDataCutoff: record.providerDataCutoff,
    expiresAt: record.expiresAt,
    ruleVersion: record.ruleVersion,
    mappingVersion: record.mappingVersion,
    primaryProfile: record.primaryProfile,
    transactionCount: record.data.transactions.length,
    transactionCoverage: record.data.transactionCoverage,
    activeDays: record.data.daily.filter((day) => day > 0).length,
    totalBalanceUSD: record.data.totalBalance,
  };
}

function analysisResponse(record: AnalysisRecord, reused: boolean, includeResults: boolean) {
  const metadata = { ...summary(record), reused };
  return includeResults ? {
    ...metadata,
    wallet: record.data,
    profiles: { primaryProfile: record.primaryProfile, items: record.profiles },
    indicators: calculateIndicators(record.data),
  } : metadata;
}

export function createApi(store: AnalysisStore, configuredOrigin: string | undefined, provider: {
  idFor: (address: string, periodDays: number) => string;
  create: (address: string, periodDays: number) => Promise<AnalysisRecord>;
  getAccountType?: (address: string) => Promise<'externally-owned-account' | 'smart-contract'>;
}, accessToken?: string) {
  const allowedOrigin = configuredOrigin?.trim().replace(/\/+$/, '');
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 });
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expectedToken = accessToken ? digest(`Bearer ${accessToken}`) : null;
  const inFlight = new Map<string, Promise<AnalysisRecord | null>>();
  const analysisRequests = new Map<string, { count: number; expires: number }>();
  const maxConcurrentAnalyses = 3;
  const analysesPerMinute = 10;
  let nextQuotaCleanup = 0;

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && allowedOrigin && origin === allowedOrigin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (request.method === 'OPTIONS') {
      return reply.code(origin && allowedOrigin && origin !== allowedOrigin ? 403 : 204).send();
    }
    if (request.url.startsWith('/api/v1/analyses')) {
      if (origin && allowedOrigin && origin !== allowedOrigin) {
        return reply.code(403).send({ error: 'This origin is not allowed.' });
      }
      if (expectedToken && !timingSafeEqual(expectedToken, digest(request.headers.authorization ?? ''))) {
        return reply.code(401).send({ code: 'ACCESS_TOKEN_REQUIRED', error: 'Enter the profiler access token to continue.' });
      }
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    const statusCode = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : 500;
    if (statusCode < 500) {
      reply.code(statusCode).send({ error: error instanceof Error ? error.message : 'Invalid request.' });
      return;
    }
    console.error('API error:', error instanceof Error ? error.message : 'unknown error');
    if (error instanceof WalletAnalysisTimeout) {
      reply.code(504).send({ code: 'ANALYSIS_TIMEOUT', error: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('Nansen credits are exhausted for all configured API keys.')) {
      reply.code(503).send({ error: message });
      return;
    }
    const nansenStatus = /^Nansen (transactions|current-balance) request failed \((\d{3})\)\.$/.exec(message);
    if (nansenStatus) {
      const [, endpoint, status] = nansenStatus;
      const reason = status === '429' ? 'Rate limit or API quota reached.'
        : status === '401' || status === '403' ? 'Check the Nansen API key and its permissions.'
        : 'The data provider could not complete the request.';
      reply.code(503).send({ error: `Nansen ${endpoint} request failed (${status}). ${reason}` });
      return;
    }
    const exceeded = /^Nansen (transactions|current-balance) exceeded the (\d+)-record retrieval limit/.exec(message);
    if (exceeded) {
      const [, endpoint, limit] = exceeded;
      reply.code(503).send({ error: endpoint === 'transactions'
        ? `This wallet has more than ${Number(limit).toLocaleString('en-US')} transactions in its available history. The provider retrieval limit was reached.`
        : `This wallet has more than ${Number(limit).toLocaleString('en-US')} asset balances, which exceeds the current retrieval limit.` });
      return;
    }
    if (/^Nansen (transactions|current-balance) returned an invalid response\.$/.test(message)) {
      reply.code(503).send({ error: 'Nansen returned an unexpected response. Try again later.' });
      return;
    }
    reply.code(503).send({ error: 'Analysis service is temporarily unavailable. Check the API terminal for the cause.' });
  });

  async function getRecord(id: string, reply: FastifyReply) {
    if (!/^[a-f0-9]{32}$/.test(id)) {
      reply.code(400).send({ error: 'Invalid analysis ID.' });
      return null;
    }
    const record = await store.get(id);
    if (!record) reply.code(404).send({ error: 'Analysis not found or expired.' });
    return record ? reconcileWalletAnalysis(record) : null;
  }

  app.get('/api/v1/health', async (_request, reply) => {
    const ready = await store.ping();
    if (!ready) reply.code(503);
    return { status: ready ? 'healthy' : 'unavailable', redis: ready ? 'connected' : 'unavailable' };
  });

  async function runAnalysis(address: string, force: boolean, ip: string, reply: FastifyReply, includeResults = false) {
    const periodDays = lifetimeDays();
    const id = provider.idFor(address, periodDays);
    const existing = force ? null : await store.get(id);
    if (existing) return analysisResponse(reconcileWalletAnalysis(existing), true, includeResults);
    const now = Date.now();
    if (now >= nextQuotaCleanup) {
      for (const [key, entry] of analysisRequests) {
        if (entry.expires <= now) analysisRequests.delete(key);
      }
      nextQuotaCleanup = now + 60_000;
    }
    const savedQuota = analysisRequests.get(ip);
    const quota = savedQuota && savedQuota.expires > now ? savedQuota : { count: 0, expires: now + 60_000 };
    if (quota.count >= analysesPerMinute) {
      return reply.header('Retry-After', String(Math.ceil((quota.expires - now) / 1000)))
        .code(429).send({ error: 'Too many analysis requests. Try again shortly.' });
    }
    quota.count++;
    analysisRequests.set(ip, quota);
    let task = inFlight.get(id);
    const reusedInFlight = Boolean(task);
    if (!task) {
      if (inFlight.size >= maxConcurrentAnalyses) {
        return reply.header('Retry-After', '10').code(429).send({ error: 'Analysis capacity is temporarily full. Try again shortly.' });
      }
      task = Promise.resolve().then(async () => {
        if (await provider.getAccountType?.(address) === 'smart-contract') {
          return null;
        }
        const record = await provider.create(address, periodDays);
        await store.put(record, ANALYSIS_TTL_SECONDS);
        return record;
      }).finally(() => inFlight.delete(id));
      inFlight.set(id, task);
    }
    const record = await task;
    if (!record) {
      return reply.code(422).send({
        code: 'SMART_CONTRACT_ADDRESS',
        accountType: 'smart-contract',
        error: 'This address is a smart contract. Behavioral wallet analysis is only available for externally owned accounts.',
      });
    }
    reply.code(201);
    return analysisResponse(includeResults ? reconcileWalletAnalysis(record) : record, reusedInFlight, includeResults);
  }

  app.post('/api/v1/analyses', async (request, reply) => {
    const body = request.body as { address?: unknown; includeResults?: unknown } | null;
    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    if (!ETHEREUM_ADDRESS.test(address)) {
      return reply.code(400).send({ error: 'Provide a valid Ethereum wallet address.' });
    }
    return runAnalysis(address, false, request.ip, reply, body?.includeResults === true);
  });

  app.post<{ Params: IdParams }>('/api/v1/analyses/:analysisId/refresh', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return runAnalysis(record.address, true, request.ip, reply);
  });

  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return summary(record);
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/status', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { analysisId: record.analysisId, status: record.status, generatedAt: record.generatedAt, analysisCutoff: record.analysisCutoff };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/data', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { analysis: summary(record), wallet: record.data };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/activity', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return {
      start: record.data.start,
      asOf: record.data.asOf,
      transactionCount: record.data.transactions.length,
      activeDays: record.data.daily.filter((count) => count > 0).length,
      daily: record.data.daily,
      transactionCoverage: record.data.transactionCoverage,
    };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/balances', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { asOf: record.data.asOf, holdings: record.data.holdings, totalBalanceUSD: record.data.totalBalance };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/historical-balances', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { available: record.data.enrichmentCoverage.historicalBalances, items: record.data.historicalBalances };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/trade-performance', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { available: record.data.enrichmentCoverage.tradePerformance, summary: record.data.tradePerformance };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/defi-positions', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { available: record.data.enrichmentCoverage.defiPositions, items: record.data.defiPositions };
  });
  app.get<{ Params: IdParams; Querystring: PageQuery }>('/api/v1/analyses/:analysisId/transactions', async (request, reply) => {
    const selected = parsePagination(request.query);
    if (!selected) return reply.code(400).send({ error: 'limit must be 1–100 and offset must be nonnegative.' });
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return paginate(record.data.transactions, request.query);
  });
  app.get<{ Params: IdParams; Querystring: PageQuery & { token?: string; direction?: string } }>('/api/v1/analyses/:analysisId/token-movements', async (request, reply) => {
    const selected = parsePagination(request.query);
    if (!selected) return reply.code(400).send({ error: 'limit must be 1–100 and offset must be nonnegative.' });
    if (request.query.direction && !['in', 'out'].includes(request.query.direction)) return reply.code(400).send({ error: 'Invalid direction.' });
    const record = await getRecord(request.params.analysisId, reply);
    if (record) {
      const items = record.data.movements.filter((movement) =>
        (!request.query.token || movement.token === request.query.token) &&
        (!request.query.direction || movement.direction === request.query.direction));
      return paginate(items, request.query);
    }
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/fund-flows', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { incomingUSD: record.data.incoming, outgoingUSD: record.data.outgoing, dedicatedCounterpartiesAvailable: record.data.enrichmentCoverage.counterparties, counterparties: record.data.flows };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/protocols', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { items: record.data.protocols };
  });
  app.get<{ Params: ProtocolParams; Querystring: PageQuery }>('/api/v1/analyses/:analysisId/protocols/:protocolId/transactions', async (request, reply) => {
    const selected = parsePagination(request.query);
    if (!selected) return reply.code(400).send({ error: 'limit must be 1–100 and offset must be nonnegative.' });
    const record = await getRecord(request.params.analysisId, reply);
    if (!record) return;
    const protocol = record.data.protocols.find((item) =>
      item.name.toLowerCase().replace(/\s+/g, '-') === request.params.protocolId.toLowerCase());
    if (!protocol) return reply.code(404).send({ error: 'Protocol not found.' });
    return { protocol: protocol.name, ...paginate(record.data.transactions.filter((transaction) => transaction.protocol === protocol.name), request.query) };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/profiles', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { primaryProfile: record.primaryProfile, items: record.profiles };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/profile-evidence', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return { ruleVersion: record.ruleVersion, mappingVersion: record.mappingVersion, analysedAt: record.generatedAt, analysisCutoff: record.analysisCutoff, expiresAt: record.expiresAt, source: record.source, items: record.profiles };
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/risk-indicators', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (record) return calculateIndicators(record.data);
  });
  app.get<{ Params: IdParams }>('/api/v1/analyses/:analysisId/retrieval-status', async (request, reply) => {
    const record = await getRecord(request.params.analysisId, reply);
    if (!record) return;
    const transactionCoverage = record.data.transactionCoverage;
    const status = transactionCoverage?.timedOut ? 'transaction-retrieval-timed-out'
      : transactionCoverage?.complete === false ? 'transaction-limit-reached' : 'retrieved-pages';
    return { source: record.source, status, transactionCoverage, recordCount: record.data.transactions.length, periodDays: record.periodDays, asOf: record.data.asOf, providerDataCutoff: record.providerDataCutoff };
  });
  app.get<{ Params: IdParams; Querystring: { format?: string } }>('/api/v1/analyses/:analysisId/export', async (request, reply) => {
    const format = request.query.format ?? 'json';
    if (format !== 'json' && format !== 'pdf') return reply.code(400).send({ error: 'Export format must be json or pdf.' });
    const record = await getRecord(request.params.analysisId, reply);
    if (record) {
      reply.header('Content-Disposition', `attachment; filename="wallet-profile-${record.analysisId}.${format}"`);
      if (format === 'pdf') return reply.type('application/pdf').send(await createProfilePdf(record));
      return { ...record, riskIndicators: calculateIndicators(record.data) };
    }
  });

  return app;
}
