import { Info, TrendingUp, Hourglass, Landmark, LockKeyhole, Moon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Pie, PieChart, ResponsiveContainer, Sector, Tooltip } from 'recharts';
import { currentHoldings, hasBalanceSnapshot, usd, type WalletData } from '@/lib/wallet-data';
import type { ProfileResult } from '../server/analysis';
import { TokenMark } from './token-mark';

type AnimatedValue = { amount: number; format: (amount: number) => string };

export const formatCount = (value: number) => Math.round(value).toLocaleString();

export function CountUp({ amount, format }: AnimatedValue) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!amount) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const start = performance.now() + 160;
    let frame: number;
    const tick = (now: number) => {
      const elapsed = Math.min(1, Math.max(0, (now - start) / 950));
      const position = motion.matches ? 1 : 1 - (1 - elapsed) ** 3;
      setProgress(position);
      if (position < 1) frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [amount]);

  return (
    <span className="overview-count-up">
      <span className="overview-count-final">{format(amount)}</span>
      <span className="overview-count-current" aria-hidden="true">{format(amount * progress)}</span>
    </span>
  );
}

export function MetricCards({ items }: { items: Array<{ label: string; value: string | AnimatedValue; note?: string; tone?: string }> }) {
  return <div className="design-metrics">{items.map((item) => <div className={`design-metric ${item.tone ?? ''}`} key={item.label}>
    <span>{item.label}</span><strong>{typeof item.value === 'string' ? item.value : <CountUp {...item.value} />}</strong>{item.note && <small>{item.note}</small>}
  </div>)}</div>;
}

const profileIcons = {
  'Active trader': TrendingUp,
  'Long-term holder': Hourglass,
  'DeFi participant': Landmark,
  'Staking participant': LockKeyhole,
  'Dormant or new wallet': Moon,
};

