from pathlib import Path
import csv
from docx import Document
from docx.shared import Inches, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from pypdf import PdfReader, PdfWriter
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
SOURCE_PDF = Path(r"C:\Users\USER\Downloads\CA4_Final_Report (4).pdf")
ADDENDUM_DOCX = ROOT / "docs" / "CA4_Test_Execution_Deliverable.docx"
ADDENDUM_PDF = ROOT / "docs" / "ca4-testing-evidence" / "full-test-execution-addendum.pdf"
FINAL_PDF = ROOT / "docs" / "CA4_Final_Report_Testing_Updated.pdf"
REGISTER_CSV = ROOT / "docs" / "ca4-testing-evidence" / "formal-test-case-register.csv"

if not SOURCE_PDF.exists():
    raise FileNotFoundError(SOURCE_PDF)
rows = [
    ("API-01", "Backend functional", "Address validation; create/reuse/refresh; activity; pagination rejection; JSON/PDF export", "400/201/reused/200/400; JSON address correct; PDF valid", "PASS"),
    ("API-02", "Backend error/cache fixture", "Cached analysis with simulated RPC failure; refresh failure", "Reused cached record; refresh 503; record retained", "PASS"),
    ("API-03", "Security/API fixture", "Missing token; wrong origin; correct token and origin", "401; 403; 200", "PASS"),
    ("API-04", "Security/API fixture", "Ten refreshes followed by an eleventh from one injected IP", "First ten accepted; excess request returns 429", "PASS"),
    ("UNIT-01", "Risk indicator", "One transfer; matching symbols across distinct token contracts", "No repetition signal; aggregate score 0", "PASS"),
    ("UNIT-02", "Evidence qualification", "Existing wstETH balance and wrap call without deposit proof", "Active position; no verified deposit timestamp", "PASS"),
    ("UNIT-03", "Behavioural classification", "DeFi participant threshold at four and five transactions", "Score 60 in both cases; NOT_ASSIGNED then ASSIGNED", "PASS"),
    ("UNIT-04", "Missing evidence", "Classify with cutoff only", "Five profiles NOT_ASSESSED with null scores", "PASS"),
    ("UNIT-05", "Holding threshold", "Exact retention/outgoing boundary; test just below/above", "Exact limit qualifies; both violations reject", "PASS"),
    ("UNIT-06", "Risk indicator", "Eight transactions spaced one minute apart", "Burst detected and assessed; aggregate score 17", "PASS"),
]

summary_rows = [
    ("API and logic suite", "PASS", "10/10 subtests; Fastify injection, fake store and synthetic wallet data."),
    ("Lint", "PASS", "npm run lint; exit code 0."),
    ("Production build", "FAIL", "Node.js 20.18.3 is below the declared >=22.13.0 requirement; Vite native CSS bindings were unavailable and sandbox process creation returned EPERM."),
    ("Dependency audit", "BLOCKED", "Offline npm audit returned zero findings, but current registry advisories were not verified."),
    ("k6 health scenario", "PASS, LIMITED", "Three 9 Dec 2026 executions of GET /api/v1/health; 5 VUs for 30 s each; 1,748 requests total; 0 failed; 5,244/5,244 checks. Per-run p95: 79.14, 64.73 and 64.31 ms; max across runs 379.46 ms."),
    ("Live providers/Redis", "NOT RUN", "No relevant credentials/configuration variables and no local Redis process were available."),
    ("Frontend workflow", "NOT RUN", "Prior screenshot verifies initial page and empty state only; no current submission/results/export/responsive execution."),
]

case_totals = [
    ("Frontend", "10", "0", "0", "0", "10"),
    ("Backend", "14", "5", "0", "0", "9"),
    ("Blockchain/API integration", "8", "0", "0", "0", "8"),
    ("Unit", "9", "1", "0", "0", "8"),
    ("User acceptance", "7", "0", "0", "0", "7"),
    ("Performance", "2", "1", "0", "0", "1"),
    ("Total", "50", "7", "0", "0", "43"),
]

