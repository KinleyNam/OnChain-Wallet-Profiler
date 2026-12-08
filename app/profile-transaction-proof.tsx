import { ArrowDownLeft, ArrowUpRight, ChevronDown, ReceiptText } from 'lucide-react';
import type { ProfileResult } from '../server/classification';
import { quantity, shortAddress, timestamp, type Transaction } from '@/lib/wallet-data';

const emptyExplanations: Record<string, string> = {
  'Long-term holder': 'Retention is checked against historical balances. No recent outgoing or DEX transaction is linked to this result.',
  'Staking participant': 'The position and continuous history are checked from balances and position records. No deposit transaction hash is available.',
  'Dormant or new wallet': 'No wallet-initiated transaction hash is available. Dormancy is checked from complete transaction history, including the absence of recent sends.',
};

export function ProfileTransactionProof({
  profile,
  transactionByHash,
}: {
  profile: ProfileResult;
  transactionByHash: Map<string, Transaction>;
}) {
  const references = profile.relatedTransactions ?? [];
  const total = profile.relatedTransactionCount ?? references.length;
  if (!references.length) {
    return <p className="proof-empty">{emptyExplanations[profile.name] ?? 'No verified transaction hash is available for this result.'}</p>;
  }
  return (
    <div className="proof-list">
      <h3>Supporting transactions <span>({references.length === total ? total : `${references.length} of ${total}`})</span></h3>
      <ul>
        {references.map((reference) => {
          const transaction = transactionByHash.get(reference.hash.toLowerCase());
          const movements = transaction?.movements ?? [];
          const movement = movements.length === 1 ? movements[0] : undefined;
          const Icon = movement ? movement.direction === 'in' ? ArrowDownLeft : ArrowUpRight : ReceiptText;
          const counterparty = movement?.counterparty;
          return (
            <li key={reference.hash}>
              <details className="proof-transaction">
                <summary>
                  <span className="evidence-icon" data-direction={movement?.direction}><Icon size={15} aria-hidden="true" /></span>
                  <span className="proof-transaction-label"><strong>{reference.label}</strong><code title={reference.hash}>{shortAddress(reference.hash)}</code></span>
                  <span className="proof-transaction-meta">
                    {movement && <strong data-direction={movement.direction}>{movement.direction === 'in' ? '+' : '−'}{quantity(Math.abs(movement.amount))} {movement.token}</strong>}
                    {movements.length > 1 && <strong>{movements.length} transfers</strong>}
                    <time dateTime={reference.timestamp}>{timestamp(reference.timestamp)} UTC</time>
                  </span>
                  <ChevronDown className="evidence-chevron" size={14} aria-hidden="true" />
                </summary>
                <div className="proof-transaction-body">
                  <code>{reference.hash}</code>
                  {transaction ? (
                    <>
                      <p>{transaction.type} · {transaction.protocol} · {transaction.successful === undefined ? 'Receipt status unavailable' : transaction.successful ? 'Successful receipt' : 'Failed receipt'}</p>
                      {transaction.fromAddress && <p>From <code>{transaction.fromAddress}</code></p>}
                      {transaction.toAddress && <p>To <code>{transaction.toAddress}</code></p>}
                      {counterparty && <p>Transfer counterparty <code>{counterparty}</code></p>}
                      {movements.length > 0 && (
                        <ul>
                          {movements.map((movement) => (
                            <li key={movement.id}>
                              {movement.direction === 'in' ? 'Received' : 'Sent'} {quantity(Math.abs(movement.amount))} {movement.token}
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : <p>Transaction details are outside the loaded activity ledger.</p>}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
