import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity, ArrowDownUp, ArrowRight, ArrowUpRight, BarChart3, BookOpen,
  Clock3, Layers3, ScanSearch, Search, ShieldCheck, TrendingUp, UserRoundSearch, Wallet, Waves,
} from 'lucide-react';

const views = [
  { label: 'Overview', route: 'Overview', icon: BarChart3, title: 'See the whole wallet', text: 'Balances, profile decisions, activity, and the records behind them.' },
  { label: 'Balances', route: 'Balances', icon: Wallet, title: 'Read every holding', text: 'Current Ethereum assets with USD values and allocation.' },
  { label: 'Activity', route: 'Activity', icon: Activity, title: 'Map daily activity', text: 'Explore transactions, timing, and the activity heatmap.' },
  { label: 'Token movements', route: 'Token-movements', icon: ArrowDownUp, title: 'Follow token movements', text: 'Filter incoming and outgoing ETH and token transfers.' },
  { label: 'Fund flows', route: 'Fund-flows', icon: Waves, title: 'Trace fund flows', text: 'See incoming and outgoing value by counterparty.' },
  { label: 'Counterparties', route: 'Counterparties', icon: Layers3, title: 'See who the wallet interacted with', text: 'Inspect wallet and contract addresses and their linked transactions.' },
  { label: 'Risk indicators', route: 'Risk-indicators', icon: ShieldCheck, title: 'Check activity signals', text: 'Review activity checks and public reports for the entered address.' },
  { label: 'Profile evidence', route: 'Profile-evidence', icon: BookOpen, title: 'Inspect the evidence', text: 'Read each rule result and its related transactions.' },
];

const whyUsFeatures = [
  {
    title: 'Wallet behavior analysis',
    detail: 'See when a wallet was active, what it traded or transferred, and which addresses it interacted with.',
    preview: <LoopingPreview name="weekly-transactions" className="why-us-video why-us-video-rotate" />,
  },
  {
    title: 'Automatic wallet classification',
    detail: 'See which of five behavioral profiles fit the available evidence, from active trading to long-term holding.',
    preview: <div className="why-us-classification">
      {[TrendingUp, Layers3, Wallet].map((Icon, index) => (
        <div key={index} style={{ animationDelay: '-' + index * 2 + 's' }}><Icon size={17} /><i /><i /></div>
      ))}
    </div>,
  },
  {
    title: 'Risk assessment',
    detail: 'See which behavioral checks triggered and whether Chainabuse returned public reports for the entered address.',
    preview: <LoopingPreview name="risk-assessment" className="why-us-video why-us-video-rotate" />,
  },
  {
    title: 'Easy-to-read visualizations',
    detail: 'Use weekly charts, activity heatmaps, and balance breakdowns to spot patterns in seconds.',
    preview: <LoopingPreview name="activity-heatmap" className="why-us-video" />,
  },
];

const profiles = [
  { title: 'Active trader', detail: '10+ verified DEX trades on 3+ days' },
  { title: 'Long-term holder', detail: '80%+ of starting value retained' },
  { title: 'DeFi participant', detail: '5+ verified DeFi actions' },
  { title: 'Staking participant', detail: 'Verified position, deposit and 14+ days' },
  { title: 'Dormant or new wallet', detail: 'New with little activity, or 90 days inactive' },
];

const riskBands = [
  { name: 'Low', range: 'Score under 30', detail: 'Few or no unusual patterns were detected.', tone: 'low' },
  { name: 'Moderate', range: 'Score 30–59', detail: 'Some behaviour is worth a closer look.', tone: 'moderate' },
  { name: 'High', range: 'Score 60 and above', detail: 'Several unusual patterns were detected at once.', tone: 'high' },
];