# Full formal register from the 50 cases in the supplied report. Each source case
# is expanded into all twelve required fields before DOCX/CSV/PDF output.
formal_specs = [
    ("FE-01", "Frontend", "Submit valid Ethereum address", "Profiler UI and API available; approved test EOA.", "Enter address, submit, wait for analysis view.", "Valid-format Ethereum EOA.", "Analysis starts and dashboard opens with the submitted wallet identity.", "NOT RUN", "Not executed; no actual result collected.", "No execution evidence; planned case only."),
    ("FE-02", "Frontend", "Reject invalid Ethereum address", "Profiler page loaded.", "Enter malformed value and submit.", "Short and non-hex address strings.", "Clear validation error appears and no analysis request is sent.", "NOT RUN", "Not executed; no actual result collected.", "No execution evidence; planned case only."),
    ("FE-03", "Frontend", "Communicate supported analysis period", "Profiler page loaded.", "Inspect period controls and coverage labels.", "Current lifetime transaction history.", "Interface accurately identifies the available lifetime history and does not imply unsupported selectable periods.", "NOT RUN", "Not executed in this cycle; prior screenshot does not cover period controls.", "No execution evidence for this scenario."),
    ("FE-04", "Frontend", "Show loading state", "Frontend can reach an API that can be delayed.", "Submit valid address and observe pending request state.", "Valid EOA; delayed API response.", "Loading state appears while analysis is pending and clears when response resolves.", "NOT RUN", "Not executed; no actual result collected.", "No execution evidence; planned case only."),
    ("FE-05", "Frontend", "Render dashboard sections", "Analysis response fixture available.", "Open result and inspect summary, profiles, indicators and activity.", "Snapshot containing supported wallet data.", "Dashboard sections render with values and evidence matching the response.", "NOT RUN", "Not executed; prior screenshot only shows initial empty state.", "docs/evidence/frontend-profiler-smoke-2026-12-09.png; docs/evidence/frontend-profiler-smoke-2026-12-09.txt (initial-render-only; not full dashboard coverage)."),
    ("FE-06", "Frontend", "Render visualisations and heatmap", "Dated activity data available.", "Compare activity chart, heatmap and listed dates.", "Transactions spanning multiple UTC dates.", "Visualisations agree with the dated activity records and handle empty dates.", "NOT RUN", "Not executed; no actual result collected.", "No execution evidence; planned case only."),
    ("FE-07", "Frontend", "Handle empty and partial data", "Empty or incomplete snapshot available.", "Inspect affected views, statuses and warnings.", "Empty movements and partial history.", "Missing data is represented safely and coverage limitations are communicated.", "NOT RUN", "Not executed in browser; helper-level missing-evidence test is not full UI coverage.", "No frontend execution evidence."),
    ("FE-08", "Frontend", "Display API errors safely", "API can return a mapped error.", "Submit or refresh while service returns an error.", "Provider unavailable / HTTP 503.", "User sees a safe actionable message without secrets or raw internals.", "NOT RUN", "Not executed in browser; API fixture error was tested separately.", "No frontend execution evidence."),
    ("FE-09", "Frontend", "Check responsive layout", "Browser available at desktop and narrow widths.", "Inspect layout at desktop and mobile viewport widths.", "Desktop and narrow viewport sizes.", "Controls, tables and content remain usable without clipping or overlap.", "NOT RUN", "Not executed; no responsive browser run recorded.", "No execution evidence; planned case only."),
    ("FE-10", "Frontend", "Inspect evidence and wallet identity", "Analysis includes profile evidence and transaction references.", "Open evidence details and follow transaction reference.", "Profile with supporting public transactions.", "Evidence and linked transaction identity match the analyzed wallet and source data.", "NOT RUN", "Not executed; no actual result collected.", "No execution evidence; planned case only."),
    ("BE-01", "Backend", "Health endpoint and Redis status", "API service and Redis test service available.", "GET /api/v1/health with Redis available and unavailable.", "Redis up and down states.", "Healthy response with Redis up; safe degraded/unhealthy response when unavailable.", "NOT RUN", "No current service-level HTTP health test; k6 result is prior evidence and not this full up/down case.", "No current execution evidence for BE-01."),
    ("BE-02", "Backend", "Address request validation", "Fastify API injection harness available.", "POST analysis with valid and malformed address bodies.", "Valid synthetic EOA and malformed 0x123.", "Malformed address returns 400; valid address proceeds to create/reuse path.", "PASS", "Malformed address returned 400; valid address returned 201 in the fixture API test.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 1 (API-01)."),
    ("BE-03", "Backend", "Analysis ID validation", "API harness and known analysis available.", "Request data route with valid and malformed analysis IDs.", "Generated analysis ID and malformed IDs.", "Malformed IDs are rejected safely; valid ID retrieves the record.", "NOT RUN", "No malformed analysis-ID check was executed.", "No execution evidence; planned case only."),
    ("BE-04", "Backend", "Pagination validation and boundaries", "Analysis fixture with transaction records available.", "Test default, limit 100/101, offset 0 and negative offset.", "Limits 100 and 101; offsets 0 and -1.", "Supported bounds are accepted and out-of-range/malformed values return 400.", "NOT RUN", "Only limit=101 rejection was asserted as part of API-01; the full positive and offset boundary scenario was not run.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 1 has partial limit evidence; full BE-04 remains NOT RUN."),
    ("BE-05", "Backend", "Create, reuse and refresh analysis", "API fixture and deterministic analysis provider stub available.", "POST create twice, then POST refresh for same address.", "Same synthetic valid address.", "First request creates; second reuses; refresh obtains a new fixture record.", "PASS", "First create returned 201; second request reported reused=true; refresh reported reused=false.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 1 (API-01)."),
    ("BE-06", "Backend", "Profile thresholds and decisions", "Classifier fixture inputs available.", "Exercise each profile with sufficient and insufficient evidence.", "Five profile families and boundary/missing inputs.", "Statuses and scores match defined classification thresholds and evidence requirements.", "NOT RUN", "Selected DeFi and holding boundaries passed, but every profile family was not exercised; full case not run.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtests 7 and 9 are partial evidence only."),
    ("BE-07", "Backend", "Incomplete evidence handling", "Incomplete history fixture available.", "Request profiles with required balance/history/receipt evidence omitted.", "Missing balance, history or receipt evidence.", "Affected profiles remain NOT_ASSESSED and do not infer unsupported evidence.", "NOT RUN", "Classifier helper returned NOT_ASSESSED for a cutoff-only fixture; full API/incomplete-history scenario was not run.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 8 is partial helper evidence."),
    ("BE-08", "Backend", "Six risk indicator boundaries", "Indicator fixture inputs available.", "Test all six signals below, at and above thresholds.", "Burst, rapid outflow, concentration, volume, repetition and repeated minute fixtures.", "Each signal state and aggregate score match documented boundaries.", "NOT RUN", "Only selected repetition and burst assertions were tested; all six boundaries were not covered.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtests 5 and 10 are partial evidence."),
    ("BE-09", "Backend", "Provider payload normalisation", "Provider payload fixtures available.", "Normalise transaction, movement, balance and protocol payloads.", "Valid, optional and malformed provider fields.", "Normalised outputs preserve valid values and safely handle missing/malformed optional fields.", "NOT RUN", "No provider normalisation case was executed.", "No execution evidence; planned case only."),
    ("BE-10", "Backend", "Provider error mapping and cached-record preservation", "Seeded cache and simulated provider/account-check failure available.", "Read cached record, then attempt refresh while dependency throws.", "Cached analysis plus simulated RPC unavailable error.", "Cached record is reused; failed refresh returns mapped response and preserves existing record.", "PASS", "Cached record was reused; refresh returned 503; cached record remained readable. RPC error was simulated.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 2 (API-02)."),
    ("BE-11", "Backend", "Cache TTL and fallback", "Isolated Redis and API process available.", "Write/read, interrupt Redis, inspect fallback, expiry and capacity.", "600-second TTL; Redis unavailable and local fallback.", "Cache expires at configured TTL and fallback remains bounded and functional.", "NOT RUN", "Fake store asserted a 600-second TTL argument; no Redis TTL expiry, outage or recovery was tested.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log setup is not live Redis evidence; full case not run."),
    ("BE-12", "Backend", "Response and export formats", "Known analysis record available.", "GET analysis data and request JSON and PDF exports.", "Snapshot with known wallet/profile fields.", "Data and JSON fields match the record; PDF has a valid content type and readable page.", "NOT RUN", "JSON and PDF export assertions passed, but GET /data was not part of the complete planned steps; case remains NOT RUN.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 1 contains partial export evidence."),
    ("BE-13", "Backend security", "Access token and exact-origin CORS", "API fixture configured with token and allowed origin.", "Request without token, wrong origin, then correct token and origin.", "Missing/wrong/correct bearer token and allowed/disallowed origins.", "Responses are 401, 403 and 200 respectively.", "PASS", "Observed 401 without token, 403 for wrong origin, and 200 for correct token/origin.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 3 (API-03)."),
    ("BE-14", "Backend security", "Per-IP request rate limit", "API injection harness and same client identity.", "Send ten refresh requests, then an eleventh within the configured window.", "Same injected IP; refresh route.", "First ten accepted; excess request returns 429.", "PASS", "First ten refreshes returned 201; eleventh returned 429.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 4 (API-04)."),
    ("INT-01", "Blockchain/API integration", "Nansen live retrieval", "Approved Nansen credentials and permitted public test wallet.", "Request wallet analysis and inspect returned pages/source/coverage.", "Known public wallet with activity.", "Live records are retrieved and provenance/coverage are reported.", "NOT RUN", "No Nansen credentials or live request were available.", "No live integration evidence; credentials were not present in environment."),
    ("INT-02", "Blockchain/API integration", "Etherscan fallback", "Etherscan credential or controlled fixture and Nansen failure condition.", "Fail Nansen or request secondary records; compare fallback data.", "Public wallet with transaction/ERC-20 history.", "Fallback data is isolated, normalised and partial coverage disclosed.", "NOT RUN", "No live Etherscan or provider-fallback execution.", "No live integration evidence; credentials were not present in environment."),
    ("INT-03", "Blockchain/API integration", "Alchemy receipt enrichment", "Alchemy/RPC credentials and known transaction hashes.", "Fetch successful, failed and unavailable transaction receipts.", "Known public wallet transaction hashes.", "Receipt outcomes enrich evidence only when verifiable; unavailable receipts remain unverified.", "NOT RUN", "No Alchemy receipt request was made.", "No live integration evidence; credentials were not present in environment."),
    ("INT-04", "Blockchain/API integration", "Provider failure isolation", "Two independent providers or controlled provider stubs.", "Fail provider A while B succeeds, then reverse.", "Timeout/5xx on one provider and valid records on the other.", "One provider failure does not erase valid data from the other; limitation is surfaced.", "NOT RUN", "One simulated RPC failure was tested with a fake API fixture; independent provider isolation was not tested.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 2 is not full integration evidence."),
    ("INT-05", "Blockchain/API integration", "Capped or missing history", "Provider fixtures able to omit pages or reach retrieval caps.", "Analyse capped/partial history and inspect coverage/profile status.", "History at provider cap and optional inputs missing.", "Coverage limits are exposed and unsupported profiles remain not assessed.", "NOT RUN", "No provider cap or partial-history retrieval test.", "No execution evidence; planned case only."),
    ("INT-06", "Blockchain/API integration", "Cross-provider normalisation and deduplication", "Overlapping records from at least two provider fixtures.", "Compare canonical transaction/movement identities for duplicates.", "Same transaction hash from multiple sources.", "Duplicate records are collapsed deterministically without merging distinct token contracts.", "NOT RUN", "No cross-provider overlap/deduplication test was executed.", "No execution evidence; planned case only."),
    ("INT-07", "Blockchain/API integration", "Provider timeout, retry and throttling", "Provider calls can be stubbed or safely isolated.", "Trigger transient and persistent timeout, 429 and 5xx responses.", "Timeout, 429, 5xx and authentication failure responses.", "Retry policy is bounded; persistent failures map to safe errors and respect provider limits.", "NOT RUN", "No provider timeout/retry/throttling execution.", "No execution evidence; planned case only."),
    ("INT-08", "Blockchain/API integration", "Redis integration and recovery", "Isolated Redis instance and API process available.", "Write/read cache; disconnect, reconnect; inspect health and recovery.", "Redis available, unavailable and recovered states.", "Cache reads/writes and recovery behave as specified; health reflects Redis state.", "NOT RUN", "No local Redis process or Redis configuration was available.", "No live Redis integration evidence."),
    ("UT-01", "Unit", "Ethereum address validation", "Validator function/test harness available.", "Test valid 40-hex address plus malformed length/characters.", "Synthetic valid address and malformed values.", "Only supported Ethereum address format is accepted.", "NOT RUN", "API request validation exercised valid and malformed input, but isolated validator unit case was not run.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 1 is partial API evidence."),
    ("UT-02", "Unit", "Lifetime history period semantics", "Fixed-clock history calculation fixture available.", "Check transaction history range and balance-window metadata.", "Lifetime transaction range and recent balance history.", "Reported period/cutoff semantics match implementation and are not presented as selectable windows.", "NOT RUN", "No period calculation unit test executed.", "No execution evidence; planned case only."),
    ("UT-03", "Unit", "Pagination parser boundaries", "Pagination parser available.", "Test defaults, limits, offsets and malformed values.", "Limit 1/100/101; offset 0 and negative.", "Valid boundaries parse consistently; invalid values are rejected.", "NOT RUN", "API fixture rejected limit 101, but parser defaults, limit 100 and offset boundaries were not fully tested.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 1 is partial boundary evidence."),
    ("UT-04", "Unit", "Profile threshold boundaries", "Classifier fixtures for all profile categories.", "Test below/equal/above thresholds for trade, retention, DeFi and staking.", "Trade, holding retention, DeFi and staking boundary values.", "Each profile status/score changes only at its documented threshold.", "NOT RUN", "DeFi and holding boundary helper assertions passed; all required profile families/boundaries were not exercised.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtests 7 and 9 are partial evidence."),
    ("UT-05", "Unit", "Evidence qualification and deduplication", "Evidence pipeline fixtures available.", "Provide duplicate, unidentified and unverified activity.", "Duplicate hashes, unknown contract and unverified receipt.", "Only qualified unique evidence is retained and cited.", "NOT RUN", "A staking wrap without verified deposit was checked, but duplicate and unidentified evidence conditions were not covered.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtest 6 is partial evidence."),
    ("UT-06", "Unit", "Risk indicator boundaries", "Indicator fixtures available.", "Exercise signal boundaries and same-symbol distinct token contracts.", "Six signal types; single transfer; two token contract addresses.", "Signals follow documented thresholds; token symbols alone do not merge contracts.", "NOT RUN", "Selected no-repetition/token-contract and burst checks passed; all six signal boundaries were not tested.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log subtests 5 and 10 are partial evidence."),
    ("UT-07", "Unit", "Formatting utilities", "Formatting helpers and isolated unit runner available.", "Format zero, null, large values, valid and invalid dates.", "Zero/null/large amount and invalid date values.", "Formatting is stable, readable and safe for absent/invalid values.", "NOT RUN", "No formatting utility test executed.", "No execution evidence; planned case only."),
    ("UT-08", "Unit", "Cache compression encode/decode round trip", "Serialization helpers and representative record fixture.", "Encode then decode snapshot including optional and Unicode fields.", "Analysis snapshot with optional fields and Unicode.", "Round trip preserves supported fields and data values.", "NOT RUN", "Fixture store used encode/decode during API tests, but no dedicated compression/Unicode round-trip case was run.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log contains incidental store use only."),
    ("UT-09", "Unit", "Staking deposit evidence qualification", "Staking-position fixture inputs available.", "Provide an existing wstETH balance and wrap call without verified deposit proof.", "Existing wstETH; wallet-originated deposit evidence absent.", "Position may be active, but verified deposit timestamp remains null.", "PASS", "Position was active and `verifiedDepositAt` was null.", "docs/ca4-testing-evidence/api-tests-2026-12-10.log, subtest 6 (UNIT-02)."),
    ("UAT-01", "User acceptance", "Complete wallet analysis journey", "Review session, service and approved test wallet arranged.", "Submit wallet and inspect result/evidence with intended user.", "Agreed public test wallet.", "Participant completes intended task and can identify result and evidence.", "NOT RUN", "No participant session or record.", "No UAT evidence; no client/user sign-off."),
    ("UAT-02", "User acceptance", "Navigate analysis views", "Completed analysis and reviewer available.", "Navigate overview, transactions, movements, protocols and evidence.", "Wallet analysis with varied data.", "Reviewer can find and understand relevant views.", "NOT RUN", "No participant session or record.", "No UAT evidence."),
    ("UAT-03", "User acceptance", "Understand profile statuses", "Assigned, unassigned and not-assessed examples available.", "Ask reviewer to explain status and supporting evidence.", "Examples with different coverage states.", "Reviewer distinguishes profile assignment and missing evidence correctly.", "NOT RUN", "No participant feedback recorded.", "No UAT evidence."),
    ("UAT-04", "User acceptance", "Interpret risk score", "Risk panel and signal detail available.", "Review aggregate score, each signal state and coverage with reviewer.", "Detected and unassessable signal examples.", "Reviewer understands signal state and does not treat score as definitive risk finding.", "NOT RUN", "No participant feedback recorded.", "No UAT evidence."),
    ("UAT-05", "User acceptance", "Inspect supporting transactions", "Evidence references available.", "Open related transaction and compare it to explanation.", "Public transaction hashes.", "Reviewer can trace evidence to relevant public transaction.", "NOT RUN", "No participant session or record.", "No UAT evidence."),
    ("UAT-06", "User acceptance", "Understand partial-data limitations", "Partial coverage analysis available.", "Review coverage warning, profile status and unavailable evidence.", "Capped or missing history example.", "Reviewer understands the limits and avoids unsupported conclusions.", "NOT RUN", "No participant feedback recorded.", "No UAT evidence."),
    ("UAT-07", "User acceptance", "Overall acceptance and sign-off", "Release candidate and client review arranged.", "Demonstrate agreed workflows and record acceptance conditions.", "Acceptance checklist and release candidate.", "Recorded decision, conditions, reviewer and date are available.", "NOT RUN", "No acceptance record or client sign-off.", "No UAT evidence."),
    ("PERF-01", "Performance", "Load health, cached reads and new analysis", "Load environment, target thresholds and safe provider/test data prepared.", "Run staged k6 scenarios; record build, host, cache/provider state, VUs and duration.", "Health, cached read and new analysis endpoint mix.", "Latency, throughput and errors meet agreed thresholds; saturation/provider delays are reported.", "NOT RUN", "Only health route was exercised; no analysis/cached-read workload was run.", "Existing k6 logs cover PERF-02 only."),
    ("PERF-02", "Performance", "Concurrent health-route smoke load", "Local API at 127.0.0.1:3001 and Redis connected; k6 2.4.0.", "Run the health script for 30 seconds at five VUs; repeat twice; review raw logs and checks.", "GET /api/v1/health; three 30-second executions; 5 VUs.", "HTTP 200/healthy/Redis connected; p95 <2,000 ms; failures <5%; checks >95%.", "PASS", "Runs recorded 585/580/583 requests (1,748 total), 0 failed, 5,244/5,244 checks. Per-run p95 79.14/64.73/64.31 ms; max 379.46 ms. Raw logs pass thresholds. JSON summaries are inconsistent.", "docs/evidence/k6-health-smoke-2026-12-09.log; docs/evidence/k6-health-execution-2026-12-09.log; docs/evidence/k6-health-rerun-2026-12-09.log. Summary JSON discrepancy noted."),
]

