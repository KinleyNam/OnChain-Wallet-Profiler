import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { formatEvidenceValue, hasBalanceSnapshot, usd } from '../lib/wallet-data';
import type { AnalysisRecord } from './analysis';
import { analyzeIndicators } from './indicators';

const width = 595;
const height = 842;
const margin = 42;
const contentWidth = width - margin * 2;
const bottom = 62;

function color(hex: string) {
  const value = Number.parseInt(hex, 16);
  return rgb((value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
}

const palette = {
  ink: color('1D1830'), muted: color('53496B'), purple: color('6140A8'),
  lavender: color('F3EEFB'), line: color('E2DAEF'), subtle: color('FAF8FD'),
  amber: color('82400E'), amberBackground: color('FFF2DA'),
  red: color('961C40'), redBackground: color('FCEAF0'),
  green: color('216044'), greenBackground: color('ECF7F1'),
};

const number = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' });
const utc = (value: string | number) => {
  const instant = typeof value === 'number' ? value : Date.parse(/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value) ? `${value}Z` : value);
  return Number.isFinite(instant) ? `${date.format(instant)}, ${time.format(instant)} UTC` : 'Unavailable';
};

const titles = {
  overview: ['Wallet analysis overview', 'Ethereum mainnet  |  Available lifetime history'],
  risk: ['Risk indicators', 'Measured patterns and the records behind the triggered signals'],
  profiles: ['Profile evidence', 'Behavioral rule outcomes and supporting wallet activity'],
} as const;

function wrap(value: string, font: PDFFont, size: number, maxWidth: number) {
  const clean = value.replace(/[−–—]/g, '-').replaceAll('×', 'x').normalize('NFKD')
    .replace(/\p{Mark}/gu, '').replace(/[^\x20-\x7e]/g, ' ').trim();
  const lines: string[] = [];
  let line = '';
  for (const word of clean.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > maxWidth) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function createProfilePdf(record: AnalysisRecord) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('OnChain Wallet Analysis Report');
  pdf.setAuthor('OnChain Wallet Profiler');
  const [regular, bold, mono] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica), pdf.embedFont(StandardFonts.HelveticaBold), pdf.embedFont(StandardFonts.CourierBold),
  ]);
  let page!: PDFPage;
  let y = 0;
  let section: keyof typeof titles;

  function text(value: string, x: number, at: number, size = 10, ink = palette.ink, font = regular) {
    page.drawText(value, { x, y: at, size, font, color: ink });
  }

  function rule(at: number) {
    page.drawLine({ start: { x: margin, y: at }, end: { x: width - margin, y: at }, thickness: 0.7, color: palette.line });
  }

  function panel(x: number, top: number, w: number, h: number, fill: RGB, border?: RGB) {
    const radius = 8;
    const path = `M ${radius},0 H ${w - radius} Q ${w},0 ${w},${radius} V ${h - radius} Q ${w},${h} ${w - radius},${h} H ${radius} Q 0,${h} 0,${h - radius} V ${radius} Q 0,0 ${radius},0 Z`;
    page.drawSvgPath(path, { x, y: top, color: fill, borderColor: border, borderWidth: border ? 0.8 : 0 });
  }

  function header(key: keyof typeof titles, continued = false) {
    section = key;
    page = pdf.addPage([width, height]);
    const [title, subtitle] = titles[key];
    page.drawRectangle({ x: 0, y: height - 7, width, height: 7, color: palette.purple });
    text('ONCHAIN WALLET PROFILER', margin, 792, 10, palette.purple, bold);
    text(title, margin, 751, 30, palette.ink, bold);
    text(continued ? `${subtitle}  |  Continued` : subtitle, margin, 726, 10, palette.muted);
    y = 701;
  }

  function reserve(space: number) {
    if (y - space < bottom) header(section, true);
  }

  function annotation(label: string, url: string, x: number, baseline: number, font: PDFFont, size: number) {
    const entry = pdf.context.obj({
      Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0],
      Rect: [x, baseline - 2, x + font.widthOfTextAtSize(label, size), baseline + size + 1],
      A: { S: 'URI', URI: PDFString.of(url) },
    });
    page.node.addAnnot(pdf.context.register(entry));
  }

  function card(title: string, status: string, detail: string[]) {
    const body = detail.flatMap((line) => wrap(line, regular, 9.5, contentWidth - 28));
    const cardHeight = 37 + Math.max(1, body.length) * 12;
    reserve(cardHeight + 10);
    panel(margin, y, contentWidth, cardHeight, palette.lavender, palette.line);
    const statusWidth = bold.widthOfTextAtSize(status, 8.5);
    text(title, margin + 14, y - 22, 12, palette.ink, bold);
    text(status, width - margin - 14 - statusWidth, y - 21, 8.5, palette.purple, bold);
    body.forEach((line, i) => text(line, margin + 14, y - 37 - i * 12, 9.5, palette.muted));
    y -= cardHeight + 10;
  }

  function note(label: string, value: string) {
    const lines = wrap(value, regular, 9.5, contentWidth - 117);
    reserve(Math.max(1, lines.length) * 13 + 10);
    text(label, margin, y, 9, palette.purple, bold);
    lines.forEach((line, i) => text(line, margin + 117, y - i * 13, 9.5));
    y -= Math.max(1, lines.length) * 13 + 10;
  }

  const { data, profiles } = record;
  const { transactions } = data;
  const { risk, evidence } = analyzeIndicators(data);
  const detected = risk.signals.filter(({ detected }) => detected).length;
  const assessed = risk.signals.filter(({ assessed }) => assessed).length;
  const assignedProfiles = profiles.filter(({ assigned }) => assigned);
  const assigned = assignedProfiles.length;
  const unassessed = profiles.filter(({ status }) => status === 'NOT_ASSESSED').length;
  const colors = risk.band === 'High' ? [palette.red, palette.redBackground]
    : risk.band === 'Moderate' ? [palette.amber, palette.amberBackground] : [palette.green, palette.greenBackground];
  const byMonth = new Map<string, number>();
  const activeDays = new Set<string>();
  for (const { timestamp } of transactions) {
    if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(timestamp)) continue;
    const month = timestamp.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
    activeDays.add(timestamp.slice(0, 10));
  }

  header('overview');
  panel(margin, y, contentWidth, 58, palette.lavender);
  text('WALLET ADDRESS', margin + 15, y - 22, 8, palette.purple, bold);
  text(record.address, margin + 15, y - 42, 11, palette.ink, mono);
  if (/^0x[0-9a-f]{40}$/i.test(record.address)) {
    annotation(record.address, `https://etherscan.io/address/${record.address}`, margin + 15, y - 42, mono, 11);
  }
  y -= 75;
  const metrics = [
    [hasBalanceSnapshot(data) && Number.isFinite(data.totalBalance) ? usd(data.totalBalance) : 'Unavailable', 'Reported USD balance'],
    [number.format(transactions.length), 'Transactions retrieved'],
    [number.format(activeDays.size), 'Observed active days'],
  ];
  const metricWidth = (contentWidth - 20) / 3;
  metrics.forEach(([value, label], i) => {
    const x = margin + i * (metricWidth + 10);
    panel(x, y, metricWidth, 68, palette.subtle, palette.line);
    const metricSize = Math.min(17, 17 * (metricWidth - 24) / bold.widthOfTextAtSize(value, 17));
    text(value, x + 12, y - 34, metricSize, palette.ink, bold);
    text(label, x + 12, y - 52, 9, palette.muted);
  });
  y -= 100;

  text('Observed transaction activity', margin, y, 14, palette.ink, bold);
  if (byMonth.size) {
    const months = [...byMonth.keys()].sort();
    const last = months[months.length - 1];
    const [year, month] = last.split('-').map(Number);
    const earliestMonth = new Date(`${months[0]}-01T00:00:00Z`);
    const first = new Date(Math.max(earliestMonth.getTime(), Date.UTC(year, month - 12, 1)));
    const displayed: Array<{ month: string; count: number }> = [];
    for (; first.toISOString().slice(0, 7) <= last && displayed.length < 12; first.setUTCMonth(first.getUTCMonth() + 1)) {
      const key = first.toISOString().slice(0, 7);
      displayed.push({ month: key, count: byMonth.get(key) ?? 0 });
    }
    text('Monthly counts in the retrieved records  |  Up to 12 most recent months with coverage', margin, y - 17, 9, palette.muted);
    const chartX = margin + 46;
    const chartWidth = contentWidth - 53;
    const floor = y - 166;
    const max = Math.max(...displayed.map(({ count }) => count));
    const interval = Math.max(1, Math.ceil(max / 4));
    for (let i = 0; i <= 4; i++) {
      const at = floor + i * 30;
      text(number.format(i * interval), margin, at - 3, 8, palette.muted);
      page.drawLine({ start: { x: chartX, y: at }, end: { x: chartX + chartWidth, y: at }, thickness: 0.6, color: palette.line });
    }
    const cell = chartWidth / displayed.length;
    displayed.forEach(({ month, count }, i) => {
      const x = chartX + i * cell;
      const bar = Math.min(27, cell * 0.57);
      if (count) page.drawRectangle({ x: x + (cell - bar) / 2, y: floor, width: bar, height: 120 * count / (4 * interval), color: palette.purple });
      const label = month.slice(5) + '/' + month.slice(2, 4);
      text(label, x + (cell - regular.widthOfTextAtSize(label, 7.7)) / 2, floor - 16, 7.7, palette.muted);
    });
    y = floor - 47;
  } else {
    y -= 22;
    text('No dated transactions are available for the chart.', margin, y, 9.5, palette.muted);
    y -= 22;
  }

  rule(y + 13);
  note('Profile decision', assigned ? record.primaryProfile : 'No profile assigned in this snapshot.');
  note('Risk score', `${risk.score}/100, ${risk.band}. ${detected} of ${risk.signals.length} signals triggered.`);
  if (data.firstActivity && data.lastActivity) {
    note('Observed dates', `${data.firstActivity.slice(0, 10)} to ${data.lastActivity.slice(0, 10)} (UTC).`);
  }
  note('Snapshot cutoff', utc(record.analysisCutoff));
  note('Data sources', (record.sources ?? [record.source]).map((source) => ({ nansen: 'Nansen', etherscan: 'Etherscan', alchemy: 'Alchemy' }[source])).join(', '));
  header('risk');
  panel(margin, y, contentWidth, 60, colors[1]);
  text(`${risk.score}/100   ${risk.band}`, margin + 15, y - 28, 20, colors[0], bold);
  text(`${detected} of ${risk.signals.length} triggered  |  ${assessed} of ${risk.signals.length} assessable`, margin + 15, y - 47, 9, colors[0]);
  y -= 78;

  const reportDetail = risk.abuseScreening?.direct?.report;
  const support = [
    { threshold: 'At least 8 transactions in a 10-minute window.', detail: evidence.burst ? `Busiest window: ${utc(evidence.burst.start)} to ${utc(evidence.burst.end)}.` : '' },
    { threshold: 'At least 3 outgoing transfers within 10 minutes of receiving the same asset.', detail: evidence.firstRapidElapsedMs != null ? `The first linked receive/send pair was ${number.format(Math.round(evidence.firstRapidElapsedMs / 1000))} seconds apart.` : '' },
    { threshold: 'At least 65% of measured flow tied to one counterparty group.', detail: evidence.largestFlow ? `Largest group: ${evidence.largestFlow.label || evidence.largestFlow.name}. Group flow: ${usd(evidence.largestFlow.incoming + evidence.largestFlow.outgoing)} of ${usd(evidence.totalFlow)} measured flow.` : '' },
    { threshold: 'Peak daily USD value at least 3x the daily average.', detail: evidence.peakDay ? `Peak day: ${evidence.peakDay[0]} UTC. Recorded value: ${usd(evidence.peakDay[1])}. Average: ${usd(evidence.averageVolume)} per observed transaction day.` : '' },
    { threshold: 'One transaction type accounts for at least 70% of activity, with at least 5 transactions.', detail: '' },
    { threshold: 'One minute of the hour accounts for at least 25% of activity, with at least 5 transactions.', detail: evidence.busiestMinute ? `Most common UTC minute of the hour: :${evidence.busiestMinute}.` : '' },
    {
      threshold: 'At least one public report for the analyzed Ethereum address.',
      detail: reportDetail ? 'Report ID ' + reportDetail.id + ' | ' + reportDetail.category +
        ' | ' + (reportDetail.checked ? 'Checked by Chainabuse' : 'Unchecked') : '',
    },
  ];
  for (const [index, signal] of risk.signals.entries()) {
    if (!signal.detected) continue;
    const proof = support[index];
    card(signal.name, 'Triggered', [signal.value, proof.threshold, proof.detail]);
  }
  if (!detected) note('Result', 'No indicators triggered in the available records.');
  note('Score method', 'The score uses all seven checks as its denominator. Each triggered check contributes equally.');

  if (risk.abuseScreening?.direct) {
    const { direct, checkedAt } = risk.abuseScreening;
    note('Chainabuse', 'Public report screening at ' + utc(checkedAt));
    if (!direct.count) note('Direct reports', 'No public reports found for this address.');
  }

  header('profiles');
  panel(margin, y, contentWidth, 60, palette.lavender);
  text(assigned ? `${assigned} ${assigned === 1 ? 'profile' : 'profiles'} assigned` : 'No profile assigned', margin + 15, y - 28, 19, palette.ink, bold);
  text(`${profiles.length - unassessed} of ${profiles.length} assessed  |  ${unassessed} with missing evidence`, margin + 15, y - 47, 9, palette.muted);
  y -= 78;
  for (const profile of assignedProfiles) {
    const details = [profile.evidence];
    if (profile.score != null) details.push(`Score: ${profile.score}/100${profile.threshold != null ? ` | Assignment threshold: ${profile.threshold}/100` : ''}.`);
    if (profile.matchedRules.length) details.push(`Matched rules: ${profile.matchedRules.map(({ id, points }) => `${id} (${points} pts)`).join(', ')}.`);
    if (Object.keys(profile.variables).length) {
      details.push(`Measured inputs: ${Object.entries(profile.variables).map(([key, value]) => `${key.replaceAll('_', ' ')}: ${formatEvidenceValue(value)}`).join(' | ')}`);
    }
    card(profile.name, 'Assigned', details);
  }

  for (const [index, sheet] of pdf.getPages().entries()) {
    page = sheet;
    rule(44);
    text(`Ethereum mainnet  |  ${record.ruleVersion}`, margin, 27, 8, palette.muted);
    const position = `${index + 1} / ${pdf.getPageCount()}`;
    text(position, width - margin - bold.widthOfTextAtSize(position, 8), 27, 8, palette.muted, bold);
  }
  return Buffer.from(await pdf.save());
}
