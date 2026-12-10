import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { currentHoldings, hasBalanceSnapshot, usd, type RiskIndicators, type WalletData } from '@/lib/wallet-data';
import {
  AnalysisApiError,
  downloadWalletProfilePdf,
  loadWalletAnalysis,
  setProfilerAccessToken,
} from '@/lib/analysis-api';
import { WalletLoading, WeeklyChartLoading } from './wallet-loading';
import { ActivitySummary, formatCount, MetricCards, OverviewProfile } from './dashboard-views';
import { RiskOverview } from './risk-overview';
import { ProfileEvidence } from './profile-evidence';
import { OverviewHeatmap, monthLabel } from './overview-heatmap';
import type { ProfileResult } from '../server/analysis';
import {
  BalancesPanel,
  TokenMovementsPanel,
  FundFlows,
  CounterpartiesPanel,
  TransactionTable,
} from './wallet-panels';
import {
  Activity,
  ArrowRight,
  Check,
  Copy,
  Download,
  Info,
  Search,
  Wallet,
  ArrowDownUp,
  BarChart3,
  BookOpen,
  Layers3,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

const ActivityChart = lazy(() => import('./activity-chart'));

const tabRoutes = {
  overview: 'Overview',
  balances: 'Balances',
  activity: 'Activity',
  movements: 'Token-movements',
  flows: 'Fund-flows',
  counterparties: 'Counterparties',
  risk: 'Risk-indicators',
  evidence: 'Profile-evidence',
} as const;
type TabId = keyof typeof tabRoutes;
const profilerTabs = [
  { value: 'overview', label: 'Overview', icon: BarChart3 },
  { value: 'balances', label: 'Balances', icon: Wallet },
  { value: 'activity', label: 'Activity', icon: Activity },
  { value: 'movements', label: 'Token movements', icon: ArrowDownUp },
  { value: 'flows', label: 'Fund flows', icon: Waves },
  { value: 'counterparties', label: 'Counterparties', icon: Layers3 },
  { value: 'risk', label: 'Risk indicators', icon: ShieldCheck },
  { value: 'evidence', label: 'Profile evidence', icon: BookOpen },
] as const;

function ProfilerHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand-group">
          <a className="brand" href="/" aria-label="OnChain home">
            <img className="brand-logo" src="/brand-logo.png" alt="" />
            <span>OnChain Wallet Profiler</span>
          </a>
        </div>
        {children}
      </div>
    </header>
  );
}

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const weekLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const formatPnl = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${usd(Math.abs(value))}`;

function tabFromPath(pathname = window.location.pathname): TabId {
  const segment = pathname.replace(/\/$/, '').split('/').at(-1)?.toLowerCase();
  if (segment === 'protocols-used') return 'counterparties';
  return (
    Object.entries(tabRoutes).find(
      ([, route]) => route.toLowerCase() === segment,
    )?.[0] as TabId | undefined
  ) ?? 'overview';
}
export default function Home() {
  const initialParams = new URLSearchParams(window.location.search);
  const suppliedAddress = initialParams.get('address')?.trim() ?? '';
  const initialAddress = /^0x[a-fA-F0-9]{40}$/.test(suppliedAddress)
    ? suppliedAddress
    : '';
  const [input, setInput] = useState(initialAddress),
    [address, setAddress] = useState(initialAddress),
    [tab, setTab] = useState<TabId>(() => tabFromPath()),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false),
    [analysisId, setAnalysisId] = useState(''),
    [serverProfiles, setServerProfiles] = useState<ProfileResult[] | null>(null),
    [serverPrimary, setServerPrimary] = useState(''),
    [dataSource, setDataSource] = useState(''),
    [ruleVersion, setRuleVersion] = useState(''),
    [mappingVersion, setMappingVersion] = useState(''),
    [providerCutoff, setProviderCutoff] = useState<string | null>(null),
    [serverIndicators, setServerIndicators] = useState<RiskIndicators | null>(null),
    [serviceError, setServiceError] = useState(''),
    [serviceErrorCode, setServiceErrorCode] = useState(''),
    [retry, setRetry] = useState(0),
    [modal, setModal] = useState<string | null>(null),
    [copied, setCopied] = useState(false),
    [exporting, setExporting] = useState(false),
    [selectedProtocol, setSelectedProtocol] = useState<string | null>(null),
    [walletData, setWalletData] = useState<WalletData | null>(null);
  const transactionByHash = useMemo(
    () => new Map((walletData?.transactions ?? []).map((transaction) => [transaction.hash.toLowerCase(), transaction])),
    [walletData],
  );
  const [activityMonth, setActivityMonth] = useState<{ analysisId: string; month: string } | null>(null);
  const transactionPanel = useRef<HTMLElement>(null);
  const [clock] = useState(Date.now);
  useEffect(() => {
    if (tab === 'activity' && activityMonth?.analysisId === analysisId) {
      transactionPanel.current?.scrollIntoView({ block: 'start' });
    }
  }, [tab, analysisId, activityMonth]);
  function updateRoute(nextTab: TabId, mode: 'push' | 'replace' = 'push') {
    const nextUrl = new URL(window.location.href);
    nextUrl.pathname = `/profiler/${tabRoutes[nextTab]}`;
    if (address) nextUrl.searchParams.set('address', address);
    else nextUrl.searchParams.delete('address');
    nextUrl.searchParams.delete('demo');
    nextUrl.searchParams.delete('period');
    window.history[mode === 'push' ? 'pushState' : 'replaceState'](
      {},
      '',
      nextUrl,
    );
    setTab(nextTab);
    setSelectedProtocol(null);
  }
  useEffect(() => {
    const currentTab = tabFromPath();
    const needsTabPath = /^\/profiler(?:\/protocols-used)?\/?$/i.test(window.location.pathname);
    if (needsTabPath || new URLSearchParams(window.location.search).has('period') || new URLSearchParams(window.location.search).has('demo')) {
      const nextUrl = new URL(window.location.href);
      if (needsTabPath) nextUrl.pathname = `/profiler/${tabRoutes[currentTab]}`;
      if (initialAddress) nextUrl.searchParams.set('address', initialAddress);
      else nextUrl.searchParams.delete('address');
      nextUrl.searchParams.delete('demo');
      nextUrl.searchParams.delete('period');
      window.history.replaceState({}, '', nextUrl);
    }
    function restoreRoute() {
      const params = new URLSearchParams(window.location.search);
      const restoredAddress = params.get('address')?.trim() ?? '';
      setTab(tabFromPath());
      const nextAddress = restoredAddress;
      if (/^0x[a-fA-F0-9]{40}$/.test(nextAddress)) {
        if (nextAddress !== address) setReady(false);
        setAddress(nextAddress);
        setInput(nextAddress);
      } else {
        setAddress('');
        setInput('');
        setWalletData(null);
        setServerProfiles(null);
        setServerIndicators(null);
        setReady(false);
      }
      if (params.has('period') || params.has('demo')) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('period');
        cleanUrl.searchParams.delete('demo');
        window.history.replaceState({}, '', cleanUrl);
      }
      setSelectedProtocol(null);
    }
    window.addEventListener('popstate', restoreRoute);
    return () => window.removeEventListener('popstate', restoreRoute);
  }, [initialAddress, address]);
  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    // Allow time for the five-minute retrieval window and verification.
    const deadline = AbortSignal.timeout(375_000);
    loadWalletAnalysis(address, AbortSignal.any([controller.signal, deadline]))
      .then((result) => {
        if (controller.signal.aborted) return;
        setWalletData(result.wallet);
        setAnalysisId(result.analysisId);
        setServerProfiles(result.profiles.items);
        setServerPrimary(result.profiles.primaryProfile);
        setDataSource((result.analysis.sources ?? [result.analysis.source]).map((source) =>
          source === 'nansen' ? 'Nansen API' : source === 'etherscan' ? 'Etherscan API' :
            'Alchemy API',
        ).join(' + '));
        setRuleVersion(result.analysis.ruleVersion);
        setMappingVersion(result.analysis.mappingVersion);
        setProviderCutoff(result.analysis.providerDataCutoff);
        setServerIndicators(result.indicators);
        setReady(true);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setServiceError(deadline.aborted ? 'The analysis took too long to respond. Try again shortly.' :
          cause instanceof Error ? cause.message : 'The analysis service is unavailable.');
        setServiceErrorCode(cause instanceof AnalysisApiError ? cause.code ?? '' : '');
      });
    return () => controller.abort();
  }, [address, retry]);
  function analyze(value = input) {
    const nextAddress = value.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(nextAddress)) {
      setError(
        'Enter a valid Ethereum address: 0x followed by 40 hexadecimal characters.',
      );
      return;
    }
    setError('');
    setServiceError('');
    setServiceErrorCode('');
    setReady(false);
    setAddress(nextAddress);
    setRetry((value) => value + 1);
    setInput(nextAddress);
    const nextUrl = new URL(window.location.href);
    nextUrl.pathname = `/profiler/${tabRoutes.overview}`;
    nextUrl.searchParams.set('address', nextAddress);
    nextUrl.searchParams.delete('demo');
    nextUrl.searchParams.delete('period');
    window.history.replaceState({}, '', nextUrl);
    setTab('overview');
    setSelectedProtocol(null);
  }
  const searchForm = (
    <form className="search-form" onSubmit={(event) => { event.preventDefault(); analyze(); }}>
      <label className="profile-query-input">
        <Search size={17} aria-hidden="true" />
        <input
          aria-label="Ethereum wallet address"
          placeholder="0x… paste any Ethereum wallet address"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          spellCheck={false}
        />
      </label>
      <button className="primary" type="submit">Analyze <ArrowRight size={16} /></button>
    </form>
  );
  const tabsList = (
    <TabsList variant="line" className="main-tabs">
      {profilerTabs.map(({ value, label, icon: Icon }) => (
        <TabsTrigger value={value} key={value}><Icon size={15} /> {label}</TabsTrigger>
      ))}
    </TabsList>
  );
  function selectTab(value: string) {
    const nextTab = value as TabId;
    if (nextTab !== tab) updateRoute(nextTab);
  }
  if (!walletData || !ready || !serverProfiles || !serverIndicators) {
    const isIdle = !address && !serviceError;
    return (
      <div className={`app-shell ${isIdle ? 'profiler-idle-shell' : 'profiler-results'}`}>
        <main className="workspace">
          <ProfilerHeader>
            {!isIdle && (
              <button className="primary profile-export" type="button" disabled><Download size={15} /> Export Profile</button>
            )}
          </ProfilerHeader>
          <div className={`page${isIdle ? ' profiler-idle-page' : ''}`}>
            {isIdle ? <>
              <div className="profiler-idle-controls">
                <div className="profiler-idle-identity" aria-hidden="true">
                  <code>0x••••••••••••••••••••</code>
                  <span>No risk identified</span>
                </div>
                <form className="search-form profiler-idle-search" onSubmit={(event) => { event.preventDefault(); analyze(); }}>
                  <div className="profiler-idle-input">
                    <Search size={20} />
                    <input aria-label="Ethereum wallet address" value={input} onChange={(event) => setInput(event.target.value)} placeholder="0x… paste any Ethereum wallet address" spellCheck={false} />
                  </div>
                  <button className="primary" type="submit">Analyze <ArrowRight size={17} /></button>
                </form>
              </div>
              {error && <p className="error profiler-idle-error" role="alert">{error}</p>}
              <section className="profiler-empty" aria-labelledby="profiler-empty-title">
                <span className="profiler-empty-icon" aria-hidden="true"><Wallet size={46} strokeWidth={1.7} /></span>
                <h2 id="profiler-empty-title">Enter a wallet address to start analysis</h2>
                <p>Paste an Ethereum externally owned account above. Smart contract addresses are identified before analysis begins.</p>
              </section>
              <footer className="footer profiler-idle-footer">
                <span>OnchainWalletProfiler</span>
                <span>© {new Date().getFullYear()}</span>
              </footer>
            </> : <>
              <div className="dashboard-query-row">
                <div className="wallet-heading">
                  <div>
                    <div className="wallet-title">
                      <h1>{address}</h1>
                      <button type="button" aria-label="Copy wallet address" disabled><Copy size={15} /></button>
                    </div>
                    <div className="dashboard-chips">
                      {serviceError
                        ? <span className="dashboard-chip">Analysis unavailable</span>
                        : <output className="dashboard-chip"><span className="loading-spinner" aria-hidden="true" /> Loading analysis</output>}
                    </div>
                  </div>
                </div>
                {searchForm}
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              {serviceError ? <div role="alert" className="loading-error">
                <h2>{serviceErrorCode === 'SMART_CONTRACT_ADDRESS' ? 'Smart contract detected' : 'Analysis unavailable'}</h2>
                <p>{serviceError}</p>
                {serviceErrorCode === 'ACCESS_TOKEN_REQUIRED' ? (
                  <form className="ledger-toolbar" onSubmit={(event) => {
                    event.preventDefault();
                    const token = new FormData(event.currentTarget).get('accessToken');
                    if (typeof token !== 'string' || !token.trim()) return;
                    setProfilerAccessToken(token);
                    setServiceError('');
                    setServiceErrorCode('');
                    setRetry((value) => value + 1);
                  }}>
                    <input className="ledger-search" aria-label="Profiler access token" type="password" name="accessToken" autoComplete="off" required />
                    <button className="secondary" type="submit">Continue</button>
                  </form>
                ) : serviceErrorCode !== 'SMART_CONTRACT_ADDRESS' && (
                  <button className="secondary" type="button" onClick={() => { setServiceError(''); setServiceErrorCode(''); setRetry((value) => value + 1); }}>Try again</button>
                )}
              </div> : (
                <Tabs id="wallet-details" value={tab} onValueChange={selectTab}>
                  {tabsList}
                  <TabsContent value={tab} className={tab === 'overview' ? 'profiler-overview' : tab === 'activity' ? 'activity-view' : undefined} aria-busy="true">
                    <WalletLoading section={profilerTabs.find(({ value }) => value === tab)?.label ?? 'Overview'} />
                  </TabsContent>
                </Tabs>
              )}
            </>}
          </div>
        </main>
      </div>
    );
  }
  const protocols = walletData.protocols;
  const asOf = Date.parse(walletData.asOf);
  const startDay = Date.parse(walletData.start);
  const dateForIndex = (index: number) => new Date(startDay + index * 86_400_000)
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const endDate = new Date(asOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const days = walletData.days,
    daily = walletData.daily,
    count = daily.reduce((a, b) => a + b, 0),
    active = daily.filter((n) => n > 0).length;
  const firstObserved = walletData.firstActivity
    ? new Date(walletData.firstActivity).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : null;
  const chartStart = walletData.firstActivity
    ? Math.max(0, Math.floor((Date.parse(walletData.firstActivity.slice(0, 10) + 'T00:00:00Z') - startDay) / 86_400_000))
    : 0;
  const activityCutoff = Math.min(asOf, clock);
  const chartDays = Math.min(days, daily.length, Math.max(0, Math.floor((activityCutoff - startDay) / 86_400_000) + 1));
  const heatStart = Math.min(chartStart, Math.max(0, chartDays - 1));
  const monthlyActivity = new Map<string, number>();
  const observedHeatDays = Array.from({ length: chartDays - heatStart }, (_, offset) => {
    const index = heatStart + offset;
    const date = new Date(startDay + index * dayMs).toISOString().slice(0, 10);
    const month = date.slice(0, 7);
    const count = daily[index] ?? 0;
    monthlyActivity.set(month, (monthlyActivity.get(month) ?? 0) + count);
    return { date, count };
  });
  const identifiedProtocolShare = protocols
    .filter((p) => !['Unknown', 'No protocol'].includes(p.name))
    .reduce((sum, p) => sum + p.share, 0);
  const profileResults = serverProfiles;
  const classification = serverPrimary;
  const riskScore = serverIndicators.score;
  const riskBand = serverIndicators.band;
  const riskSignals = serverIndicators.signals;
  const selectedMonth = activityMonth?.analysisId === analysisId ? activityMonth.month : undefined;
  const monthStart = selectedMonth ? new Date(`${selectedMonth}-01T00:00:00Z`) : null;
  const monthEnd = monthStart ? new Date(monthStart).setUTCMonth(monthStart.getUTCMonth() + 1) : undefined;
  const activityTransactions = monthStart && monthEnd !== undefined ? walletData.transactions.filter((transaction) => {
    const time = Date.parse(transaction.timestamp);
    return time >= monthStart.getTime() && time < monthEnd;
  }) : walletData.transactions;
  const recentStart = Math.min(chartDays, Math.max(chartStart, chartDays - 26 * 7));
  const chart = Array.from({ length: Math.ceil((chartDays - recentStart) / 7) }, (_, i) => {
    const start = recentStart + i * 7;
    const end = Math.min(start + 7, chartDays);
    return {
      day: weekLabel.format(startDay + start * dayMs),
      range: `${dateForIndex(start)} – ${dateForIndex(end - 1)}`,
      transactions: daily.slice(start, end).reduce((a, b) => a + b, 0),
      volumeUsd: null as number | null,
    };
  });
  const weeklyStart = startDay + recentStart * dayMs;
  for (const transaction of walletData.transactions) {
    const time = Date.parse(transaction.timestamp);
    const point = chart[Math.floor((time - weeklyStart) / weekMs)];
    if (!point || time > activityCutoff || transaction.successful === false || transaction.valueAvailable === false
      || !Number.isFinite(transaction.value) || transaction.value <= 0) continue;
    point.volumeUsd = (point.volumeUsd ?? 0) + transaction.value;
  }
  const pnl = walletData.tradePerformance?.realizedPnlUsd;
  const hasPnl = typeof pnl === 'number' && Number.isFinite(pnl);
  const tradePerformance = walletData.tradePerformance;
  const verifiedCount = walletData.transactions.filter((transaction) => transaction.successful === true).length;
  async function exportProfile() {
    setExporting(true);
    try {
      const blob = await downloadWalletProfilePdf(analysisId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'onchain-wallet-profile.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not export this profile.');
    } finally {
      setExporting(false);
    }
  }
  const activityChart = (
    <Suspense fallback={<WeeklyChartLoading />}>
      <ActivityChart data={chart} />
    </Suspense>
  );
  return (
    <div className="app-shell profiler-results">
      <main className="workspace">
        <ProfilerHeader>
          <button className="primary profile-export" type="button" disabled={exporting} onClick={exportProfile}>
            <Download size={15} aria-hidden="true" /> {exporting ? 'Exporting PDF…' : 'Export Profile'}
          </button>
        </ProfilerHeader>
        <div className="page">
          <div className="page-title">
            <div>
              <h1>Wallet profiler</h1>
              <p>Understand a wallet through its behavior.</p>
            </div>
          </div>
          <div className="dashboard-query-row">
          <div className="wallet-heading">
            <div>
              <div className="wallet-title">
                <h1 title={firstObserved ? `Available history: ${firstObserved} – ${endDate}` : 'No activity observed'}>{address}</h1>
                <button
                  aria-label="Copy wallet address"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(address);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1600);
                    } catch {
                      setModal(address);
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
              <div className="dashboard-chips">
                <button type="button" className={`dashboard-chip risk-tone-${riskBand.toLowerCase()}`} onClick={() => updateRoute('risk')}>
                  <span className="profile-risk-dot" /> {riskBand} risk
                </button>
                <button type="button" className="dashboard-chip profile-primary-chip" onClick={() => updateRoute('evidence')}>{classification}</button>
              </div>
            </div>
          </div>
          {searchForm}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {walletData.transactionCoverage?.complete === false && (
            <p className="provenance">
              {walletData.transactionCoverage.timedOut ? 'Transaction retrieval timed out.' : 'Transaction limit reached.'} This analysis uses {walletData.transactionCoverage.fetched.toLocaleString()} fetched transactions
              and other available wallet data. Transaction totals and activity charts are partial;
              profile scores use the available verified activity and existing scoring rules.
            </p>
          )}
          <Tabs
            id="wallet-details"
            value={tab}
            onValueChange={selectTab}
          >
            {tabsList}
            <TabsContent value="overview" className="profiler-overview overview-results">
              <div className="design-overview-top">
                <OverviewProfile profiles={profileResults} onEvidence={() => updateRoute('evidence')} />
                <div className="design-overview-side">
                  <MetricCards items={[
                    { label: 'Total balance', value: hasBalanceSnapshot(walletData) ? { amount: walletData.totalBalance, format: usd } : 'Unavailable', note: hasBalanceSnapshot(walletData) ? `${currentHoldings(walletData).length.toLocaleString()} assets held` : 'Current Ethereum assets' },
                    { label: 'Transactions', value: { amount: count, format: formatCount }, note: `${verifiedCount.toLocaleString()} confirmed successful` },
                    {
                      label: 'Realized P&L',
                      value: hasPnl ? { amount: pnl, format: formatPnl } : 'Unavailable',
                      tone: hasPnl ? (pnl > 0 ? 'positive' : pnl < 0 ? 'negative' : undefined) : undefined,
                      note: tradePerformance?.tradedTimes == null ? 'Provider-reported trading results' : `${tradePerformance.tradedTimes.toLocaleString()} recorded trades`,
                    },
                  ]} />
                </div>
              </div>
              <div className="main-grid overview-activity-grid">
                <div className="left-col">{activityChart}</div>
                <div className="right-col overview-activity-side">
                  <MetricCards items={[
                    { label: 'Activity signals detected', value: { amount: riskSignals.filter((signal) => signal.detected).length, format: (value) => `${Math.round(value)} / ${riskSignals.length}` }, tone: 'overview-lavender' },
                    { label: 'Behavioral risk score', value: { amount: riskScore, format: (value) => `${Math.round(value)}/100` }, tone: 'overview-lavender' },
                  ]} />
                  <div className={`design-card overview-context risk-tone-${riskBand.toLowerCase()}`}>
                    <button type="button" className="dashboard-chip" onClick={() => updateRoute('risk')}><span className="profile-risk-dot" /> {riskBand} risk</button>
                    <p>This band summarizes observed activity signals.</p>
                  </div>
                </div>
              </div>
              <OverviewHeatmap
                key={analysisId}
                monthlyActivity={monthlyActivity}
                dailyActivity={observedHeatDays}
                onViewActivity={(month) => {
                  setActivityMonth({ analysisId, month });
                  updateRoute('activity');
                }}
              />
            </TabsContent>
            <TabsContent value="activity" className="activity-view animated-dashboard">
              <ActivitySummary data={walletData} activeDays={active} />
              <section className="panel transaction-panel" ref={transactionPanel}>
                <TransactionTable
                  key={`${analysisId}-${selectedMonth ?? 'all'}`}
                  transactions={activityTransactions}
                  onProtocol={setSelectedProtocol}
                  activityLayout
                  monthFilter={selectedMonth ? { label: monthLabel(selectedMonth), clear: () => setActivityMonth(null) } : undefined}
                />
              </section>
              <OverviewHeatmap
                key={analysisId}
                monthlyActivity={monthlyActivity}
                dailyActivity={observedHeatDays}
                initialMonth={selectedMonth}
                activityLabel="View transactions"
                onViewActivity={(month) => setActivityMonth({ analysisId, month })}
              />
            </TabsContent>
            <TabsContent value="balances" className="animated-dashboard">
              <BalancesPanel key={address + walletData.asOf} data={walletData} />
            </TabsContent>
            <TabsContent value="movements" className="animated-dashboard">
              <TokenMovementsPanel key={address + walletData.asOf} data={walletData} />
            </TabsContent>
            <TabsContent value="flows" className="animated-dashboard">
              <FundFlows key={address + walletData.asOf} data={walletData} />
            </TabsContent>
            <TabsContent value="counterparties" className="animated-dashboard">
              <CounterpartiesPanel key={address + walletData.asOf} data={walletData} />
            </TabsContent>
            <TabsContent value="risk" className="animated-dashboard">
              <RiskOverview data={walletData} indicators={serverIndicators} />
            </TabsContent>
            <TabsContent value="evidence" className="animated-dashboard">
              <ProfileEvidence profiles={profileResults} indicators={serverIndicators} transactionByHash={transactionByHash} ruleVersion={ruleVersion} />
              <details className="evidence-about">
                <summary>Data coverage and methodology</summary>
                <section className="panel data-provenance">
                  <div className="panel-heading">
                    <div>
                      <h2>Data coverage and provenance</h2>
                      <p>What was available for this analysis</p>
                    </div>
                  </div>
                  <dl>
                    <div><dt>Sources</dt><dd>{dataSource}</dd></div>
                    <div><dt>Mapping version</dt><dd>{mappingVersion}</dd></div>
                    <div><dt>Analysis scope</dt><dd>Full lifetime · available records from {firstObserved ?? dateForIndex(0)} to {endDate}</dd></div>
                    <div><dt>Profile assessability</dt><dd>{profileResults.filter((profile) => profile.status !== 'NOT_ASSESSED').length} of {profileResults.length} assessed</dd></div>
                    <div><dt>Processed records</dt><dd>{count.toLocaleString()} transactions</dd></div>
                    <div><dt>Protocol attribution</dt><dd>{identifiedProtocolShare.toFixed(1)}% identified</dd></div>
                    <div><dt>Balance snapshots (last 90 days)</dt><dd>{walletData.enrichmentCoverage.historicalBalances ? `${walletData.historicalBalances.length.toLocaleString()} records` : 'Unavailable'}</dd></div>
                    <div><dt>Dedicated counterparties</dt><dd>{walletData.enrichmentCoverage.counterparties ? `${walletData.flows.length.toLocaleString()} returned` : 'Unavailable'}</dd></div>
                    <div><dt>Trade performance</dt><dd>{walletData.enrichmentCoverage.tradePerformance ? 'Available' : 'Unavailable'}</dd></div>
                    <div><dt>Analysis cutoff</dt><dd>{new Date(asOf).toLocaleString('en-US', { timeZone: 'UTC' })} UTC</dd></div>
                    <div><dt>Provider cutoff</dt><dd>{providerCutoff ? `${new Date(providerCutoff).toLocaleString('en-US', { timeZone: 'UTC' })} UTC` : 'Not reported'}</dd></div>
                  </dl>
                  <div className="provenance">
                    <Info size={18} /> Provider pages are retrieved before a profile is saved. If one provider is unavailable, another configured source may complete the analysis. Profiles without sufficient evidence remain unassessed.
                  </div>
                </section>
                <section className="panel methodology">
                  <h2>How to read this profile</h2>
                  <div className="detail-grid">
                    <div>
                      <h3>Behavioral profiles</h3>
                      <p>
                        Active Trader, Long-Term Holder, DeFi Participant,
                        Staking Participant, and Dormant or New Wallet
                        are assessed independently. A
                        wallet may match several profiles. Read every result with
                        its decision status, score where assessable, and supporting evidence.
                      </p>
                    </div>
                    <div>
                      <h3>Behavioral anomaly score</h3>
                      <p>
                        Read this activity indicator alongside the supporting
                        evidence and available history. It is not a fraud,
                        sanction, credit, security or investment-risk rating.
                      </p>
                    </div>
                  </div>
                </section>
              </details>
            </TabsContent>
          </Tabs>
          <footer className="footer">
            <span>
              <img className="footer-logo" src="/brand-logo.png" alt="" /> OnChain Wallet Profiler
            </span>
            <span>© {new Date().getFullYear()} OnChain Wallet Profiler</span>
          </footer>
        </div>
      </main>
      <Dialog
        open={!!selectedProtocol}
        onOpenChange={(open) => !open && setSelectedProtocol(null)}
      >
        <DialogContent className="protocol-dialog">
          <DialogTitle>
            {selectedProtocol === 'Unknown'
              ? 'Unattributed transactions'
              : selectedProtocol === 'No protocol'
                ? 'Direct wallet transfers'
                : selectedProtocol + ' transactions'}
          </DialogTitle>
          <DialogDescription>
            Transactions for this wallet across available lifetime history. Expand a
            transaction to see every token movement and address.
          </DialogDescription>
          <TransactionTable
            key={address + walletData.asOf + selectedProtocol}
            transactions={walletData.transactions.filter(
              (t) => t.protocol === selectedProtocol,
            )}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={!!modal} onOpenChange={(open) => !open && setModal(null)}>
        <DialogContent className="detail-modal">
          <DialogTitle>Profile details</DialogTitle>
          <DialogDescription>{modal}</DialogDescription>
        </DialogContent>
      </Dialog>
    </div>
  );
}