def make_formal_record(spec):
    test_id, category, scenario, preconditions, steps, test_data, expected, status, actual, evidence = spec
    executed = status == "PASS"
    date = "2026-12-09" if test_id == "PERF-02" else ("2026-12-10" if executed else "Not executed; status reviewed 2026-12-10")
    if test_id == "PERF-02":
        build_commit = "Load-test build/commit was not recorded in the source logs; reviewed repository HEAD 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b is not asserted to be the tested build."
    elif executed:
        build_commit = "Working tree at commit 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b; pre-existing modifications retained."
    else:
        build_commit = "No execution build for this case; plan reviewed against commit 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b."
    steps_performed = steps if executed else f"Not performed. Planned procedure: {steps}"
    environment = "Windows local checkout; Node.js 20.18.3/npm 11.6.2; shared worktree already dirty; commit 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b. "
    if category == "Performance":
        environment = "Local API at 127.0.0.1:3001; k6 2.4.0; five VUs; Redis reported connected in raw logs; run date 2026-12-09."
    elif category == "Frontend":
        environment += "No browser automation executed for this planned case."
    elif category == "Blockchain/API integration":
        environment += "Provider credentials/services unavailable; no live integration call made."
    return {
        "test_id": test_id, "test_scenario": scenario, "category": category, "build_commit": build_commit,
        "execution_date": date, "environment": environment, "test_data": test_data,
        "preconditions": preconditions, "steps_performed": steps_performed, "expected_result": expected,
        "actual_result": actual, "status": status, "evidence_reference": evidence,
    }

