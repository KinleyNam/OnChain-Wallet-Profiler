import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { usd } from '@/lib/wallet-data';

type ActivityPoint = {
  day: string;
  range: string;
  transactions: number;
  volumeUsd: number | null;
};

const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });

export default function ActivityChart({ data }: { data: ActivityPoint[] }) {
  const [metric, setMetric] = useState<'transactions' | 'volumeUsd'>('transactions');
  const showVolume = metric === 'volumeUsd';
  const hasVolume = data.some((point) => point.volumeUsd !== null);
  const hasActivity = data.some((point) => point.transactions > 0);
  return (
    <section className="panel activity-panel overview-weekly-chart">
      <div className="panel-heading">
        <div>
          <h2>{showVolume ? 'Weekly volume' : 'Weekly transactions'}</h2>
          <p className={showVolume ? undefined : 'overview-chart-subtitle-placeholder'} aria-hidden={!showVolume}>
            USD total for priced transactions
          </p>
        </div>
        <fieldset className="overview-chart-metrics">
          <legend className="sr-only">Weekly chart metric</legend>
          <button type="button" aria-pressed={!showVolume} onClick={() => setMetric('transactions')}>Transactions</button>
          <button type="button" aria-pressed={showVolume} onClick={() => setMetric('volumeUsd')}>USD volume</button>
        </fieldset>
      </div>
      {(showVolume ? hasVolume : hasActivity) ? (
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--border)"
            />
            <XAxis
              dataKey="day"
              stroke="var(--text-muted)"
              axisLine={false}
              tickLine={false}
              minTickGap={20}
              fontSize={10}
            />
            <YAxis
              width={52}
              allowDecimals={showVolume}
              tickFormatter={showVolume ? (value) => compactUsd.format(value) : undefined}
              stroke="var(--text-muted)"
              axisLine={false}
              tickLine={false}
              fontSize={10}
            />
            <Tooltip
              labelFormatter={(label) => data.find((point) => point.day === label)?.range ?? label}
              formatter={(value, name) => [showVolume ? usd(Number(value)) : Number(value).toLocaleString('en-US'), name]}
              contentStyle={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                color: 'var(--foreground)',
                borderRadius: 8,
              }}
            />
            <Bar key={metric} dataKey={metric} name={showVolume ? 'USD volume' : 'Transactions'} fill="#a979ff" radius={[3, 3, 0, 0]} isAnimationActive="auto" animationBegin={180} animationDuration={900} animationEasing="ease-out" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      ) : <p className="chart overview-chart-empty">{showVolume ? 'No priced transactions are available for these weeks.' : 'No transactions were recorded in these weeks.'}</p>}
    </section>
  );
}