const signalCards = [
  { title: 'Transaction bursts', detail: 'Busiest 10-minute window' },
  { title: 'Repeated patterns', detail: 'One transaction type dominating activity' },
  { title: 'Timing checks', detail: 'Repeated minute of activity' },
  { title: 'DeFi evidence', detail: 'Verified actions in the profile rules' },
  { title: 'Verified receipts', detail: 'On-chain transaction status when available' },
  { title: 'Activity score', detail: 'Share of seven checks triggered' },
  { title: 'Trade P&L', detail: 'Realized results when reported' },
  { title: 'JSON export', detail: 'Download the analysis result' },
  { title: 'Balance snapshots', detail: 'Historical records when available' },
  { title: 'Protocol interactions', detail: 'Named transactions and their evidence' },
  { title: 'Counterparty flows', detail: 'Priced incoming and outgoing transfers' },
].map((card, index) => ({ ...card, delay: index * 110 }));

function tiltSignalCard(event: ReactPointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
  const card = event.currentTarget;
  const bounds = card.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
  const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
  card.style.setProperty('--signal-tilt-x', `${(0.5 - y) * 16}deg`);
  card.style.setProperty('--signal-tilt-y', `${(x - 0.5) * 18}deg`);
  card.style.setProperty('--signal-light-x', `${x * 100}%`);
  card.style.setProperty('--signal-light-y', `${y * 100}%`);
  card.dataset.tilting = '';
}

function resetSignalCard(event: ReactPointerEvent<HTMLDivElement>) {
  delete event.currentTarget.dataset.tilting;
}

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

function LoopingPreview({ name, className }: { name: string; className: string }) {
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
    <video
      className={className}
      ref={preview}
      src={`/${name}-preview.mp4`}
      poster={`/${name}-preview.webp`}
      preload="none"
      muted
      loop
      playsInline
      aria-hidden="true"
    />
  );
}

function WalletPreview() {
  return (
    <section className="hero-showcase" aria-label="Wallet profiler video preview" data-reveal="up">
      <LoopingPreview name="wallet-profiler" className="hero-preview" />
      <div className="showcase-message">
        <h2><RisingHeadline text="Every Wallet Tells a Story." /></h2>
      </div>
    </section>
  );
}