formal_records = [make_formal_record(spec) for spec in formal_specs]

limitations = [
    "The API suite uses Fastify's in-process injection interface and a fake AnalysisStore. The RPC exception is deliberately simulated. No Nansen, Etherscan, Alchemy, or Redis service was contacted.",
    "The tests demonstrate implementation behaviour for selected fixtures and boundaries. They do not establish real-world wallet classification accuracy or broad correctness of all six risk signals.",
    "No live browser workflow, analysis endpoint load profile, production deployment check, formal user acceptance, or client sign-off was executed.",
    "The earlier k6 JSON summaries contain inconsistent failed-request counters and threshold fields. The raw terminal logs consistently show 0% failed requests and passing thresholds; those raw logs are used here, and the inconsistency remains recorded in evidence.",
]

outstanding = [
    ("NOT RUN", "Live Nansen retrieval, Etherscan fallback, Alchemy receipt enrichment, provider timeout/retry/throttling, provider isolation."),
    ("NOT RUN", "Redis live connectivity, TTL expiry, outage/recovery, fallback behaviour; complete wallet-analysis load profile."),
    ("NOT RUN", "Wallet submission, dashboard result sections, token movements, fund flow, protocols, risk/evidence details, browser PDF/JSON exports, error flows and responsive layout."),
    ("BLOCKED", "Production build validation under a supported Node.js runtime with required native dependencies; online dependency vulnerability audit."),
    ("FAIL", "Build command failed in this runtime. No source changes were made in response."),
]

