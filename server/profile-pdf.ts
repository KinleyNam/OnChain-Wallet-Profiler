import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { hasBalanceSnapshot, usd } from '../lib/wallet-data';
import type { AnalysisRecord } from './analysis';
import type { calculateIndicators } from './indicators';

export async function createProfilePdf(record: AnalysisRecord, risk: ReturnType<typeof calculateIndicators>) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('OnChain Wallet Profile');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([612, 792]);
  let y = 740;
  const clean = (value: string) => value.replace(/[−–—]/g, '-').replaceAll('×', 'x').replace(/[^\x20-\x7e]/g, ' ').trim();

  function write(value: string, size = 10, heading = false) {
    const font = heading ? bold : regular;
    let line = '';
    function draw(text: string) {
      if (y < 54) {
        page = pdf.addPage([612, 792]);
        y = 740;
      }
      page.drawText(text, { x: 48, y, size, font, color: rgb(0.12, 0.10, 0.19) });
      y -= size + 6;
    }
    for (const word of clean(value).split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (line && font.widthOfTextAtSize(next, size) > 516) {
        draw(line);
        line = word;
      } else line = next;
    }
    if (line) draw(line);
  }

  write('OnChain Wallet Profile', 23, true);
  write(record.address, 11);
  write('Ethereum mainnet | Available lifetime history');
  write('This PDF summarizes the analysis. The JSON export contains the full record.');
  write(`Analysis cutoff: ${record.analysisCutoff}`);
  write(`Sources: ${(record.sources ?? [record.source]).join(', ')} | Rules: ${record.ruleVersion}`);
  write(`Transaction coverage: ${record.data.transactionCoverage?.complete === true ? 'Retrieved available pages' : 'Incomplete or unavailable'}`);
  y -= 12;
  write('Wallet overview', 14, true);
  write(`Primary profile: ${record.primaryProfile}`);
  write(`Transactions loaded: ${record.data.transactions.length.toLocaleString('en-US')}`);
  write(`Current balance: ${hasBalanceSnapshot(record.data) ? usd(record.data.totalBalance) : 'Unavailable'}`);
  y -= 12;
  write('Profile evidence', 14, true);
  for (const profile of record.profiles) {
    write(`${profile.name} | ${profile.status.replaceAll('_', ' ')}${profile.score == null ? '' : ` | ${profile.score}/100`}`, 11, true);
    write(profile.evidence);
    if (profile.matchedRules.length) write(`Matched rules: ${profile.matchedRules.map(({ id }) => id).join(', ')}`);
    y -= 4;
  }
  y -= 8;
  write(`Behavioral indicators: ${risk.score}/100 | ${risk.band}`, 14, true);
  for (const signal of risk.signals) {
    write(`${signal.name} (${signal.detected ? 'detected' : 'not detected'}): ${signal.value}`);
  }
  for (const [index, sheet] of pdf.getPages().entries()) {
    sheet.drawText(`OnChain Wallet Profiler | ${index + 1} / ${pdf.getPageCount()}`, { x: 48, y: 28, size: 9, font: regular });
  }
  return Buffer.from(await pdf.save());
}
