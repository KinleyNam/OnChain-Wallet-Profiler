import './wallet-loading.css';
import { balanceMetricLabels, fundFlowMetricLabels, protocolMetricLabels, protocolVolumeColumns } from './wallet-panels';
import { activityMetricLabels } from './dashboard-views';
import { evidenceMetricLabels } from './profile-evidence';

function LoadingValue({ width = 'medium' }: { width?: 'short' | 'medium' | 'long' }) {
  return <span className={`loading-value loading-value-${width}`} aria-hidden="true" />;
}

function LoadingMetrics({ labels, hasNotes, noteOnLast }: { labels: readonly string[]; hasNotes?: boolean; noteOnLast?: boolean }) {
  return (
    <div className="design-metrics">
      {labels.map((label, index) => (
        <div className="design-metric" key={label}>
          <span>{label}</span>
          <strong><LoadingValue /></strong>
          {(hasNotes || (noteOnLast && index === labels.length - 1)) && <small><LoadingValue width="short" /></small>}
        </div>
      ))}
    </div>
  );
}

export function WeeklyChartLoading() {
  return (
    <section className="panel activity-panel overview-weekly-chart wallet-loading" aria-hidden="true">
      <div className="panel-heading">
        <div>
          <h2>Weekly transactions</h2>
          <p className="overview-chart-subtitle-placeholder">USD total for priced transactions</p>
        </div>
        <div className="overview-chart-metrics loading-chart-metrics"><span>Transactions</span><span>USD volume</span></div>
      </div>
      <div className="chart loading-chart">
        <div className="loading-chart-plot">
          {[35, 54, 22, 43, 66, 29, 52, 74, 47, 31, 62, 54].map((height, index) => (
            <i key={index} style={{ height: `${height}%` }} />
          ))}
        </div>
      </div>
    </section>
  );
}

function LoadingAllocation({ compact = false }: { compact?: boolean }) {
  return (
    <section className="design-card allocation-card">
      <h2 className="design-card-title">Allocation</h2>
      <div className="allocation-plot loading-allocation-plot"><LoadingValue width="short" /></div>
      <div className="allocation-legend">
        {Array.from({ length: compact ? 6 : 7 }, (_, index) => (
          <div className="loading-allocation-row" key={index}><LoadingValue width="short" />{!compact && <LoadingValue width="short" />}</div>
        ))}
      </div>
    </section>
  );
}

function LoadingActivityHeatmap() {
  return (
    <section className="panel overview-monthly-heatmap wallet-loading" aria-hidden="true">
      <div className="panel-heading"><div><h2>Activity heatmap</h2><p>Select a month to see its daily activity.</p></div></div>
      {[0, 1, 2].map((row) => (
        <div className="overview-heat-months" key={row}>
          <LoadingValue width="short" />
          {Array.from({ length: 12 }, (_, month) => <span className="heat" key={month} />)}
        </div>
      ))}
    </section>
  );
}

