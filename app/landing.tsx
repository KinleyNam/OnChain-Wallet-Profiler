import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity, ArrowDownUp, ArrowRight, ArrowUpRight, BarChart3, BookOpen,
  Clock3, FileJson, Layers3, MoonStar, Repeat2,
  ScanSearch, Search, ShieldCheck, Timer, TrendingUp, UserRoundSearch, Wallet, Waves,
} from 'lucide-react';

const views = [
  { label: 'Overview', route: 'Overview', icon: BarChart3, title: 'See the whole wallet', text: 'Balances, profile decisions, activity, and the records behind them.' },
  { label: 'Balances', route: 'Balances', icon: Wallet, title: 'Read every holding', text: 'Current Ethereum assets with USD values and allocation.' },
  { label: 'Activity', route: 'Activity', icon: Activity, title: 'Map daily activity', text: 'Explore transactions, timing, and the activity heatmap.' },
  { label: 'Token movements', route: 'Token-movements', icon: ArrowDownUp, title: 'Follow token movements', text: 'Filter incoming and outgoing ETH and token transfers.' },
  { label: 'Fund flows', route: 'Fund-flows', icon: Waves, title: 'Trace fund flows', text: 'See incoming and outgoing value by counterparty.' },
  { label: 'Protocols used', route: 'Protocols-used', icon: Layers3, title: 'Spot protocol usage', text: 'Inspect attributed interactions and their transactions.' },
  { label: 'Risk indicators', route: 'Risk-indicators', icon: ShieldCheck, title: 'Check activity signals', text: 'Review six behavioral indicators with their measured values.' },
  { label: 'Profile evidence', route: 'Profile-evidence', icon: BookOpen, title: 'Inspect the evidence', text: 'Read each rule result and its related transactions.' },
];

const profiles = [
  { icon: Activity, title: 'Active trader', detail: '10+ verified DEX trades on 3+ days' },
  { icon: Clock3, title: 'Long-term holder', detail: '80%+ of starting value retained' },
  { icon: Layers3, title: 'DeFi participant', detail: '5+ verified DeFi actions' },
  { icon: Wallet, title: 'Staking participant', detail: 'Verified position, deposit and 14+ days' },
  { icon: MoonStar, title: 'Dormant or new wallet', detail: 'New with little activity, or 90 days inactive' },
];

const riskBands = [
  { name: 'Low', range: 'Score under 30', detail: 'Few or no unusual patterns were detected.', tone: 'low' },
  { name: 'Moderate', range: 'Score 30–59', detail: 'Some behaviour is worth a closer look.', tone: 'moderate' },
  { name: 'High', range: 'Score 60 and above', detail: 'Several unusual patterns were detected at once.', tone: 'high' },
];

const signalCards = [
  { icon: Activity, title: 'Transaction bursts', detail: 'Busiest 10-minute window' },
  { icon: Repeat2, title: 'Repeated patterns', detail: 'One transaction type dominating activity' },
  { icon: Timer, title: 'Timing checks', detail: 'Repeated minute of activity' },
  { icon: Layers3, title: 'DeFi evidence', detail: 'Verified actions in the profile rules' },
  { icon: ShieldCheck, title: 'Verified receipts', detail: 'On-chain transaction status when available' },
  { icon: BarChart3, title: 'Activity score', detail: 'Share of six signals detected' },
  { icon: TrendingUp, title: 'Trade P&L', detail: 'Realized results when reported' },
  { icon: FileJson, title: 'JSON export', detail: 'Download the analysis result' },
  { icon: Clock3, title: 'Balance snapshots', detail: 'Historical records when available' },
  { icon: Layers3, title: 'Protocol interactions', detail: 'Named transactions and their evidence' },
  { icon: Waves, title: 'Counterparty flows', detail: 'Priced incoming and outgoing transfers' },
].map((card, index) => ({ ...card, delay: index * 110 }));

const processSteps = [
  { icon: ScanSearch, title: 'Paste an address', detail: 'Enter any Ethereum wallet address to begin.' },
  { icon: Clock3, title: 'We gather and verify', detail: 'Retrieve balances, transactions, counterparties and available receipt status.' },
  { icon: UserRoundSearch, title: 'Build the behavioral profile', detail: 'Score each assessable profile against the defined rules.' },
  { icon: ShieldCheck, title: 'Read the evidence', detail: 'Inspect matched rules, related transactions and missing inputs.' },
];

