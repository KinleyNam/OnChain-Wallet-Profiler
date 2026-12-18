# Analysis API

The backend serves Ethereum wallet analyses at `/api/v1` on port 3001. Nansen and Etherscan are queried independently so a failed provider does not discard successful results from the other. Nansen supplies detailed activity, historical balances, and current DeFi positions. Etherscan supplies lifetime Ethereum transactions plus ERC-20 transfer history. Alchemy verifies Nansen transaction receipts and supplies daily historical prices for movements that the selected provider did not value. Unpriced positive transfers remain marked unavailable rather than appearing as confirmed $0 movements. Completed snapshots are cached in Redis for 10 minutes.

## Activity, refresh and export

- `GET /api/v1/analyses/:id/activity` returns daily UTC transaction counts, the snapshot dates, and transaction coverage.
- `POST /api/v1/analyses/:id/refresh` reruns a saved analysis. If the refresh fails, the previous snapshot remains available until its normal expiry.
- `GET /api/v1/analyses/:id/export` exports the full snapshot as JSON. Add `?format=pdf` for a PDF summary of the profile, evidence, and activity indicators.

New and refreshed analyses are limited to 10 requests per IP per minute and three concurrent analyses per API process. Cached lookups can still return results immediately. Behind a reverse proxy, configure the ingress to preserve per-client limits or apply equivalent throttling there.

Wallet analysis is open to visitors by default. For a private deployment, set `PROFILER_ACCESS_TOKEN` in the backend environment to a random shared access token. The frontend keeps an entered token in memory for the open page. Configure `FRONTEND_ORIGIN` to the frontend's exact origin and terminate HTTPS at the production hosting layer. `/api/v1/health` remains available to the host's health checks.

Run `npm run check` locally for lint, the fixture-based API tests, and the production build. The fixture tests require no provider keys or Redis connection.

## Local setup

1. Start a local Redis instance or create a Redis Cloud database.
2. Copy `server/.env.example` to `server/.env.local` and set `REDIS_URL` plus the available provider keys. This local file is ignored by Git. Use `rediss://` if TLS is enabled by your Redis provider.
3. In separate terminals, run `npm.cmd run dev:api` and `npm.cmd run dev`.
4. Open `http://localhost:3000/profiler/Overview`. Vite proxies `/api` calls to the backend.

Set at least one of `NANSEN_API_KEY1` or `ETHERSCAN_API_KEY`. Check `http://127.0.0.1:3001/api/v1/health` to verify Redis connectivity.

When `ETHEREUM_RPC_URL` is configured, the API checks `eth_getCode` before cache lookup or provider retrieval. Addresses with deployed bytecode receive `422 SMART_CONTRACT_ADDRESS`; wallet analysis is limited to externally owned accounts. The frontend opens without a default address and starts an analysis only after an address is submitted or supplied explicitly in the URL.

## Endpoints

`POST /api/v1/analyses` accepts `{ "address": "0x…" }` and returns an `analysisId`. The request covers available Ethereum lifetime transaction history from mainnet's start. Balance snapshots are requested for the last 90 days because the holding and staking rules use that window. Under `/api/v1/analyses/{analysisId}`, GET paths are `/status`, `/data`, `/balances`, `/historical-balances`, `/trade-performance`, `/defi-positions`, `/transactions`, `/token-movements`, `/fund-flows`, `/protocols`, `/protocols/{protocolId}/transactions`, `/profiles`, `/profile-evidence`, `/risk-indicators`, `/retrieval-status`, and `/export`. Transaction and movement endpoints accept `limit` (1–100) and `offset`. Movements also accept `token` and `direction` (`in` or `out`). Export returns JSON.

Nansen paginates transactions and historical balances without a local record cap. Current balances and counterparties have caps of 10,000 records each. Etherscan retrieves up to 10,000 records per transaction or transfer endpoint. History that reaches its ceiling is saved with incomplete coverage; incomplete current-balance retrieval is rejected. Optional enrichment failures are recorded as unavailable and do not suppress the core wallet result. Protocols are attributed only when a returned method or source type identifies them. Unidentified activity remains unattributed. Nansen requests may consume provider credits.