export function WalletLoading({ section }: { section: string }) {
  if (section === 'Profile evidence') {
    return <div className="profile-evidence-view wallet-loading" aria-hidden="true">
      <LoadingMetrics labels={evidenceMetricLabels} />
      <section className="evidence-list">
        <h2>Profile evidence</h2>
        {[0, 1, 2, 3, 4].map((index) => <div className="profile-evidence-row loading-row" key={index}>
          <span className="evidence-icon" /><LoadingValue width="long" /><LoadingValue width="short" />
        </div>)}
      </section>
    </div>;
  }
  if (section === 'Risk indicators') {
    return <div className="risk-indicators-view wallet-loading" aria-hidden="true">
      <div className="risk-indicators-summary">
        <section className="design-card risk-score-card">
          <h2>Risk score</h2>
          <p>Share of indicators triggered</p>
          <div className="risk-score-gauge"><div className="risk-score-arc" /><strong><LoadingValue width="short" /></strong></div>
          <LoadingValue width="short" />
        </section>
        <section className="design-card risk-exposure-card">
          <h2>Counterparty exposure</h2>
          <p>USD value sent and received, grouped by counterparty type</p>
          <div className="risk-exposure-bar"><LoadingValue width="long" /></div>
          <LoadingValue /><LoadingValue width="short" />
        </section>
      </div>
      <section className="design-card risk-triggered-card">
        <h2>Triggered indicators</h2>
        <ul className="risk-triggered-list">{[0, 1].map((index) => <li key={index}><LoadingValue /></li>)}</ul>
      </section>
      <section className="design-card risk-checks-card">
        <h2>Checks passed</h2>
        <ul className="risk-checks-list">{[0, 1, 2].map((index) => <li key={index}><LoadingValue /></li>)}</ul>
      </section>
    </div>;
  }
  if (section === 'Balances') {
    return (
      <div className="balances-view wallet-loading" aria-hidden="true">
        <LoadingMetrics labels={balanceMetricLabels} noteOnLast />
        <div className="design-split balance-split">
          <LoadingAllocation />
          <section className="panel holdings-panel">
            <div className="panel-heading"><div><h2>Current holdings</h2><p>Token balances valued in USD</p></div></div>
            {Array.from({ length: 7 }, (_, index) => <div className="loading-row loading-holdings-row" key={index}>
              <LoadingValue /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" />
            </div>)}
          </section>
        </div>
      </div>
    );
  }
  if (section === 'Token movements') {
    return (
      <div className="token-movements-view wallet-loading" aria-hidden="true">
        <div className="design-split movement-charts">
          <LoadingAllocation compact />
          <section className="design-card dual-flow-card">
            <div className="design-card-title">Token movement <span>Inflow vs outflow for current holdings</span></div>
            <div className="dual-flow-rows">
              {[80, 66, 53, 43, 38, 29].map((width) => (
                <div className="dual-flow-row loading-token-flow" key={width}>
                  <LoadingValue width="short" />
                  <div><i style={{ width: `${width}%` }} /><i style={{ width: `${Math.min(90, width + 12)}%` }} /></div>
                </div>
              ))}
            </div>
          </section>
        </div>
        {['Token movements', 'Movement summary'].map((title) => (
          <section className="panel" key={title}>
            <div className="panel-heading"><h2>{title}</h2></div>
            {Array.from({ length: 6 }, (_, index) => (
              <div className="loading-row" key={index}><LoadingValue width="long" /><LoadingValue /><LoadingValue width="short" /></div>
            ))}
          </section>
        ))}
      </div>
    );
  }
  if (section === 'Fund flows' || section === 'Protocols used') {
    const isProtocols = section === 'Protocols used';
    const chartWidths = isProtocols ? [87, 75, 67, 58, 46, 35, 23, 16] : [80, 66, 53, 43, 38, 29];
    return (
      <div className={`${isProtocols ? 'protocol-usage-view' : 'fund-flows-view'} wallet-loading`} aria-hidden="true">
        <LoadingMetrics labels={isProtocols ? protocolMetricLabels : fundFlowMetricLabels} hasNotes={!isProtocols} />
        <section className="design-card dual-flow-card">
          <div className="design-card-title">{isProtocols ? 'Protocols volume' : 'Flow by counterparty'} <span>Incoming and outgoing USD totals</span></div>
          <div className="dual-flow-rows">
            {chartWidths.map((width) => (
              <div className="dual-flow-row loading-token-flow" key={width}>
                <LoadingValue width="short" />
                <div><i style={{ width: `${width}%` }} /><i style={{ width: `${Math.min(90, width + 12)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
        <section className={`panel ${isProtocols ? 'protocol-volume-panel' : 'flow-panel'}`}>
          {isProtocols
            ? <div className="loading-row">{protocolVolumeColumns.map((label) => <span key={label}>{label}</span>)}</div>
            : <div className="panel-heading"><h2>Counterparties</h2></div>}
          {Array.from({ length: isProtocols ? 8 : 7 }, (_, index) => (
            <div className="loading-row" key={index}>
              <LoadingValue /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" />
              {isProtocols && <LoadingValue width="short" />}
            </div>
          ))}
        </section>
      </div>
    );
  }
  if (section === 'Activity') {
    return (
      <>
        <LoadingMetrics labels={activityMetricLabels} noteOnLast />
        <section className="panel transaction-panel wallet-loading" aria-hidden="true">
          <div className="activity-ledger-heading"><h2>Transactions</h2><LoadingValue width="long" /></div>
          {Array.from({ length: 8 }, (_, row) => (
            <div className="loading-row" key={row}><LoadingValue /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" /><LoadingValue width="short" /></div>
          ))}
        </section>
        <LoadingActivityHeatmap />
      </>
    );
  }
  if (section !== 'Overview') {
    return (
      <section className="panel wallet-loading loading-table" aria-hidden="true">
        <h2>{section}</h2>
        {[0, 1, 2].map((row) => (
          <div className="loading-row" key={row}><LoadingValue width="long" /><LoadingValue /><LoadingValue width="short" /></div>
        ))}
      </section>
    );
  }

  return (
    <>
      <div className="design-overview-top wallet-loading" aria-hidden="true">
        <section className="design-card overview-profile-card">
          <div className="design-card-title"><h2>Behavioral profile</h2><span>View all rules</span></div>
          <div className="overview-profile-body">
            <div className="profile-donut loading-donut"><div><LoadingValue width="short" /></div></div>
            <ul className="overview-profile-scores">
              {[0, 1, 2].map((row) => (
                <li key={row}>
                  <LoadingValue width="short" />
                  <div>
                    <div className="overview-profile-score-label"><LoadingValue /><LoadingValue width="short" /></div>
                    <div className="overview-score-track" />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <div className="design-overview-side">
          <LoadingMetrics labels={['Total balance', 'Transactions', 'Realized P&L']} hasNotes />
        </div>
      </div>
      <div className="main-grid overview-activity-grid wallet-loading" aria-hidden="true">
        <div className="left-col"><WeeklyChartLoading /></div>
        <div className="right-col overview-activity-side">
          <LoadingMetrics labels={['Activity signals detected', 'Behavioral risk score']} />
          <div className="design-card overview-context">
            <span className="dashboard-chip"><LoadingValue width="short" /></span>
            <p>This band summarizes observed activity signals.</p>
          </div>
        </div>
      </div>
      <LoadingActivityHeatmap />
    </>
  );
}