def build_docx():
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Inches(8.27), Inches(11.69)
    sec.top_margin = sec.bottom_margin = Inches(0.72)
    sec.left_margin = sec.right_margin = Inches(0.78)
    header = sec.header.paragraphs[0]
    header.text = "ONCHAIN WALLET PROFILER  |  CA4 TEST EXECUTION"
    header.style = doc.styles["Caption"]
    footer = sec.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run("Testing update · 10 December 2026 · Page ")
    page_field = OxmlElement("w:fldSimple")
    page_field.set(qn("w:instr"), "PAGE")
    footer._p.append(page_field)
    normal = doc.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(9.5)
    normal.paragraph_format.space_after = Pt(5)
    for name, size in (("Title", 19), ("Heading 1", 14), ("Heading 2", 11)):
        st = doc.styles[name]
        st.font.name = "Arial"
        st.font.size = Pt(size)
        st.font.bold = True
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("Onchain Wallet Profiler")
    run.bold = True
    run.font.name = "Arial"
    run.font.size = Pt(19)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("CA4 Final Report — Independent Testing Update")
    run.bold = True
    run.font.size = Pt(13)
    p = doc.add_paragraph("Supplement to the supplied 47-page CA4 Final Report PDF; execution date 10 December 2026 (Asia/Dhaka).")
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc.add_heading("Document control", level=1)
    add_docx_table(doc, ["Field", "Value"], [
        ("Project", "Onchain Wallet Profiler"),
        ("Source document", "CA4_Final_Report (4).pdf; 47 pages"),
        ("Version and date", "1.0 · 10 December 2026 (Asia/Dhaka)"),
        ("Scope", "Independent test execution and status update for the original 50-case plan"),
        ("Repository snapshot", "0759aa91e6a3ba4ac7b442b2bde76e806865ec3b; pre-existing changes preserved"),
    ], [1.5, 5.0])
    doc.add_heading("Purpose and test context", level=1)
    doc.add_paragraph("This addendum records test execution completed after the supplied report was prepared. It supersedes the earlier Chapter 6 case totals and execution statements in the supplied PDF; use the updated formal case totals below. The original PDF pages are retained unchanged for traceability. Read this update with Chapters 4–7 and Chapter 13. The API/logic suite passed all ten available node:test subtests using synthetic inputs, Fastify injection, an in-memory store and a simulated RPC failure. These fixture results are not live provider integration or proof of classification accuracy.")
    doc.add_paragraph("Repository commit at execution: 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b. The shared working tree was already dirty: server/ca4.test.ts was modified and .codex/ and docs/ were untracked before this task. The test file was run as found and not changed during this task. Runtime: Windows, Node.js 20.18.3, npm 11.6.2.")
    doc.add_heading("Execution summary", level=1)
    add_docx_table(doc, ["Check", "Status", "Verified result and scope"], summary_rows, [1.2, 1.0, 4.6])
    doc.add_heading("Automated subtests", level=1)
    doc.add_paragraph("All ten subtests passed. Evidence: docs/ca4-testing-evidence/api-tests-2026-12-10.log. Full test IDs, preconditions, actions, expected and actual results are in docs/ca4-testing-evidence/TEST_EXECUTION_SUMMARY.md.")
    add_docx_table(doc, ["Test ID", "Category", "Scenario", "Actual result", "Status"], rows, [0.6, 1.0, 2.2, 2.3, 0.55])
    doc.add_heading("Formal test-plan case totals", level=1)
    doc.add_paragraph("Of the original 50 planned cases, seven were fully exercised and passed: BE-02, BE-05, BE-10, BE-13, BE-14, UT-09 and PERF-02. The other 43 remain NOT RUN as complete cases. BE-13 and BE-14 are labelled Backend security in the detailed register but are included once in the Backend total. Partial assertions are listed above and are not counted as completion of a broader planned scenario. Build, lint and dependency-audit commands are separate validation checks.")
    add_docx_table(doc, ["Category", "Total", "PASS", "FAIL", "BLOCKED", "NOT RUN"], case_totals, [1.7, 0.65, 0.65, 0.65, 0.9, 0.9])
    doc.add_paragraph("The detailed register below expands all 50 formal cases into the required fields. NOT RUN entries identify the status review date and state that no execution result was collected.")
    doc.add_page_break()
    doc.add_heading("Detailed test case register", level=1)
    field_labels = [
        ("Test ID", "test_id"), ("Testing category", "category"), ("Build or commit", "build_commit"),
        ("Execution date", "execution_date"), ("Environment", "environment"), ("Test data", "test_data"),
        ("Preconditions", "preconditions"), ("Steps performed", "steps_performed"),
        ("Expected result", "expected_result"), ("Actual result", "actual_result"),
        ("Status", "status"), ("Evidence reference", "evidence_reference"),
    ]
    for record in formal_records:
        heading = doc.add_heading(f"{record['test_id']} — {record['test_scenario']} [{record['status']}]")
        heading.paragraph_format.keep_with_next = True
        add_docx_table(doc, ["Required field", "Recorded value"], [(label, record[key]) for label, key in field_labels], [1.45, 5.05])
    doc.add_heading("Interpretation for Chapters 4–7 and 13", level=1)
    doc.add_paragraph("The successful cases verify selected request validation, cache retention on simulated refresh failure, token/CORS enforcement, process-local throttling, selected classification thresholds, missing-evidence states, holding qualification and risk-signal boundaries. The evidence supports implementation checks for those inputs only. It does not show the full planned frontend, provider, Redis, pagination, normalisation, deduplication, or UAT scenarios were completed.")
    doc.add_paragraph("The 9 December k6 evidence is limited to GET /api/v1/health. Three raw terminal logs record 585, 580 and 583 requests across three 30-second runs with five VUs (1,748 total), zero failed requests and 5,244/5,244 successful checks including Redis connected. Per-run p95 values were 79.14, 64.73 and 64.31 ms; the highest observed maximum was 379.46 ms. These results say nothing about analysis creation, provider latency, cache throughput, production capacity or wallet-data correctness.")
    doc.add_paragraph("A material evidence limitation is retained: the associated k6 JSON summaries report contradictory failure counters despite zero failure rates in all three raw terminal logs. The report's 79.15 ms p95 also differs slightly from the raw smoke log's 79.14 ms. Raw logs are the source used here; the JSON inconsistency is not silently corrected.")
    doc.add_heading("Outstanding checks and blockers", level=1)
    add_docx_table(doc, ["Status", "Outstanding scope"], outstanding, [1.0, 5.5])
    doc.add_heading("Source preservation and deliverable relationship", level=1)
    doc.add_paragraph("No frontend/backend source, API route, configuration, environment file, dependency or existing test file was edited in this task. This Word deliverable contains the complete testing update and 50-case register; it is not a re-created editable copy of the report's other chapters because only the PDF was supplied as the primary document. The accompanying updated PDF preserves the supplied report pages and appends this update. New evidence is confined to docs/ca4-testing-evidence/.")
    doc.save(ADDENDUM_DOCX)
    with REGISTER_CSV.open("w", newline="", encoding="utf-8-sig") as stream:
        fieldnames = ["test_id", "test_scenario", "category", "build_commit", "execution_date", "environment", "test_data", "preconditions", "steps_performed", "expected_result", "actual_result", "status", "evidence_reference"]
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(formal_records)