const capabilityCounts = [
  { total: views.length, label: 'Analysis views' },
  { total: profiles.length, label: 'Behavioral profiles' },
  { total: 6, label: 'Activity signals' },
];

function CapabilityCounts() {
  const section = useRef<HTMLElement>(null);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    const element = section.current;
    if (!element || !('IntersectionObserver' in window)) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const lastCount = Math.max(...capabilityCounts.map(({ total }) => total));
    let timer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      if (motion.matches) return;

      let current = 1;
      setCount(current);
      timer = window.setInterval(() => {
        current = motion.matches ? lastCount : current + 1;
        setCount(current);
        if (current === lastCount) window.clearInterval(timer);
      }, 150);
    }, { threshold: 0.25 });
    observer.observe(element);

    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section className="landing-wrap landing-counts" aria-label="Profiler capabilities" ref={section}>
      {capabilityCounts.map(({ total, label }) => (
        <div key={label}>
          <strong>
            <span className="sr-only">{total}</span>
            <span aria-hidden="true">{Math.min(count ?? total, total)}</span>
          </strong>
          <span>{label}</span>
        </div>
      ))}
      <div><strong>Live</strong><span>Ethereum data</span></div>
    </section>
  );
}

function TypedText({ text, letterDelay, startDelay }: {
  text: string;
  letterDelay: number;
  startDelay: number;
}) {
  const [visibleLength, setVisibleLength] = useState(0);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const startedAt = performance.now() + startDelay;
    let frame: number;
    const typeNext = (now: number) => {
      const elapsed = Math.max(0, now - startedAt);
      const length = motion.matches ? text.length : Math.min(text.length, Math.floor(elapsed / letterDelay));
      setVisibleLength(length);
      if (length < text.length) frame = window.requestAnimationFrame(typeNext);
    };
    const finishForReducedMotion = () => {
      if (!motion.matches) return;
      window.cancelAnimationFrame(frame);
      setVisibleLength(text.length);
    };

    frame = window.requestAnimationFrame(typeNext);
    motion.addEventListener('change', finishForReducedMotion);
    return () => {
      window.cancelAnimationFrame(frame);
      motion.removeEventListener('change', finishForReducedMotion);
    };
  }, [text, letterDelay, startDelay]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {Array.from(text.matchAll(/\S+/g), (match) => {
          const [word] = match;
          const start = match.index;
          return (
            <span key={start}>
              {start > 0 && ' '}
              <span className="typing-word">
                {Array.from(word, (letter, position) => (
                  <span className={start + position >= visibleLength ? 'typing-letter typing-letter-pending' : 'typing-letter'} key={position}>
                    {letter}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </>
  );
}

function RisingHeadline({ text, emphasis }: { text: string; emphasis?: string }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.split(' ').map((word, index) => (
          <span key={index}>
            {index > 0 && ' '}
            <span className="headline-word" style={{ animationDelay: `${120 + index * 95}ms` }}>
              {word === emphasis ? <em>{word}</em> : word}
            </span>
          </span>
        ))}
      </span>
    </>
  );
}

function WalletPreview() {
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = preview.current;
    if (!video) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let inView = !('IntersectionObserver' in window);
    const syncPlayback = () => {
      if (inView && !motion.matches) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    };
    const observer = 'IntersectionObserver' in window
      ? new IntersectionObserver(([entry]) => {
          inView = entry.intersectionRatio >= 0.2;
          syncPlayback();
        }, { threshold: 0.2 })
      : undefined;

    observer?.observe(video);
    motion.addEventListener('change', syncPlayback);
    syncPlayback();
    return () => {
      observer?.disconnect();
      motion.removeEventListener('change', syncPlayback);
      video.pause();
    };
  }, []);

  return (
    <section className="hero-showcase" aria-label="Wallet profiler video preview" data-reveal="up">
      <video
        className="hero-preview"
        ref={preview}
        src="/wallet-profiler-preview.mp4"
        poster="/wallet-profiler-preview.webp"
        preload="none"
        muted
        loop
        playsInline
        aria-hidden="true"
      />
      <div className="showcase-message">
        <h2><RisingHeadline text="Every Wallet Tells a Story." /></h2>
      </div>
    </section>
  );
}

function ProcessCube({ phase }: { phase: number }) {
  const cube = (x: number, y: number, z: number, className = '') => {
    const centerX = 180 + (x - y) * 58;
    const centerY = 126 + (x + y) * 30 - z * 66;
    const top = `${centerX},${centerY} ${centerX + 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX - 58},${centerY + 30}`;
    const left = `${centerX - 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX},${centerY + 126} ${centerX - 58},${centerY + 96}`;
    const right = `${centerX + 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX},${centerY + 126} ${centerX + 58},${centerY + 96}`;
    return (
      <g className={`cube-cell ${className}`} key={`${x}-${y}-${z}-${className}`}>
        <polygon className="cube-face cube-face-top" points={top} />
        <polygon className="cube-face cube-face-left" points={left} />
        <polygon className="cube-face cube-face-right" points={right} />
      </g>
    );
  };

  const fixedCubes = [
    [0, 0, 0], [0, 1, 0], [1, 0, 0],
    [0, 0, 1], [0, 1, 1], [1, 0, 1],
  ] as const;

  return (
    <svg className={`process-cube cube-phase-${phase}`} viewBox="0 0 360 390" aria-labelledby="process-cube-title">
      <title id="process-cube-title">Analysis process animation, step {phase + 1} of 4</title>
      <g className="cube-stack">
        {fixedCubes.map(([x, y, z]) => cube(x, y, z))}
        {cube(1, 1, 0, 'cube-cell-bottom-moving')}
        {cube(1, 1, 1, 'cube-cell-top-moving')}
      </g>
    </svg>
  );
}

function ProcessStepList({ activeStep, onSelect }: { activeStep: number; onSelect: (step: number) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const previousStep = useRef(activeStep);
  const animation = useRef<Animation | undefined>(undefined);

  useLayoutEffect(() => {
    const rows = list.current;
    const bar = indicator.current;
    const row = rows?.children[activeStep];
    if (!rows || !bar || !(row instanceof HTMLElement)) return;

    const priorStep = previousStep.current;
    previousStep.current = activeStep;
    const position = () => ({ top: `${row.offsetTop}px`, height: `${row.offsetHeight}px` });
    const move = () => {
      const target = position();
      if (bar.style.top === target.top && bar.style.height === target.height) return;

      animation.current?.cancel();
      Object.assign(bar.style, target);
    };

    const currentStyle = getComputedStyle(bar);
    const start = { top: currentStyle.top, height: currentStyle.height, opacity: currentStyle.opacity };
    move();

    if (priorStep !== activeStep && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const end = { ...position(), opacity: 1 };
      const wrapsToFirst = priorStep === processSteps.length - 1 && activeStep === 0;
      animation.current = wrapsToFirst
        ? bar.animate([start, { ...start, opacity: 0 }, { ...end, opacity: 0 }, end], { duration: 450, easing: 'ease-in-out' })
        : bar.animate([start, end], { duration: 400, easing: 'ease-in-out' });
    }

    const resizeObserver = new ResizeObserver(move);
    for (const step of rows.children) resizeObserver.observe(step);
    return () => resizeObserver.disconnect();
  }, [activeStep]);

  return (
    <div className="process-step-list" data-reveal="right">
      <span className="process-step-indicator" ref={indicator} aria-hidden="true" />
      <ol aria-label="Wallet analysis process" ref={list}>
        {processSteps.map(({ icon: Icon, title, detail }, index) => (
          <li className={activeStep === index ? 'is-active' : ''} key={title}>
            <button type="button" aria-pressed={activeStep === index} onClick={() => onSelect(index)}>
              <span className="step-icon"><Icon size={24} strokeWidth={1.8} aria-hidden="true" /></span>
              <span><span className="step-title">{title}</span><span className="step-detail">{detail}</span></span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function LandingGlow() {
  const glow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = glow.current;
    if (!element) return;

    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
    const followPointer = (event: PointerEvent) => {
      if (!motion.matches || event.pointerType !== 'mouse') return;
      element.style.setProperty('--glow-x', `${event.clientX}px`);
      element.style.setProperty('--glow-y', `${event.clientY}px`);
    };

    window.addEventListener('pointermove', followPointer, { passive: true });
    return () => window.removeEventListener('pointermove', followPointer);
  }, []);

  return <div className="landing-glow" ref={glow} aria-hidden="true" />;
}

export default function Landing() {
  const landingMain = useRef<HTMLElement>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [activeStep, setActiveStep] = useState(0);
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    const scheduleNextStep = () => {
      window.clearTimeout(timer);
      if (!motion.matches) {
        timer = window.setTimeout(() => setActiveStep((activeStep + 1) % processSteps.length), 5000);
      }
    };
    scheduleNextStep();
    motion.addEventListener('change', scheduleNextStep);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener('change', scheduleNextStep);
    };
  }, [activeStep]);
  useEffect(() => {
    const page = landingMain.current;
    if (!page) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const backdrop = page.querySelector<HTMLElement>('.hero-motion');
    const revealSequences = page.querySelectorAll('[data-reveal="sequence"]');
    if (!backdrop) return;
    let observer: IntersectionObserver | undefined;
    let sequenceObserver: IntersectionObserver | undefined;
    let frame: number | undefined;
    let previousOffset: number | undefined;

    function syncParallax() {
      frame = undefined;
      const offset = Math.min(720, Math.max(0, window.scrollY));
      if (offset === previousOffset) return;
      previousOffset = offset;
      backdrop?.style.setProperty('--hero-scroll', `${offset}px`);
    }

    function scheduleParallax() {
      if (frame === undefined) frame = window.requestAnimationFrame(syncParallax);
    }

    function configureMotion() {
      observer?.disconnect();
      sequenceObserver?.disconnect();
      window.removeEventListener('scroll', scheduleParallax);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
      previousOffset = undefined;
      if (motion.matches) {
        backdrop?.style.removeProperty('--hero-scroll');
        page?.querySelectorAll('[data-reveal-pending]').forEach((element) => element.removeAttribute('data-reveal-pending'));
        return;
      }
      syncParallax();
      window.addEventListener('scroll', scheduleParallax, { passive: true });
      if (!('IntersectionObserver' in window)) return;
      observer = new IntersectionObserver((entries, instance) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.removeAttribute('data-reveal-pending');
          entry.target.setAttribute('data-revealed', '');
          instance.unobserve(entry.target);
        }
      }, { rootMargin: '0px 0px -28px 0px', threshold: 0.08 });
      page?.querySelectorAll('[data-reveal]:not([data-reveal="sequence"]):not([data-revealed])').forEach((element) => {
        const bounds = element.getBoundingClientRect();
        if (bounds.bottom > 0 && bounds.top < window.innerHeight) return;
        element.setAttribute('data-reveal-pending', '');
        observer?.observe(element);
      });

      sequenceObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          entry.target.toggleAttribute('data-reveal-pending', !entry.isIntersecting);
          entry.target.toggleAttribute('data-revealed', entry.isIntersecting);
        }
      });
      revealSequences.forEach((sequence) => {
        sequence.removeAttribute('data-revealed');
        sequence.setAttribute('data-reveal-pending', '');
        sequenceObserver?.observe(sequence);
      });
    }

    configureMotion();
    motion.addEventListener('change', configureMotion);
    return () => {
      motion.removeEventListener('change', configureMotion);
      observer?.disconnect();
      sequenceObserver?.disconnect();
      window.removeEventListener('scroll', scheduleParallax);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      backdrop.style.removeProperty('--hero-scroll');
    };
  }, []);
  function openProfile(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = address.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(value)) {
      setError('Enter an Ethereum address: 0x followed by 40 hexadecimal characters.');
      return;
    }
    window.location.assign('/profiler/Overview?address=' + encodeURIComponent(value));
  }
  return (
    <div className="landing refreshed-landing">
      <LandingGlow />
      <header className="landing-header">
        <div className="landing-wrap landing-nav">
          <a href="/" className="brand" aria-label="OnChain home">
            <img className="brand-logo" src="/brand-logo.png" alt="" />
            <span>OnChain Wallet Profiler</span>
          </a>
          <nav aria-label="Main navigation">
            <a href="#views">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#risk">Risk</a>
            <a href="#profiles">Profiles</a>
            <a className="nav-cta" href="/profiler/Overview">Open profiler <ArrowRight size={15} /></a>
          </nav>
        </div>
      </header>
      <main ref={landingMain} className="landing-motion">
        <section className="landing-wrap landing-hero refreshed-hero">
          <div className="hero-motion" aria-hidden="true" />
          <div className="hero-copy">
            <h1><RisingHeadline text="Analyze. Understand. TRUST" emphasis="TRUST" /></h1>
            <p><TypedText
              text="Explore available Ethereum wallet records with behavioral profiles, activity signals, and supporting evidence."
              letterDelay={12}
              startDelay={1180}
            /></p>
            <form className="home-search" onSubmit={openProfile}>
              <div className="home-search-field">
                <Search size={17} aria-hidden="true" />
                <input
                  aria-label="Ethereum wallet address"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x... paste any Ethereum wallet address"
                  value={address}
                  onChange={(event) => { setAddress(event.target.value); setError(''); }}
                  aria-invalid={!!error}
                />
                <button type="submit">Analyze <ArrowRight size={15} /></button>
              </div>
              {error && <p className="home-error" role="alert">{error}</p>}
            </form>
          </div>
          <WalletPreview />
        </section>
        <CapabilityCounts />
        <section className="landing-wrap landing-views" id="views">
          <div className="section-intro"><span>8 views. One wallet.</span><h2>Everything a wallet<br />did, in one place.</h2><p>Open any view and follow the records behind the result.</p></div>
          <div className="view-grid" data-reveal="sequence">
            {views.map(({ label, route, icon: Icon, title, text }, index) => (
              <a className="view-card" key={route} href={`/profiler/${route}`} style={{ animationDelay: `${(index % 4) * 110}ms` }}>
                <div className="view-card-top"><Icon size={21} /><ArrowUpRight size={15} /></div>
                <small>/{label.toLowerCase().replaceAll(' ', '-')}</small>
                <h3>{title}</h3><p>{text}</p>
              </a>
            ))}
          </div>
        </section>
        <section className="landing-wrap landing-signals" id="signals">
          <div className="section-intro"><span>And much more</span><h2>Every signal, measured.</h2><p>Checks, scores and data points are shown when the supporting records are available.</p></div>
          <div className="landing-signal-rows" data-reveal="sequence">
            {[signalCards.slice(0, 4), signalCards.slice(4, 7), signalCards.slice(7)].map((row, index) => (
              <div className={`landing-signal-row landing-signal-row-${index + 1}`} key={index}>
                {row.map(({ icon: Icon, title, detail, delay }) => (
                  <article className="landing-signal-card" key={title} style={{ animationDelay: `${delay}ms` }}>
                    <span className="landing-signal-icon"><Icon size={25} strokeWidth={1.8} aria-hidden="true" /></span>
                    <div><h3>{title}</h3><p>{detail}</p></div>
                  </article>
                ))}
              </div>
            ))}
          </div>
        </section>
        <section className="landing-wrap landing-steps" id="how-it-works">
          <div className="steps-copy" data-reveal="left">
            <div><span className="eyebrow">How it works</span><h2>From address to<br />evidence.</h2><p>Available records are gathered, checked and scored before the result is shown.</p></div>
            <ProcessCube phase={activeStep} />
          </div>
          <ProcessStepList activeStep={activeStep} onSelect={setActiveStep} />
        </section>
        <section className="landing-wrap landing-profiles" id="profiles">
          <div className="section-intro"><span>Behavioral profiles</span><h2>Five profiles. Defined rules.</h2><p>A profile is assigned only when its inputs can be verified. Missing inputs stay visible.</p></div>
          <div className="profile-card-grid">
            {profiles.map(({ icon: Icon, title, detail }) => <article key={title} data-reveal="left"><span className="profile-card-icon"><Icon size={28} strokeWidth={1.7} /></span><div><h3>{title}</h3><p>{detail}</p></div></article>)}
          </div>
        </section>
        <section className="landing-wrap landing-risk" id="risk">
          <div className="section-intro"><span>Activity indicators</span><h2>An activity band, not a verdict.</h2><p>The score is the share of six behavioral signals detected. It is not a fraud, sanction, credit, or investment-risk rating.</p></div>
          <div className="risk-band-grid">
            {riskBands.map((band) => <article className={`risk-band-card risk-band-card-${band.tone}`} key={band.name} data-reveal="up"><div className="risk-band-head"><i /><span>{band.range}</span></div><h3>{band.name}</h3><p>{band.detail}</p></article>)}
          </div>
        </section>
      </main>
      <footer className="landing-wrap landing-footer"><span>OnChain Wallet Profiler</span><span>Ethereum wallet analytics</span><span>© {new Date().getFullYear()}</span></footer>
    </div>
  );
}
