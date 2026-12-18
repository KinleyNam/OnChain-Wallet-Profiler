import { NansenClient, nansenKeysFromEnv } from './nansen-client';
import { ChainabuseClient, chainabuseKeysFromEnv } from './abuse-screening';
import { config } from 'dotenv';
import { createApi } from './api';
import { connectRedis, type AnalysisStore } from './store';
import { analysisIdFor } from './analysis';
import { createWalletAnalysis } from './wallet-provider';
import { fetchEthereumAddressType } from './alchemy';

config({ path: ['server/.env.local', '.env'], quiet: true });
const chainabuseKeys = chainabuseKeysFromEnv(process.env);
const chainabuseKey = chainabuseKeys.length ? new ChainabuseClient(chainabuseKeys) : undefined;
const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  console.error('REDIS_URL is required. See server/README.md.');
  process.exit(1);
}

const port = Number(process.env.API_PORT ?? process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('The API port must be a valid TCP port. Check API_PORT or PORT.');
  process.exit(1);
}

let store: AnalysisStore;
try {
  store = await connectRedis(redisUrl);
} catch {
  console.error('Could not connect to Redis. Check the server environment settings.');
  process.exit(1);
}
const nansenKeys = nansenKeysFromEnv(process.env);
const nansenKey = nansenKeys.length ? new NansenClient(nansenKeys) : undefined;
const etherscanKey = process.env.ETHERSCAN_API_KEY;
if (!nansenKey && !etherscanKey) {
  console.error('NANSEN_API_KEY or ETHERSCAN_API_KEY is required. See server/README.md.');
  await store.close();
  process.exit(1);
}
const ethereumRpcUrl = process.env.ETHEREUM_RPC_URL;
if (!ethereumRpcUrl) {
  console.warn('ETHEREUM_RPC_URL is not set; transaction sender and receipt status will not be verified.');
}
const app = createApi(store, process.env.FRONTEND_ORIGIN, {
  idFor: analysisIdFor,
  getAccountType: ethereumRpcUrl
    ? (address) => fetchEthereumAddressType(ethereumRpcUrl, address)
    : undefined,
  create: (address, periodDays) =>
    createWalletAnalysis(address, periodDays, {
      nansenKey,
      chainabuseKey,
      etherscanKey,
      ethereumRpcUrl,
    }),
}, process.env.PROFILER_ACCESS_TOKEN?.trim());
try {
  await app.listen({ host: process.env.API_HOST ?? '127.0.0.1', port });
  console.log(`Analysis API listening on port ${port}`);
} catch (error) {
  console.error('Could not start analysis API:', error instanceof Error ? error.message : 'unknown error');
  await store.close();
  process.exit(1);
}

async function shutdown() {
  await app.close();
  await store.close();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
