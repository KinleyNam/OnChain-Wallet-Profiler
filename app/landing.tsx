import { useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Clock3,
  Coins,
  FileDown,
  IdCard,
  Images,
  Layers,
  MoonStar,
  Search,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { DemoButton } from './demo-button';

const views = [
  { route: 'Overview', path: '/overview', title: 'See the whole wallet', detail: 'Balance, P&L, primary profile and activity at a glance.', icon: IdCard },
  { route: 'Balances', path: '/balances', title: 'Read every holding', detail: 'Current tokens with USD value, share and 24 hour change.', icon: Wallet },
  { route: 'Activity', path: '/activity', title: 'Map daily activity', detail: 'A heatmap and filterable list of every verified transaction.', icon: Activity },
  { route: 'Token-movements', path: '/token-movements', title: 'Follow token movements', detail: 'Every transfer in and out, grouped by token and direction.', icon: ArrowLeftRight },
  { route: 'Fund-flows', path: '/fund-flows', title: 'Trace fund flows', detail: 'Who sends and receives value, ranked by share of total flow.', icon: ArrowDownUp },
  { route: 'Protocols-used', path: '/protocols-used', title: 'Spot protocol usage', detail: 'Protocols ranked by interactions, plus open DeFi positions.', icon: Layers },
  { route: 'Risk-indicators', path: '/risk-indicators', title: 'Check risk signals', detail: 'Six behavioral signals with the exact value that triggered them.', icon: ShieldCheck },
  { route: 'Profile-evidence', path: '/profile-evidence', title: 'Inspect the evidence', detail: 'The rules, measurements and missing data behind every profile.', icon: FileDown },
];

const signals = [
  ['Transaction bursts', '8+ transaction in 10 minutes', Activity],
  ['Repeated patterns', 'One type dominating activity', Layers],
  ['Timing checks', 'Same minute, every hour', Clock3],
  ['DeFi positions', 'Supplied, borrowed, staked', Coins],
  ['Verified receipts', 'Confirmed on chain', ShieldCheck],
  ['Risk score', 'Share of signals detected', IdCard],
  ['Trade P&L', 'Realized profit and win rate', ArrowUpRight],
  ['JSON export', 'Take the full analysis', FileDown],
  ['Balance history', 'Historical token balances', Wallet],
  ['NFT activity', 'Verified trades and collections', Images],
  ['Protocol usage', 'Interactions across Ethereum', Layers],
] as const;

const profiles = [
  { icon: Activity, title: 'Active Trader', detail: '10+ verified DEX trades on 3+ days' },
  { icon: Clock3, title: 'Long-Term Holder', detail: '80%+ of starting value retained' },
  { icon: Layers, title: 'DeFi Participant', detail: '5+ DeFi actions across 2+ protocols' },
  { icon: Coins, title: 'Staking Participant', detail: 'Verified deposit held 14+ days' },
  { icon: MoonStar, title: 'Dormant or New', detail: 'Under 30 days old, or 90 days inactive' },
];

export default function Landing() {
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');

  function openProfile(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = address.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(value)) {
      setError('Enter an Ethereum address: 0x followed by 40 hexadecimal characters.');
      return;
    }
    window.location.assign('/profiler?address=' + encodeURIComponent(value));
  }

  return (
    <div className="landing">
      <header className="landing-header">
        <div className="landing-wrap landing-nav">
          <div className="brand-group">
            <a href="/" className="brand" aria-label="OnChain home">
              <img className="brand-logo" src="/brand-logo.png" alt="" />
              <span>OnChain Wallet Profiler</span>
            </a>
            <DemoButton />
          </div>
          <nav aria-label="Main navigation">
            <a href="#views">Views</a>
            <a href="#how-it-works">How it works</a>
            <a href="#risk">Risk</a>
            <a href="#profiles">Profiles</a>
            <a className="nav-cta" href="/profiler">
              Open Profiler <ArrowRight size={16} />
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section className="landing-wrap landing-hero" aria-labelledby="landing-title">
          <div className="hero-copy">
            <h1 id="landing-title">Analyze. Understand. <em>TRUST</em></h1>
            <p>
              Get a complete on-chain identity of any Ethereum wallet —<br className="desktop-break" />
              with behavioural profiles, risk insights, and supporting evidence.
            </p>
            <form className="home-search" onSubmit={openProfile}>
              <label className="sr-only" htmlFor="home-wallet">Ethereum wallet address</label>
              <div className="home-search-field">
                <Search size={18} aria-hidden="true" />
                <input
                  id="home-wallet"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x... paste any Ethereum wallet address"
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setError('');
                  }}
                  aria-invalid={!!error}
                  aria-describedby={error ? 'home-error' : undefined}
                />
              </div>
              <button className="home-analyze" type="submit">
                Analyze <ArrowRight size={17} />
              </button>
              {error && <p className="home-error" id="home-error" role="alert">{error}</p>}
            </form>
          </div>

          <div className="landing-preview" aria-label="Wallet profile preview">
            <img src="/wallet-preview.png" alt="Preview of wallet activity, balances, and profile evidence" />
            <div className="preview-shade" />
            <div className="preview-copy">
              <h2>Every Wallet Tells a Story.</h2>
              <p>
                We read the transactions, examine every detail, and show<br className="desktop-break" />
                you exactly why a wallet behaves the way it does.<br />
                No black boxes. No guesswork. Just evidence.
              </p>
            </div>
          </div>
        </section>

        <section className="landing-wrap landing-facts" aria-label="Profiler overview">
          <div><strong>8</strong><span>Analysis views</span></div>
          <div><strong>5</strong><span>Behavioral profiles</span></div>
          <div><strong>6</strong><span>Risk signals</span></div>
          <div><strong>5,000</strong><span>Transactions per scan</span></div>
        </section>

        <section className="landing-wrap landing-section views-section" id="views">
          <div className="landing-heading">
            <span className="section-kicker">8 VIEWS. ONE WALLET.</span>
            <h2>Everything a wallet<br />did, in one place.</h2>
            <p>No manual block explorer digging. Open any view and the evidence is already there.</p>
          </div>
          <div className="view-grid">
            {views.map(({ route, path, title, detail, icon: Icon }) => (
              <a className="view-card" href={`/profiler${path}`} key={path}>
                <span className="view-icon"><Icon size={21} aria-hidden="true" /></span>
                <ArrowUpRight className="view-open" size={16} aria-hidden="true" />
                <code>{path}</code>
                <strong>{title}</strong>
                <span>{detail}</span>
                <span className="sr-only">Open {route}</span>
              </a>
            ))}
          </div>
        </section>

        <section className="landing-wrap landing-section signals-section">
          <div className="landing-heading">
            <span className="section-kicker">... AND MUCH MORE</span>
            <h2>Every signal, measured.</h2>
            <p>Checks, scores and data points that run on every analysis.</p>
          </div>
          <div className="signal-grid">
            {signals.map(([title, detail, Icon]) => (
              <div className="signal-card" key={title}>
                <span className="signal-icon"><Icon size={20} aria-hidden="true" /></span>
                <span><strong>{title}</strong><small>{detail}</small></span>
              </div>
            ))}
          </div>
        </section>

        <section className="landing-wrap landing-section workflow-section" id="how-it-works">
          <div className="workflow-intro">
            <span className="section-kicker">HOW IT WORKS</span>
            <h2>From address to<br />evidence in seconds.</h2>
            <p>Only verified, successful, wallet-initiated transactions count toward a profile.</p>
            <div className="workflow-cube" aria-hidden="true"><Layers size={126} strokeWidth={0.7} /></div>
          </div>
          <ol className="workflow-steps">
            {[
              ['Paste an address', 'Any Ethereum wallet. Pick a 30, 90 or 180 day window.', Search],
              ['We gather and verify', 'Balances, transactions and counterparties are pulled and each receipt is confirmed.', Clock3],
              ['Get a behavioural profile', 'Each profile is scored against published rules, never guessed.', IdCard],
              ['Read the evidence', 'Every result comes with the values and rules that produced it.', ShieldCheck],
            ].map(([title, detail, Icon], index) => {
              const StepIcon = Icon as typeof Search;
              return (
                <li className={index === 0 ? 'active' : ''} key={title as string}>
                  <span className="workflow-icon"><StepIcon size={20} aria-hidden="true" /></span>
                  <span className="workflow-step-copy">
                    <small>Step 0{index + 1}</small>
                    <strong>{title as string}</strong>
                    <span>{detail as string}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="landing-wrap landing-section profiles-section" id="profiles">
          <div className="landing-heading">
            <span className="section-kicker">BEHAVIOURAL PROFILES</span>
            <h2>Five profiles. Published rules.</h2>
            <p>A profile is only assessed when its inputs can be verified. If data is missing, we say what is missing.</p>
          </div>
          <div className="profile-types">
            {profiles.map(({ icon: Icon, title, detail }) => (
              <article key={title}>
                <span className="profile-type-icon"><Icon size={25} aria-hidden="true" /></span>
                <span><strong>{title}</strong><small>{detail}</small></span>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-wrap landing-section risk-section" id="risk">
          <div className="landing-heading">
            <span className="section-kicker">RISK INDICATORS</span>
            <h2>A risk band, not a verdict.</h2>
            <p>The score is the share of six behavioural signals detected. It is not a fraud, sanction, credit or investment-risk rating.</p>
          </div>
          <div className="risk-cards">
            <article className="risk-card risk-low"><div><i /><span>Score under 30</span></div><strong>Low</strong><p>Few or no unusual patterns were detected.</p></article>
            <article className="risk-card risk-moderate"><div><i /><span>Score 30 to 59</span></div><strong>Moderate</strong><p>Some behaviour may warrant a closer look.</p></article>
            <article className="risk-card risk-high"><div><i /><span>Score 60 and above</span></div><strong>High</strong><p>Several unusual patterns were detected at once.</p></article>
          </div>
        </section>
      </main>

      <footer className="landing-wrap landing-footer">
        <a href="/" className="brand">
          <img className="brand-logo" src="/brand-logo.png" alt="" />
          <span>OnChain Wallet Profiler</span>
        </a>
        <p>Powered by Nansen AI</p>
        <small className="footer-copyright">© {new Date().getFullYear()}</small>
      </footer>
    </div>
  );
}
