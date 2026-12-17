import { ChevronDown, CircleAlert, Tag } from 'lucide-react';
import type { ReactNode } from 'react';
import { CHAINABUSE_REPORT_SIGNAL, formatEvidenceValue, type RiskIndicators, type Transaction } from '@/lib/wallet-data';
import type { ProfileResult } from '../server/analysis';
import { formatCount, MetricCards } from './dashboard-views';
import { ProfileTransactionProof } from './profile-transaction-proof';

export const evidenceMetricLabels = ['Findings', 'Risk findings', 'Average profile score', 'Linked transactions'] as const;

function EvidenceRow({ name, summary, status, risk = false, children }: {
  name: string; summary: string; status: string; risk?: boolean; children: ReactNode;
}) {
  const Icon = risk ? CircleAlert : Tag;
  return <details className="profile-evidence-row">
    <summary>
      <span className="evidence-icon"><Icon size={15} aria-hidden="true" /></span>
      <span className="evidence-summary"><strong>{name}</strong><span>{summary}</span></span>
      <span className="evidence-status">{status}</span>
      <ChevronDown className="evidence-chevron" size={16} aria-hidden="true" />
    </summary>
    <div className="evidence-body">{children}</div>
  </details>;
}

function profileStatus(profile: ProfileResult) {
  if (profile.status === 'NOT_ASSESSED') return 'Not enough data';
  const result = profile.assigned ? 'Assigned' : 'Not assigned';
  if (profile.score === null) return profile.assigned ? result : 'Condition not met';
  return `${profile.score}/100 · ${result}`;
}

export function ProfileEvidence({ profiles, indicators, transactionByHash, ruleVersion }: {
  profiles: ProfileResult[];
  indicators: RiskIndicators;
  transactionByHash: Map<string, Transaction>;
  ruleVersion: string;
}) {
  const report = indicators.abuseScreening?.direct?.report;
  const triggered = indicators.signals.filter((signal) => signal.detected);
  const assigned = profiles.filter((profile) => profile.assigned).length;
  const scores = profiles.flatMap(({ score, status }) => score !== null && status !== 'NOT_ASSESSED' ? [score] : []);
  const average = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
  const links = new Set(profiles.flatMap((profile) => (profile.relatedTransactions ?? []).map(({ hash }) => hash.toLowerCase())));
  return <div className="profile-evidence-view">
    <MetricCards items={[
      { label: evidenceMetricLabels[0], value: { amount: assigned + triggered.length, format: formatCount } },
      { label: evidenceMetricLabels[1], value: { amount: triggered.length, format: formatCount } },
      { label: evidenceMetricLabels[2], value: average === null ? '—' : { amount: average, format: (value) => `${Math.round(value)}/100` } },
      { label: evidenceMetricLabels[3], value: { amount: links.size, format: formatCount } },
    ]} />
    <section className="evidence-list" aria-labelledby="profile-evidence-heading">
      <h2 id="profile-evidence-heading">Profile evidence</h2>
      {triggered.map((signal) => <EvidenceRow key={signal.name} name={signal.name} summary={signal.value} status="Triggered" risk>
        {signal.name === CHAINABUSE_REPORT_SIGNAL
          ? <p>This finding comes from Chainabuse public reports. {report && <>Report ID {report.id}.</>}</p>
          : <p>This indicator is calculated from wallet activity. Individual supporting transactions aren’t available for this finding.</p>}
      </EvidenceRow>)}
      {profiles.map((profile) => <EvidenceRow key={profile.name} name={profile.name} summary={profile.evidence} status={profileStatus(profile)}>
        <ProfileTransactionProof profile={profile} transactionByHash={transactionByHash} />
        {profile.matchedRules.length > 0 && <p>Matched rules ({ruleVersion}): {profile.matchedRules.map((rule) => `${rule.id} +${rule.points}`).join(', ')}</p>}
        {profile.missingInputs.length > 0 && <p>Missing inputs: {profile.missingInputs.join(', ')}</p>}
        {Object.keys(profile.variables).length > 0 && <details className="evidence-values">
          <summary>Measured values</summary>
          <dl>{Object.entries(profile.variables).map(([name, value]) => <div key={name}>
            <dt>{name.replaceAll('_', ' ')}</dt><dd>{formatEvidenceValue(value)}</dd>
          </div>)}</dl>
        </details>}
      </EvidenceRow>)}
    </section>
  </div>;
}