function ProcessCube({ progress, activeStep }: { progress: number; activeStep: number }) {
  const arrive = Math.min(1, progress);
  const drop = Math.max(0, Math.min(1, progress - 1));
  const settle = Math.max(0, progress - 2);

  const cube = (x: number, y: number, z: number, offset = 0, opacity = 1) => {
    const centerX = 180 + (x - y) * 58;
    const centerY = 126 + (x + y) * 30 - z * 66;
    const top = `${centerX},${centerY} ${centerX + 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX - 58},${centerY + 30}`;
    const left = `${centerX - 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX},${centerY + 126} ${centerX - 58},${centerY + 96}`;
    const right = `${centerX + 58},${centerY + 30} ${centerX},${centerY + 60} ${centerX},${centerY + 126} ${centerX + 58},${centerY + 96}`;
    return (
      <g key={`${x}-${y}-${z}`} transform={`translate(0 ${offset})`} opacity={opacity}>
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
    <svg className="process-cube" viewBox="0 0 360 360" aria-labelledby="process-cube-title">
      <title id="process-cube-title">Analysis process animation, step {activeStep + 1} of {processSteps.length}</title>
      <g>
        {fixedCubes.map(([x, y, z]) => cube(x, y, z))}
        {cube(1, 1, 0, drop * 92, 1 - drop ** 2)}
        {cube(1, 1, 1, (arrive - 1) * 58 + settle * 66, arrive)}
      </g>
    </svg>
  );
}

function ProcessWalkthrough() {
  const stage = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const steps = useRef<(HTMLLIElement | null)[]>([]);
  const [progress, setProgress] = useState(0);
  const activeStep = Math.round(progress);

  function readingLine() {
    const height = window.innerHeight;
    if (!window.matchMedia('(max-width: 760px)').matches) return height / 2;
    const stageHeight = stage.current?.offsetHeight ?? 0;
    return Math.min(height * .85, stageHeight + (height - stageHeight) * .3);
  }

  useLayoutEffect(() => {
    const stepList = list.current;
    const rows = steps.current.filter((row) => row !== null);
    if (!stepList || rows.length !== processSteps.length) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const position = readingLine() - stepList.getBoundingClientRect().top;
      const centers = rows.map((row) => row.offsetTop + row.offsetHeight / 2);
      const next = centers.findIndex((center) => center >= position);
      let progress = rows.length - 1;
      if (next === 0) progress = 0;
      if (next > 0) {
        const previous = next - 1;
        progress = previous + (position - centers[previous]) / (centers[next] - centers[previous]);
      }
      if (motion.matches) progress = Math.round(progress);

      setProgress(progress);
    };
    const schedule = () => { frame ??= window.requestAnimationFrame(update); };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(stepList);
    if (stage.current) resizeObserver.observe(stage.current);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    motion.addEventListener('change', schedule);
    update();
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      motion.removeEventListener('change', schedule);
    };
  }, []);

  function goToStep(index: number) {
    const row = steps.current[index]?.getBoundingClientRect();
    if (!row) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollBy({ top: row.top + row.height / 2 - readingLine(), behavior: reduceMotion ? 'instant' : 'smooth' });
  }

  return (
    <section className="landing-wrap landing-steps" id="how-it-works">
      <div className="steps-copy" ref={stage}>
        <div><span className="eyebrow">How it works</span><h2>From address to<br />evidence.</h2><p>Available records are gathered, checked and scored before the result is shown.</p></div>
        <ProcessCube progress={progress} activeStep={activeStep} />
      </div>
      <div className="process-step-list" ref={list}>
        <ol aria-label="Wallet analysis process">
          {processSteps.map(({ icon: Icon, title, detail }, index) => {
            const distance = Math.min(1, Math.abs(index - progress));
            const blur = (3 * distance ** 1.5).toFixed(2);
            return (
              <li className={activeStep === index ? 'is-active' : ''} key={title} ref={(row) => { steps.current[index] = row; }}>
                <button type="button" aria-current={activeStep === index ? 'step' : undefined} onClick={() => goToStep(index)} style={{ '--step-blur': `${blur}px` } as CSSProperties}>
                  <span className="step-icon" aria-hidden="true"><Icon size={24} strokeWidth={1.8} /></span>
                  <span><span className="step-title">{title}</span><span className="step-detail">{detail}</span></span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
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

function ProfileMarquee() {
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = viewport.current;
    const belt = track.current;
    if (!container || !belt) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let hovered = window.matchMedia('(any-hover: hover)').matches && container.matches(':hover');
    let rate = 1;

    function easeSpeed(target: number) {
      window.cancelAnimationFrame(frame);
      const [animation] = belt?.getAnimations() ?? [];
      if (!animation || rate === target) return;

      const start = rate;
      const startedAt = performance.now();
      function update(now: number) {
        const elapsed = Math.max(0, Math.min(1, (now - startedAt) / 650));
        const eased = elapsed * elapsed * (3 - 2 * elapsed);
        rate = start + (target - start) * eased;
        animation.updatePlaybackRate(rate);
        if (elapsed < 1) frame = window.requestAnimationFrame(update);
      }
      frame = window.requestAnimationFrame(update);
    }

    const enter = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      hovered = true;
      if (!motion.matches) easeSpeed(0);
    };
    const leave = () => {
      hovered = false;
      if (!motion.matches) easeSpeed(1);
    };
    const syncMotion = () => {
      window.cancelAnimationFrame(frame);
      rate = 1;
      if (!motion.matches && hovered) easeSpeed(0);
    };

    container.addEventListener('pointerenter', enter);
    container.addEventListener('pointerleave', leave);
    motion.addEventListener('change', syncMotion);
    syncMotion();
    return () => {
      window.cancelAnimationFrame(frame);
      container.removeEventListener('pointerenter', enter);
      container.removeEventListener('pointerleave', leave);
      motion.removeEventListener('change', syncMotion);
    };
  }, []);

  const cards = profiles.map(({ title, detail }) => (
    <article key={title}>
      <div><h3>{title}</h3><p>{detail}</p></div>
    </article>
  ));

  return (
    <div className="profile-marquee">
      <div className="profile-marquee-window" ref={viewport}>
        <div className="profile-marquee-track" ref={track}>
          <div className="profile-card-grid">{cards}</div>
          <div className="profile-card-grid profile-marquee-copy" aria-hidden="true">{cards}</div>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  const landingMain = useRef<HTMLElement>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const page = landingMain.current;
    if (!page) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const backdrop = page.querySelector<HTMLElement>('.hero-motion');
    const revealSequences = page.querySelectorAll('[data-reveal="sequence"]');
    const whyUsCards = page.querySelectorAll('.why-us-card');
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
          if (entry.target.matches('.why-us-card')) {
            entry.target.toggleAttribute('data-motion-visible', entry.isIntersecting);
            continue;
          }
          entry.target.toggleAttribute('data-reveal-pending', !entry.isIntersecting);
          entry.target.toggleAttribute('data-revealed', entry.isIntersecting);
        }
      });
      revealSequences.forEach((sequence) => {
        sequence.removeAttribute('data-revealed');
        sequence.setAttribute('data-reveal-pending', '');
        sequenceObserver?.observe(sequence);
      });
      whyUsCards.forEach((card) => sequenceObserver?.observe(card));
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
            <a className="nav-why-us" href="#why-us">Why Us?</a>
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
        <section className="landing-wrap landing-why-us" id="why-us" aria-labelledby="why-us-title">
          <div className="section-intro">
            <h2 id="why-us-title">Why Us?</h2>
            <p>Go from an Ethereum address to a wallet profile you can verify.</p>
          </div>
          <div className="why-us-grid">
            <article className="why-us-card why-us-evidence" data-reveal="up">
              <div>
                <h3>Explainable results</h3>
                <p>See the rules, measured values, and available transactions behind the result. If required evidence is missing, you can see which profile checks could not be assessed.</p>
              </div>
              <div className="why-us-preview why-us-evidence-preview" aria-hidden="true">
                <LoopingPreview name="explainable-results" className="why-us-video why-us-video-float" />
              </div>
            </article>
            {whyUsFeatures.map(({ title, detail, preview }) => (
              <article className="why-us-card" key={title} data-reveal="up">
                <h3>{title}</h3>
                <p>{detail}</p>
                <div className="why-us-preview" aria-hidden="true">{preview}</div>
              </article>
            ))}
          </div>
        </section>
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
                {row.map(({ title, detail, delay }) => (
                  <div className="landing-signal-slot" key={title} style={{ animationDelay: `${delay}ms` }} onPointerMove={tiltSignalCard} onPointerLeave={resetSignalCard} onPointerCancel={resetSignalCard}>
                    <article className="landing-signal-card">
                      <div><h3>{title}</h3><p>{detail}</p></div>
                    </article>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
        <ProcessWalkthrough />
        <section className="landing-wrap landing-profiles" id="profiles">
          <div className="section-intro"><span>Behavioral profiles</span><h2>Five profiles. Defined rules.</h2><p>A profile is assigned only when its inputs can be verified. Missing inputs stay visible.</p></div>
          <ProfileMarquee />
        </section>
        <section className="landing-wrap landing-risk" id="risk">
          <div className="section-intro"><span>Activity indicators</span><h2>An activity band, not a verdict.</h2><p>The score is the share of seven checks triggered, including direct Chainabuse reports.</p></div>
          <div className="risk-band-grid">
            {riskBands.map((band) => <article className={`risk-band-card risk-band-card-${band.tone}`} key={band.name} data-reveal="up"><div className="risk-band-head"><i /><span>{band.range}</span></div><h3>{band.name}</h3><p>{band.detail}</p></article>)}
          </div>
        </section>
      </main>
      <footer className="landing-wrap landing-footer"><span>OnChain Wallet Profiler</span><span>Ethereum wallet analytics</span><span>© {new Date().getFullYear()}</span></footer>
    </div>
  );
}
