# CA4 Independent Test Execution Summary

**Execution date:** 10 December 2026 (Asia/Dhaka)  
**Project:** Onchain Wallet Profiler  
**Repository commit:** `0759aa91e6a3ba4ac7b442b2bde76e806865ec3b`  
**Execution tree:** the shared working tree was already dirty before this run. `server/ca4.test.ts` contained user changes and was executed as found; this task did not edit it or any application source.

The 50-case table in the supplied report records the earlier evidence state. Use the updated formal case totals below in place of that earlier summary; the original PDF pages are retained unchanged in the combined deliverable for traceability.

The deliverable DOCX and appended PDF now contain a detailed case register for every one of the 50 planned tests. The machine-readable [formal test case register](formal-test-case-register.csv) provides a row for each case and columns for all required fields.

Deliverables: `docs/CA4_Test_Execution_Deliverable.docx` and `docs/CA4_Final_Report_Testing_Updated.pdf`. The Word file is the testing update and complete case register; it is not an editable reconstruction of the report's other chapters because the primary source provided was PDF-only.

## Results

| Check | Status | Result and scope |
|---|---|---|
| Existing API/logic test suite | PASS | 10/10 `node:test` subtests passed. Fastify injection, synthetic wallet data, an in-memory `AnalysisStore`, and a simulated RPC failure were used. This is fixture-based verification, not live provider or Redis integration. |
| Lint | PASS | `npm run lint` completed with exit code 0 and no diagnostics. |
| Production build | FAIL | `npm run build` exited 1. The available Node.js 20.18.3 is below the project requirement (>=22.13.0) and Vite's supported version; Vite also could not load native Tailwind/Lightning CSS packages, and sandbox process creation returned `EPERM`. This does not isolate a source-code defect. |
| Dependency vulnerability scan | BLOCKED | `npm audit --offline` printed `found 0 vulnerabilities`; offline registry access means this is not evidence of a current complete advisory scan. No online scan was run. |
| Prior k6 health-route scenario (three executions) | PASS (limited) | The 9 December raw logs record 585, 580 and 583 requests across three 30-second runs at 5 VUs (1,748 requests total). Each run had zero failed requests; combined checks were 5,244/5,244. Per-run p95 was 79.14, 64.73 and 64.31 ms; maximum latency was 230.91, 114.62 and 379.46 ms. All covered only local `GET /api/v1/health`, with Redis connected. They do not establish wallet-analysis performance. |
| Frontend smoke evidence | PASS (limited, prior evidence) | The 9 December evidence note and screenshot show the initial profiler page and empty-wallet prompt only. Submission, results, dashboard sections, exports, error flow and responsive behaviour were not verified. |
| Live provider, Redis and full browser integration | NOT RUN | No Nansen, Etherscan, Alchemy, access-token, frontend-origin or Redis environment variables were present; no local Redis process was detected. No browser automation suite is installed. |

### Formal test-plan case totals

These totals apply to the 50 cases in the supplied report. A case is marked PASS only where its full planned scenario was exercised. Partial checks remain documented under the individual subtests above and do not count a broader case as passed.

| Category | Total | PASS | FAIL | BLOCKED | NOT RUN |
|---|---:|---:|---:|---:|---:|
| Frontend | 10 | 0 | 0 | 0 | 10 |
| Backend | 14 | 5 | 0 | 0 | 9 |
| Blockchain/API integration | 8 | 0 | 0 | 0 | 8 |
| Unit | 9 | 1 | 0 | 0 | 8 |
| User acceptance | 7 | 0 | 0 | 0 | 7 |
| Performance | 2 | 1 | 0 | 0 | 1 |
| **Total** | **50** | **7** | **0** | **0** | **43** |

The five backend cases fully covered are BE-02, BE-05, BE-10, BE-13 and BE-14. The unit case fully covered is UT-09. PERF-02 is the health-route k6 scenario, repeated in three executions. Other executed assertions overlap with planned scenarios but do not complete every planned step or data boundary; those cases remain NOT RUN. The build, lint and dependency-audit commands are separate validation checks and are not included in the 50-case plan totals.

The earlier 9 December k6 summary JSON files contain inconsistent `http_req_failed` and threshold fields (the aggregate rate is 0 while the summary counts every request as a failure). Across all three raw `.log` files, the runs report 0% failed requests and passing thresholds. The interpretation above uses the raw terminal logs, identifies this artifact inconsistency, and does not treat the JSON summary metrics as authoritative. The supplied report's 79.15 ms p95 also differs slightly from the raw smoke log's 79.14 ms; the raw log value is retained here.

