const RECEIPT_BATCH_SIZE = 100;
const RECEIPT_RETRY_ATTEMPTS = 6;
const RECEIPT_RETRY_DELAY_MS = 1_000;
export const MAX_RECEIPTS_PER_ANALYSIS = 100_000;

export type EthereumAddressType = 'externally-owned-account' | 'smart-contract';

export type VerifiedReceipt = {
  hash: string;
  fromAddress: string;
  toAddress: string | null;
  successful: boolean;
};

type RpcReceipt = {
  transactionHash: string;
  from: string;
  to: string | null;
  status: string;
};

type RpcResponse = {
  id: number;
  result?: RpcReceipt | null;
  error?: { message?: string };
};

export async function fetchEthereumAddressType(
  rpcUrl: string,
  address: string,
): Promise<EthereumAddressType> {
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getCode',
      params: [address, 'latest'],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`Ethereum account-type request failed (${response.status}).`);
  const body = (await response.json()) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (body.error)
    throw new Error(
      `Ethereum account-type request failed: ${body.error.message ?? 'unknown RPC error'}.`,
    );
  if (typeof body.result !== 'string')
    throw new Error('Ethereum account-type response was invalid.');
  const code = body.result.toLowerCase();
  return code === '0x' || code === '0x0'
    ? 'externally-owned-account'
    : 'smart-contract';
}

function retryableStatus(status: number) {
  return status === 429 || status >= 500;
}

function retryableRpcError(message = '') {
  return /capacity|compute units|rate limit|too many requests|temporar|timeout|try again/i.test(
    message,
  );
}

export function collectPageReceipts(rpcUrl: string) {
  const controller = new AbortController();
  const queued = new Set<string>();
  const verified = new Map<string, VerifiedReceipt>();
  let work = Promise.resolve();
  let providerFailed = false;

  return {
    enqueue(hashes: string[]) {
      const batch: string[] = [];
      for (const hash of hashes) {
        const normalized = hash.toLowerCase();
        if (queued.has(normalized) || queued.size >= MAX_RECEIPTS_PER_ANALYSIS) continue;
        queued.add(normalized);
        batch.push(normalized);
      }
      if (!batch.length) return;
      work = work.then(async () => {
        if (controller.signal.aborted || providerFailed) return;
        try {
          for (const receipt of await fetchVerifiedReceipts(rpcUrl, batch, undefined, controller.signal)) {
            verified.set(receipt.hash, receipt);
          }
        } catch {
          providerFailed = true;
          console.warn('Ethereum receipt verification stopped after an RPC error.');
        }
      });
    },
    async finish(hashes: string[]) {
      // Verification already ran during retrieval. Allow the remaining batches
      // the same additional budget previously allotted after history retrieval.
      const deadline = setTimeout(() => controller.abort(), 25_000);
      try {
        await work;
      } finally {
        clearTimeout(deadline);
      }
      // Failed date ranges can be fetched again by Nansen. Only receipts for
      // hashes in the final history may contribute to classification.
      return [...new Set(hashes.map((hash) => hash.toLowerCase()))]
        .flatMap((hash) => verified.get(hash) ?? []);
    },
    cancel() {
      controller.abort();
    },
  };
}

export async function fetchVerifiedReceipts(
  rpcUrl: string,
  hashes: string[],
  retryDelayMs = RECEIPT_RETRY_DELAY_MS,
  signal?: AbortSignal,
): Promise<VerifiedReceipt[]> {
  const unique = [...new Set(hashes.map((hash) => hash.toLowerCase()))];
  if (unique.length > MAX_RECEIPTS_PER_ANALYSIS) {
    throw new Error(
      `Receipt verification is limited to ${MAX_RECEIPTS_PER_ANALYSIS.toLocaleString('en-US')} transactions per analysis.`,
    );
  }
  const receipts = new Map<string, VerifiedReceipt>();
  let stopReason: string | undefined;
  batches: for (let start = 0; start < unique.length; start += RECEIPT_BATCH_SIZE) {
    let pending = unique.slice(start, start + RECEIPT_BATCH_SIZE);
    const batchSize = pending.length;
    for (let attempt = 0; pending.length && attempt < RECEIPT_RETRY_ATTEMPTS; attempt++) {
      let response: Response;
      let body: RpcResponse[] | undefined;
      try {
        if (attempt > 0) await wait(retryDelayMs * 2 ** (attempt - 1), undefined, { signal });
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(30_000);
        response = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            pending.map((hash, index) => ({
              jsonrpc: '2.0',
              id: index,
              method: 'eth_getTransactionReceipt',
              params: [hash],
            })),
          ),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (response.ok) body = await response.json() as RpcResponse[];
      } catch (error) {
        if (signal?.aborted) {
          stopReason = 'receipt verification time budget expired';
          break batches;
        }
        const transient = error instanceof Error &&
          /abort|timeout|network|fetch failed|socket|connection/i.test(
            `${error.name} ${error.message}`,
          );
        if (transient && attempt === 0) continue;
        if (transient && receipts.size) {
          stopReason = 'RPC connection error or timeout';
          break batches;
        }
        throw error;
      }
      if (!response.ok) {
        if (retryableStatus(response.status) && attempt + 1 < RECEIPT_RETRY_ATTEMPTS)
          continue;
        if (retryableStatus(response.status) && receipts.size) {
          stopReason = `RPC returned HTTP ${response.status}`;
          break batches;
        }
        throw new Error(`Ethereum receipt request failed (${response.status}).`);
      }
      if (!Array.isArray(body))
        throw new Error('Ethereum receipt response was invalid.');
      const byId = new Map(body.map((item) => [item.id, item]));
      const retry: string[] = [];
      for (let index = 0; index < pending.length; index++) {
        const hash = pending[index];
        const item = byId.get(index);
        if (item?.result) {
          receipts.set(hash, {
            hash: item.result.transactionHash.toLowerCase(),
            fromAddress: item.result.from.toLowerCase(),
            toAddress: item.result.to?.toLowerCase() ?? null,
            successful: Number.parseInt(item.result.status, 16) === 1,
          });
          continue;
        }
        if (item?.error && !retryableRpcError(item.error.message)) {
          throw new Error(
            `Ethereum receipt request failed: ${item.error.message ?? 'unknown RPC error'}.`,
          );
        }
        retry.push(hash);
      }
      pending = retry;
    }
    if (pending.length === batchSize) {
      if (receipts.size) {
        stopReason = 'RPC returned no receipts for a batch after retries';
        break;
      }
      throw new Error(
        `No verified receipt was returned for ${pending[0]} after retrying provider limits.`,
      );
    }
  }
  if (receipts.size < unique.length) {
    const reason = stopReason ? ` Stopped early: ${stopReason}.` : ' Some receipts were still unavailable after retries.';
    console.warn(`Ethereum receipt verification: ${receipts.size} of ${unique.length} verified, ${unique.length - receipts.size} unavailable.${reason}`);
  }
  return unique.flatMap((hash) => {
    const receipt = receipts.get(hash);
    return receipt ? [receipt] : [];
  });
}
import { setTimeout as wait } from 'node:timers/promises';