export function OverviewProfile({ profiles, onEvidence }: { profiles: ProfileResult[]; onEvidence: () => void }) {
  const assignedCondition = profiles.find((profile) => profile.assigned && profile.score === null);
  const colors = ['#8856f3', '#79a4f5', '#ffc42b'];
  const ranked = profiles.flatMap((profile) => profile.score != null && profile.score > 0 ? [{ ...profile, score: profile.score }] : [])
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const total = ranked.reduce((sum, profile) => sum + profile.score, 0);
  const slices = total > 0 ? ranked.map(({ score }, index) => {
    const earlierScore = ranked.slice(0, index).reduce((sum, profile) => sum + profile.score, 0);
    return `${colors[index]} ${earlierScore / total * 360}deg ${(earlierScore + score) / total * 360}deg`;
  }) : [];

  return (
    <section className="design-card overview-profile-card">
      <div className="design-card-title">
        <h2>Behavioral profile</h2>
        <button className="overview-evidence-link" type="button" onClick={onEvidence}>View all rules</button>
      </div>
      {ranked.length ? (
        <div className="overview-profile-body">
          <div className="profile-donut">
            {total > 0 && <span className="profile-donut-sweep" aria-hidden="true" style={{ background: `conic-gradient(from 90deg, ${slices.join(', ')})` }} />}
            <div><span>Top {ranked.length} {ranked.length === 1 ? 'profile' : 'profiles'}</span></div>
          </div>
          <ul className="overview-profile-scores">
            {ranked.map((profile, index) => {
              const Icon = profileIcons[profile.name as keyof typeof profileIcons] ?? Info;
              const color = colors[index];
              return (
                <li key={profile.name}>
                  <Icon size={17} color={color} aria-hidden="true" />
                  <div>
                    <div className="overview-profile-score-label"><span>{profile.name}</span><strong><CountUp amount={profile.score} format={(value) => `${Math.round(value)}/100`} /></strong></div>
                    <div className="overview-score-track" aria-hidden="true"><i style={{ width: `${profile.score}%`, background: color }} /></div>
                    <small className="overview-profile-score-status">{profile.assigned ? 'Assigned' : 'Not assigned'}</small>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : !assignedCondition && (
        <p className="overview-profile-empty">{profiles.some((profile) => profile.score != null) ? 'No assessed profile earned points.' : 'No scored profiles are available for this wallet.'}</p>
      )}
      {assignedCondition && (
        <div className="overview-condition-profile">
          <Moon size={20} aria-hidden="true" />
          <div>
            <span>Assigned</span>
            <h3>{assignedCondition.name}</h3>
            <p>{assignedCondition.evidence}</p>
          </div>
        </div>
      )}
    </section>
  );
}

export function AllocationCard({ data }: { data: WalletData }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const held = currentHoldings(data);
  const slices = held.filter((holding) => Number.isFinite(holding.value) && holding.value > 0).sort((a, b) => b.value - a.value);
  const total = slices.reduce((sum, holding) => sum + holding.value, 0);
  const colors = ['#7e59ef', '#c1aff7', '#9157f3', '#ae8ff6', '#ffc432'];
  const chartData = slices.slice(0, colors.length).map(({ tokenAddress, symbol, value }, index) => ({
    key: tokenAddress, tokenAddress, symbol, value, fill: colors[index],
  }));
  if (slices.length > colors.length) {
    const otherValue = slices.slice(colors.length).reduce((sum, holding) => sum + holding.value, 0);
    chartData.push({ key: 'others', tokenAddress: '', symbol: 'Others', value: otherValue, fill: '#696477' });
  }
  const selected = chartData.find((slice) => slice.key === selectedKey);
  const toggle = (key: string) => setSelectedKey((current) => current === key ? null : key);
  return <section className="design-card allocation-card">
    <h2 className="design-card-title">Allocation</h2>
    {slices.length ? <>
      <div className="allocation-plot">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie dataKey="value" nameKey="symbol" innerRadius="68%" outerRadius="94%"
              stroke="#08060c" strokeWidth={2} isAnimationActive={false}
              onClick={(_, index) => toggle(chartData[index].key)}
              data={chartData}
              shape={(props) => <Sector {...props} opacity={!selected || selected.key === props.payload.key ? 1 : 0.4} />} />
            <Tooltip formatter={(value) => usd(Number(value))} contentStyle={{ background: 'var(--surface)', borderColor: 'var(--border)' }} itemStyle={{ color: 'var(--foreground)' }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="allocation-center" aria-live="polite"><span>{selected?.symbol ?? 'Total'}</span><strong>
          {selected && usd(selected.value)}<span hidden={!!selected}><CountUp amount={total} format={usd} /></span>
        </strong></div>
    </div>
      <div className="allocation-legend">{chartData.map((holding) => <button type="button" key={holding.key} aria-pressed={selectedKey === holding.key}
        title={`${holding.symbol}: ${usd(holding.value)}`} onClick={() => toggle(holding.key)}>
        <span><i style={{ background: holding.fill }} />{holding.key !== 'others' && <TokenMark tokenAddress={holding.tokenAddress} symbol={holding.symbol} />}{holding.symbol}</span>
        <b>{holding.value / total < 0.001 ? '<0.1%' : `${((holding.value / total) * 100).toFixed(1)}%`}</b>
      </button>)}</div>
    </> : <p className="design-empty">{!hasBalanceSnapshot(data) ? 'Current balances are unavailable.' : held.length ? 'No USD values are available for current holdings.' : 'No assets are currently held.'}</p>}
  </section>;
}

type FlowBar = { id?: string; label: string; incoming: number; outgoing: number };
const compactDollar = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
export const chartDollar = (amount: number) => amount >= 1_000 ? compactDollar.format(amount) : usd(amount);

export function DualFlowChart({ title, subtitle, items, unavailable = false, limit = 8, compactAxis = false, emptyMessage = 'No valued movements were returned.' }: {
  title: string; subtitle: string; items: FlowBar[]; unavailable?: boolean; limit?: number; compactAxis?: boolean; emptyMessage?: string;
}) {
  const ranked = [...items].sort((a, b) => (b.incoming + b.outgoing) - (a.incoming + a.outgoing)).slice(0, limit);
  const max = Math.max(0, ...ranked.map((item) => Math.max(item.incoming, item.outgoing))) || 1;
  const axisLabel = compactAxis ? chartDollar : usd;
  return <section className="design-card dual-flow-card">
    <div className="design-card-title">{title}<span>{subtitle} · available history</span></div>
    {unavailable ? <p className="design-empty"><Info size={16} /> USD prices were unavailable for these movements.</p> : ranked.length ? <>
      <div className="flow-chart-legend"><span><i className="legend-in" /> Incoming</span><span><i className="legend-out" /> Outgoing</span></div>
      <div className="flow-chart-axis"><span>Amount (USD)</span><span>{axisLabel(0)}</span><span>{axisLabel(max / 2)}</span><span>{axisLabel(max)}</span></div>
      <div className="dual-flow-rows">{ranked.map((item) => <div className="dual-flow-row" key={item.id ?? item.label}>
        <span title={item.label}>{item.label}</span>
        <div className="flow-bar-detail">
          <i className="flow-in" data-positive={item.incoming > 0 || undefined} style={{ width: `${(item.incoming / max) * 100}%` }} />
          <i className="flow-out" data-positive={item.outgoing > 0 || undefined} style={{ width: `${(item.outgoing / max) * 100}%` }} />
          <span className="sr-only">Incoming {usd(item.incoming)}, outgoing {usd(item.outgoing)}</span>
          <span className="flow-tooltip" aria-hidden="true">Incoming {usd(item.incoming)} · Outgoing {usd(item.outgoing)}</span>
        </div>
      </div>)}</div>
    </> : <p className="design-empty">{emptyMessage}</p>}
  </section>;
}

export const activityMetricLabels = ['Transactions', 'Active days', 'Avg. active day', 'Verified status'] as const;

export function ActivitySummary({ data, activeDays }: { data: WalletData; activeDays: number }) {
  const verified = data.transactions.filter((transaction) => transaction.successful !== undefined).length;
  const count = data.daily.reduce((sum, total) => sum + total, 0);
  return <MetricCards items={[
    { label: activityMetricLabels[0], value: { amount: count, format: formatCount } },
    { label: activityMetricLabels[1], value: { amount: activeDays, format: formatCount } },
    { label: activityMetricLabels[2], value: { amount: activeDays ? count / activeDays : 0, format: (value) => value.toFixed(1) }, tone: 'activity-average' },
    { label: activityMetricLabels[3], value: data.transactions.length ? { amount: verified / data.transactions.length * 100, format: (value) => `${Math.round(value)}%` } : 'Unavailable', note: 'Transactions with receipt status' },
  ]} />;
}