## Automated subtest register

For each row, the common execution fields are: category as shown; build/commit `0759aa91e6a3ba4ac7b442b2bde76e806865ec3b` plus the pre-existing dirty working tree; execution date 2026-12-10; Windows workspace with Node.js 20.18.3/npm 11.6.2; synthetic address `0x` plus 40 `a` characters and fixed timestamps, except where noted; `npm run test:api` with existing fixture code; evidence `api-tests-2026-12-10.log`.

| Test ID | Category | Preconditions and steps | Expected result | Actual result | Status |
|---|---|---|---|---|---|
| API-01 | Backend functional | Inject create, activity, refresh, transactions, JSON export and PDF export requests into Fastify with a fake store. Include malformed address and limit 101. | Invalid input/bounds rejected; valid create/reuse/refresh and exports return expected data and PDF. | Invalid address and limit returned 400; valid create returned 201; reuse was true; activity was `[0,0]`; refresh was non-reused; JSON address matched; PDF had `application/pdf` and at least one page. | PASS |
| API-02 | Backend error/cache fixture | Seed fake cache; simulate account-check RPC failure; create then refresh. | Cached record is reused; failed refresh returns mapped error and retains cached record. | Reuse was true; refresh returned 503; prior record remained readable. RPC failure was simulated, not live. | PASS |
| API-03 | Security/API fixture | Seed fake cache; request without token, with wrong origin, then correct token and origin. | 401, 403, then 200. | Observed 401, 403, 200. | PASS |
| API-04 | Security/API fixture | Send 10 refreshes, then an 11th from one injected client identity. | First 10 accepted; excess request rate-limited. | First 10 returned 201; 11th returned 429. | PASS |
| UNIT-01 | Risk indicator | Supply one transfer and same-symbol movements at two distinct contract addresses. | Single activity does not produce repetition risk; symbols alone do not merge contracts. | Aggregate indicator score was 0. | PASS |
| UNIT-02 | Evidence qualification | Supply existing wstETH balance and a wrap call without a wallet-initiated deposit. | Existing holding may be active, but no verified deposit is inferred. | `active` was true; `verifiedDepositAt` was null. | PASS |
| UNIT-03 | Behavioural classification | Evaluate DeFi participation at four and five transactions with the same other evidence. | Below minimum is unassigned; exact threshold is assigned. | Score remained 60; statuses were `NOT_ASSIGNED` at four and `ASSIGNED` at five. | PASS |
| UNIT-04 | Missing evidence | Classify with only the cutoff and no required evidence. | All five profiles remain not assessed with null scores. | Five profiles returned; all were `NOT_ASSESSED` with null scores. | PASS |
| UNIT-05 | Holding threshold | Evaluate 10 starting units, 8 current, 2 outgoing; then test 7.99 current and 2.01 outgoing. | Exact limits qualify; falling below retention or exceeding outgoing limit rejects. | Exact boundary qualified; both boundary violations rejected. | PASS |
| UNIT-06 | Risk indicator | Supply eight transactions one minute apart. | Burst signal is detected and assessed at the eight-in-ten-minute boundary. | Signal was detected and assessed; total score was 17. | PASS |

These 10 subtests are separate run records and should not be read as complete execution of the report's larger planned cases. In particular, they do not cover all classifier families, six risk-signal boundaries, transaction deduplication, provider normalisation, cache TTL/Redis fallback, or pagination success/offset boundaries.

## Outstanding checks

- **NOT RUN:** live Nansen retrieval; Etherscan fallback; Alchemy receipt enrichment; provider timeout/retry/throttle behaviour; Redis connectivity, expiry and recovery; live analysis endpoint; production/deployment check; complete dashboard workflow; wallet submission and result rendering; PDF/JSON downloads through the browser; responsive layout; complete security review.
- **BLOCKED:** production build validation in this runtime and a current online dependency vulnerability audit.
- **FAIL:** build command did not complete in the current environment. No application-code change was made in response.
- **No evidence of:** user acceptance, client sign-off, production deployment, real-world classification accuracy, or defect closure.

## Source preservation

The task began with `server/ca4.test.ts` modified and `.codex/` and `docs/` untracked. Those pre-existing changes were preserved. This task did not edit frontend/backend source, routes, configuration, dependencies, or the existing test file. New artifacts are confined to `docs/ca4-testing-evidence/` and the report deliverables under `docs/`.
