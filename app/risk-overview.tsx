import { CircleCheck } from 'lucide-react';
import type { CSSProperties } from 'react';
import { CHAINABUSE_REPORT_SIGNAL, usd, type AbuseReport, type RiskIndicators, type WalletData } from '@/lib/wallet-data';
import { CountUp, formatCount } from './dashboard-views';

const exposureTypes = [
  { name: 'DEX', color: '#a287f4', pattern: /\b(?:dex|decentralized exchange|uniswap)\b/i },
  { name: 'Bridge', color: '#8b74cc', pattern: /\b(?:bridge|bridging)\b/i },
  { name: 'CEX', color: '#7762b3', pattern: /\b(?:cex|centralized exchange)\b/i },
  { name: 'Staking', color: '#6c5b9c', pattern: /\b(?:staking|lido)\b/i },
  { name: 'Lending', color: '#5a4e83', pattern: /\b(?:lending|aave)\b/i },
  { name: 'Mixer', color: '#493d6a', pattern: /\b(?:mixer|tornado cash)\b/i },
];
const unknown = { name: 'Unknown', color: '#3d344e' };

function counterpartyExposure(flows: WalletData['flows']) {
  const totals = new Map<string, { name: string; color: string; volume: number }>();
  for (const flow of flows) {
    const volume = flow.incoming + flow.outgoing;
    if (!Number.isFinite(volume) || volume <= 0) continue;
    const label = flow.label ?? '';
    const matches = exposureTypes.filter(({ pattern }) => pattern.test(label));
    const type = matches.length === 1 ? matches[0] : unknown;
    const previousVolume = totals.get(type.name)?.volume ?? 0;
    totals.set(type.name, { name: type.name, color: type.color, volume: previousVolume + volume });
  }
  const total = [...totals.values()].reduce((sum, { volume }) => sum + volume, 0);
  return [...totals.values()]
    .sort((a, b) => (a.name === unknown.name ? 1 : 0) - (b.name === unknown.name ? 1 : 0) || b.volume - a.volume)
    .map((item) => ({ ...item, share: item.volume / total * 100 }));
}

function ChainabuseScreening({ report }: { report: AbuseReport }) {
  return <section className="design-card">
    <h2>Chainabuse screening</h2>
    <p>{report.count ? report.count.toLocaleString() + (report.count === 1 ? ' public report found' : ' public reports found')
      : 'No public reports found'}</p>
    {report.report && <p>Report ID {report.report.id} &middot; {report.report.category} &middot; {report.report.checked ? 'Checked by Chainabuse' : 'Unchecked'}</p>}
  </section>;
}

export function RiskOverview({ data, indicators }: { data: WalletData; indicators: RiskIndicators }) {
  const { score, band, signals } = indicators;
  const triggered = signals.filter((signal) => signal.detected);
  const passed = signals.filter((signal) => !signal.detected && signal.assessed !== false);
  const unassessed = signals.filter((signal) =>
    !signal.detected && signal.assessed === false && signal.name !== CHAINABUSE_REPORT_SIGNAL);
  const exposure = counterpartyExposure(data.flows);

  return <div className="risk-indicators-view">
    <div className="risk-indicators-summary">
      <section className="design-card risk-score-card">
        <h2>Risk score</h2>
        <p>Share of checks triggered, including direct Chainabuse reports</p>
        <div className="risk-score-gauge">
          <div className="risk-score-arc" aria-hidden="true" style={{ '--risk-score-angle': `${score * 1.8}deg` } as CSSProperties} />
          <strong><CountUp amount={score} format={formatCount} /></strong>
        </div>
        <div className={`risk-score-badge risk-tone-${band.toLowerCase()}`}>{band} risk</div>
        <p className="risk-score-count"><CountUp amount={triggered.length} format={formatCount} /> of {signals.length} indicators triggered</p>
      </section>

      <section className="design-card risk-exposure-card">
        <h2>Counterparty exposure</h2>
        <p>USD value sent and received, grouped by counterparty type</p>
        {exposure.length ? <>
          <div className="risk-exposure-bar" aria-hidden="true">{exposure.map(({ name, color, share }) => (
            <div key={name} style={{ flexBasis: `${share}%`, backgroundColor: color }} />
          ))}</div>
          <ul className="risk-exposure-legend">{exposure.map(({ name, color, volume, share }) => (
            <li key={name}><span><i style={{ backgroundColor: color }} aria-hidden="true" />{name}</span><span>{usd(volume)}</span>
              <span>{share < 0.1 ? '<0.1%' : `${share.toFixed(1)}%`}</span></li>
          ))}</ul>
          {exposure.some(({ name }) => name === unknown.name) && <p className="risk-exposure-note">Unknown includes counterparties whose entity type could not be determined from their labels.</p>}
        </> : <p className="risk-panel-empty">No priced counterparty transfers are available.</p>}
      </section>
    </div>

    {indicators.abuseScreening?.direct && <ChainabuseScreening report={indicators.abuseScreening.direct} />}

    <section className="design-card risk-triggered-card">
      <h2>Triggered indicators</h2>
      <p>Activity and direct report checks that triggered</p>
      {triggered.length ? <ul className="risk-triggered-list">{triggered.map((signal) => (
        <li key={signal.name}><strong>{signal.name}</strong><p>{signal.value}</p></li>
      ))}</ul> : <p className="risk-panel-empty">No indicators were triggered.</p>}
    </section>

    <section className="design-card risk-checks-card">
      <h2>Checks passed</h2>
      {passed.length ? <ul className="risk-checks-list">{passed.map((signal) => (
        <li key={signal.name}><CircleCheck size={15} aria-hidden="true" /><div><strong>{signal.name}</strong><p>{signal.value}</p></div></li>
      ))}</ul> : <p className="risk-panel-empty">No checks passed.</p>}
      {unassessed.length > 0 && <div className="risk-unassessed">
        <h3>Insufficient data</h3>
        <ul>{unassessed.map((signal) => <li key={signal.name}>{signal.name}</li>)}</ul>
      </div>}
    </section>
  </div>;
}