Nansen requests have a 60-second per-attempt timeout and retry one time after transient network or timeout failures. Nansen also retries HTTP 500, 502, 503, and 504 once with the same key. If a transaction request over more than 30 days still fails with one of those statuses, the backend splits that range and retries the newer and older halves within the same 15-minute provider retrieval window. Etherscan calls are paced within this API process for its three-calls-per-second free-tier limit and retry transient timeouts or rate-limit responses up to two times. Provider authorization and validation errors are not retried. If Nansen remains unavailable, another configured provider can still complete the analysis.

If Redis disconnects after startup, completed analyses remain available in a bounded local cache for the remainder of their 10-minute TTL. The health endpoint reports Redis as unavailable during the interruption. On reconnection, locally cached analyses are written back to Redis. The local cache only serves the current API process while Redis is down; a shared Redis connection is still required for cross-instance cache sharing.

The classifier implements five profile rules under `classification-v1.1` and `mappings-v11`. Each result has `ASSIGNED`, `NOT_ASSIGNED`, or `NOT_ASSESSED`, a score only when its inputs are verifiable, matched rule IDs, measured variables, and missing inputs. Dormant/New Wallet keeps its score empty and records `new` or `dormant` as the reason. Alchemy receipt verification supports up to 100,000 transactions. Etherscan retrieval is capped at 10,000 records per endpoint.

The evidence pipelines use Nansen snapshots to reconstruct 90-day token retention, decoded successful Aave and Uniswap calls for DeFi actions, and current Lido positions joined to wallet-initiated deposits and balance history. Receipt verification retains already verified batches if a later Alchemy request times out, but full transaction coverage remains false. Missing pages, failed optional endpoints, or absent or incomplete receipt verification leave the affected profile `NOT_ASSESSED`. Unknown contracts and undecoded methods do not receive inferred activity credit. The Counterparties tab lists wallet and contract addresses linked to the analyzed wallet by a retrieved transaction or transfer. A provider label can describe an address. The dashboard counts unique transaction hashes per address. The protocols API and classification continue to use their own evidence.

## Deployment

Deploy the API as a persistent Node service, separately from the Vite frontend on Vercel. Use Node 22, `npm ci` to install dependencies, and `npm run start:api` to start the API. On Render, set the health check path to `/api/v1/health` and use Render's `PORT` value. Set `API_PORT` only to override the port explicitly.

Set `API_HOST=0.0.0.0`, `REDIS_URL`, the provider credentials, and `FRONTEND_ORIGIN` (the exact frontend HTTPS origin) in the backend host's environment settings. Set `VITE_API_BASE_URL` to the public HTTPS backend origin when building the frontend. Keep provider credentials in the backend environment. For an existing deployment that should be public, remove `PROFILER_ACCESS_TOKEN` from the backend service's environment and redeploy. Redis snapshots expire after 10 minutes.

Nansen credit failover: configure `NANSEN_API_KEY1` through `NANSEN_API_KEY4` in `server/.env.local` (or the backend environment). The legacy `NANSEN_API_KEY` is also supported and takes priority. Credit/payment failures retry the same request with the next key, including pagination and enrichment. Exhausted keys are skipped across analyses in the same server process for five minutes, then become eligible again; restarting the API resets this state. Ordinary rate limits, authentication failures, and permission errors do not rotate keys. If every key is exhausted, the existing Etherscan fallback applies when configured.

Nansen transaction retrieval follows pagination until the final page or the 15-minute provider deadline. Etherscan endpoints stop after 10,000 records. Retrieved partial history can still be saved with available enrichment. `wallet.transactionCoverage` (also exposed in summary and retrieval status responses) reports whether requested history is complete and uses `limit: null` for Nansen. Partial histories show a partial-data notice; existing classification rules are applied to available verified activity, with incomplete coverage disclosed.