def add_docx_table(doc, headers, data, widths):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    for i, h in enumerate(headers):
        table.rows[0].cells[i].text = h
    for row in data:
        cells = table.add_row().cells
        for i, value in enumerate(row):
            cells[i].text = str(value)
    for ri, row in enumerate(table.rows):
        for ci, cell in enumerate(row.cells):
            cell.width = Inches(widths[ci])
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            for para in cell.paragraphs:
                para.paragraph_format.space_after = Pt(1)
                for run in para.runs:
                    run.font.name = "Arial"
                    run.font.size = Pt(7.5)
                    if ri == 0:
                        run.bold = True
    doc.add_paragraph()

def build_pdf_addendum():
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="Small", parent=styles["BodyText"], fontName="Helvetica", fontSize=8, leading=10, spaceAfter=4))
    styles.add(ParagraphStyle(name="DocTitle", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=17, leading=21, alignment=TA_CENTER, spaceAfter=5))
    styles.add(ParagraphStyle(name="DocSubTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=11, leading=14, alignment=TA_CENTER, spaceAfter=8))
    styles.add(ParagraphStyle(name="Cell", parent=styles["Small"], fontSize=7.1, leading=8.5, spaceAfter=0))
    story = [Paragraph("Onchain Wallet Profiler", styles["DocTitle"]), Paragraph("CA4 Final Report — Independent Testing Update", styles["DocSubTitle"]), Paragraph("Supplement to the supplied 47-page CA4 Final Report PDF · 10 December 2026 (Asia/Dhaka)", styles["Small"]), Spacer(1, 3*mm)]
    story += [Paragraph("Purpose and test context", styles["Heading1"]), Paragraph("This addendum records test execution completed after the supplied report was prepared. It supersedes the earlier Chapter 6 case totals and execution statements in the supplied PDF; use the updated formal case totals below. The original PDF pages are retained unchanged for traceability. Read this update with Chapters 4–7 and Chapter 13. The API/logic suite passed all ten available node:test subtests using synthetic inputs, Fastify injection, an in-memory store and a simulated RPC failure. These fixture results are not live provider integration or proof of classification accuracy.", styles["BodyText"]), Paragraph("Repository commit: 0759aa91e6a3ba4ac7b442b2bde76e806865ec3b. The shared working tree was already dirty: server/ca4.test.ts was modified and .codex/ and docs/ were untracked before this task. That test file was run as found and not changed during this task. Runtime: Windows, Node.js 20.18.3, npm 11.6.2.", styles["BodyText"]), Paragraph("Execution summary", styles["Heading1"])]
    story.append(pdf_table([("Check", "Status", "Verified result and scope")] + summary_rows, [34*mm, 28*mm, 118*mm]))
    story += [Spacer(1, 4*mm), Paragraph("Automated subtests", styles["Heading1"]), Paragraph("All ten subtests passed. Evidence: docs/ca4-testing-evidence/api-tests-2026-12-10.log. Full preconditions, steps, expected and actual results are in docs/ca4-testing-evidence/TEST_EXECUTION_SUMMARY.md.", styles["BodyText"])]
    story.append(pdf_table([("Test ID", "Category", "Scenario", "Actual result", "Status")] + rows, [16*mm, 26*mm, 50*mm, 70*mm, 18*mm]))
    story += [Spacer(1, 3*mm), Paragraph("Formal test-plan case totals", styles["Heading1"]), Paragraph("Seven of the original 50 planned cases were fully exercised and passed: BE-02, BE-05, BE-10, BE-13, BE-14, UT-09 and PERF-02. The other 43 remain NOT RUN as complete cases. BE-13 and BE-14 are labelled Backend security in the detailed register but are included once in the Backend total. Partial assertions are documented but are not counted as completion of a broader planned scenario. Build, lint and dependency-audit commands are separate validation checks.", styles["Small"]), pdf_table([("Category", "Total", "PASS", "FAIL", "BLOCKED", "NOT RUN")] + case_totals, [66*mm, 20*mm, 20*mm, 20*mm, 26*mm, 28*mm])]
    story += [Spacer(1, 3*mm), Paragraph("Detailed test case register", styles["Heading1"]), Paragraph("The following records expand all 50 formal cases into the required fields. For NOT RUN cases, no result or evidence has been invented.", styles["Small"]), PageBreak()]
    record_fields = [
        ("Test ID", "test_id"), ("Testing category", "category"), ("Build or commit", "build_commit"),
        ("Execution date", "execution_date"), ("Environment", "environment"), ("Test data", "test_data"),
        ("Preconditions", "preconditions"), ("Steps performed", "steps_performed"),
        ("Expected result", "expected_result"), ("Actual result", "actual_result"),
        ("Status", "status"), ("Evidence reference", "evidence_reference"),
    ]
    for record in formal_records:
        heading = Paragraph(f"<b>{escape(record['test_id'])} — {escape(record['test_scenario'])} [{escape(record['status'])}]</b>", styles["Heading2"])
        fields = [("Required field", "Recorded value")] + [(label, record[key]) for label, key in record_fields]
        story.append(KeepTogether([heading, pdf_record_table(fields)]))
    story += [PageBreak(), Paragraph("Interpretation for Chapters 4–7 and 13", styles["Heading1"]), Paragraph("The successful cases verify selected request validation, cache retention on simulated refresh failure, token/CORS enforcement, process-local throttling, selected classification thresholds, missing-evidence states, holding qualification and risk-signal boundaries. The evidence supports implementation checks for those inputs only. It does not show that the full planned frontend, provider, Redis, pagination, normalisation, deduplication or UAT scenarios were completed.", styles["BodyText"]), Paragraph("The 9 December k6 evidence is limited to GET /api/v1/health. Three raw logs record 585, 580 and 583 requests across three 30-second runs with five VUs (1,748 total), zero failed requests and 5,244/5,244 successful checks including Redis connected. Per-run p95 values were 79.14, 64.73 and 64.31 ms; the highest observed maximum was 379.46 ms. These results do not measure analysis creation, provider latency, cache throughput, production capacity or wallet-data correctness.", styles["BodyText"]), Paragraph("The associated k6 JSON summaries contain contradictory failure counters despite zero failure rates in all three raw terminal logs. The report's 79.15 ms p95 also differs slightly from the raw smoke log's 79.14 ms. Raw logs are used for reported metrics; both discrepancies remain recorded.", styles["BodyText"]), Paragraph("Outstanding checks and blockers", styles["Heading1"]), pdf_table([("Status", "Outstanding scope")] + outstanding, [32*mm, 148*mm]), Paragraph("Source preservation and deliverable relationship", styles["Heading1"]), Paragraph("No frontend/backend source, API route, configuration, environment file, dependency or existing test file was edited. This Word deliverable contains the complete testing update and 50-case register; it is not a re-created editable copy of the report's other chapters because only the PDF was supplied as the primary document. The accompanying updated PDF preserves the supplied report pages and appends this update. New evidence is confined to docs/ca4-testing-evidence/.", styles["BodyText"])]
    pdf = SimpleDocTemplate(str(ADDENDUM_PDF), pagesize=A4, rightMargin=15*mm, leftMargin=15*mm, topMargin=15*mm, bottomMargin=15*mm, title="CA4 Final Report — Independent Testing Update")
    pdf.build(story)
    writer = PdfWriter()
    for page in PdfReader(str(SOURCE_PDF)).pages:
        writer.add_page(page)
    for page in PdfReader(str(ADDENDUM_PDF)).pages:
        writer.add_page(page)
    writer.add_metadata({"/Title": "Onchain Wallet Profiler — CA4 Final Report (Refined with Test Execution Update)"})
    with FINAL_PDF.open("wb") as stream:
        writer.write(stream)

def pdf_table(data, widths):
    wrapped = [[Paragraph(escape(str(x)), styles_cell) for x in row] for row in data]
    table = Table(wrapped, colWidths=widths, repeatRows=1, hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#D9E2F3")),
        ("TEXTCOLOR", (0,0), (-1,0), colors.HexColor("#1F2937")),
        ("FONTNAME", (0,0), (-1,0), "Helvetica-Bold"),
        ("GRID", (0,0), (-1,-1), 0.35, colors.HexColor("#7A869A")),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("LEFTPADDING", (0,0), (-1,-1), 4), ("RIGHTPADDING", (0,0), (-1,-1), 4),
        ("TOPPADDING", (0,0), (-1,-1), 4), ("BOTTOMPADDING", (0,0), (-1,-1), 4),
        ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, colors.HexColor("#F5F7FA")]),
    ]))
    return table

def pdf_record_table(data):
    wrapped = [[Paragraph(escape(str(value)).replace("\n", "<br/>"), styles_cell) for value in row] for row in data]
    table = Table(wrapped, colWidths=[39*mm, 141*mm], repeatRows=1, hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#D9E2F3")),
        ("BACKGROUND", (0,1), (0,-1), colors.HexColor("#F0F3F8")),
        ("FONTNAME", (0,0), (-1,0), "Helvetica-Bold"),
        ("FONTNAME", (0,1), (0,-1), "Helvetica-Bold"),
        ("GRID", (0,0), (-1,-1), 0.35, colors.HexColor("#7A869A")),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("LEFTPADDING", (0,0), (-1,-1), 4), ("RIGHTPADDING", (0,0), (-1,-1), 4),
        ("TOPPADDING", (0,0), (-1,-1), 3), ("BOTTOMPADDING", (0,0), (-1,-1), 3),
    ]))
    return table

styles_cell = ParagraphStyle(name="CellGlobal", fontName="Helvetica", fontSize=7.1, leading=8.5, spaceAfter=0)

build_docx()
build_pdf_addendum()
print(f"created {ADDENDUM_DOCX}")
print(f"created {FINAL_PDF} (source pages preserved; addendum appended)")

