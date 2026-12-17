/**
 * What an empty list or page shows: a little stage (two lights swinging onto an empty spot, a road case waiting in the
 * wings), what belongs here in a sentence, and one "New" button. The brand lives in moments like this one, not on working
 * surfaces. `compact` drops the drawing, for an empty tab inside a page.
 */
export function EmptyState({ title, body, action, compact, art = "stage", testid = "empty-state", children }: {
  title: string; body?: React.ReactNode; action?: React.ReactNode; compact?: boolean;
  /** The drawing: the empty stage (default), or the road into the mountains (tours). Naming one on a `compact` state shows it anyway. */
  art?: "stage" | "road"; testid?: string; children?: React.ReactNode;
}) {
  const drawn = !compact || art !== "stage";
  // The in-card style: a small stage light, one line, the action under it (the same box `.empty` draws inside a card).
  if (compact && !drawn) {
    return (
      <div className="empty" data-testid={testid}>
        <span className="font-semibold text-ink">{title}</span>
        {body && <span className="s">{body}</span>}
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
        {children}
      </div>
    );
  }
  return (
    <div className="empty-state" data-testid={testid}>
      {drawn && (art === "road" ? <RoadArt /> : <StageArt />)}
      <h2 className="empty-title">{title}</h2>
      {body && <p className="max-w-md text-muted">{body}</p>}
      {action && <div className="flex flex-wrap justify-center gap-2">{action}</div>}
      {children}
    </div>
  );
}

/**
 * The stage: a truss with two cans, their beams crossing on the empty spot, a mic stand, and a road case with gaffer
 * tape on it. Theme tokens only, so it follows light and dark; the beams sway unless reduced motion is on.
 */
export function StageArt({ size = 220 }: { size?: number }) {
  return (
    <svg viewBox="0 0 240 150" width={size} height={(size * 150) / 240} aria-hidden className="stage-art mx-auto" data-testid="stage-art">
      <defs>
        <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--stage-beam)" stopOpacity=".95" />
          <stop offset="1" stopColor="var(--stage-beam)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="spot" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="var(--stage-beam)" stopOpacity=".9" />
          <stop offset="1" stopColor="var(--stage-beam)" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* truss */}
      <rect x="18" y="10" width="204" height="8" rx="2" fill="var(--strong)" />
      {[30, 52, 74, 96, 118, 140, 162, 184, 206].map((x) => <path key={x} d={`M${x} 10l11 8M${x + 11} 10l-11 8`} stroke="var(--page)" strokeWidth="1.2" />)}
      {/* beams */}
      <g className="beam beam-l"><path d="M64 22L96 122h52z" fill="url(#beam)" /></g>
      <g className="beam beam-r"><path d="M176 22L92 122h52z" fill="url(#beam)" /></g>
      {/* cans */}
      <g fill="var(--strong)"><rect x="56" y="16" width="16" height="12" rx="3" transform="rotate(-18 64 22)" /><rect x="168" y="16" width="16" height="12" rx="3" transform="rotate(18 176 22)" /></g>
      {/* stage deck */}
      <rect x="8" y="124" width="224" height="16" rx="3" fill="var(--strong)" />
      <rect x="8" y="122" width="224" height="4" rx="2" fill="var(--accent)" />
      <ellipse cx="120" cy="123" rx="34" ry="5" fill="url(#spot)" />
      {/* mic stand */}
      <path d="M120 122V84M112 122h16M120 84l-9-7" stroke="var(--muted)" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <rect x="105" y="72" width="8" height="5" rx="2.5" transform="rotate(38 109 74.5)" fill="var(--muted)" />
      {/* road case in the wings, with tape */}
      <rect x="182" y="94" width="40" height="28" rx="3" fill="var(--surface)" stroke="var(--strong)" strokeWidth="2.5" />
      <path d="M182 104h40" stroke="var(--strong)" strokeWidth="2" />
      <rect x="190" y="108" width="24" height="7" fill="var(--tape)" transform="rotate(-4 202 111)" />
      {[186, 216].map((x) => <rect key={x} x={x} y="96" width="4" height="4" rx="1" fill="var(--strong)" />)}
    </svg>
  );
}

/**
 * The road: a highway running into two ridges of mountains at dusk, a sky glow behind the peaks and two searchlight beams
 * sweeping up from the verge, with a tape-yellow centre line. Theme tokens only, so it follows light and dark; the beams
 * sway unless reduced motion is on (the same rule as the stage's).
 */
export function RoadArt({ size = 220 }: { size?: number }) {
  return (
    <svg viewBox="0 0 240 150" width={size} height={(size * 150) / 240} aria-hidden className="stage-art road-art mx-auto" data-testid="road-art">
      <defs>
        <radialGradient id="road-glow" cx=".5" cy=".62" r=".6">
          <stop offset="0" stopColor="var(--stage-beam)" stopOpacity=".75" />
          <stop offset="1" stopColor="var(--stage-beam)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="road-beam" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="var(--stage-beam)" stopOpacity=".9" />
          <stop offset="1" stopColor="var(--stage-beam)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* sky glow behind the peaks */}
      <rect x="0" y="0" width="240" height="100" fill="url(#road-glow)" />
      {/* searchlight beams from the verge */}
      <g className="beam beam-l"><path d="M38 128L8 14h44z" fill="url(#road-beam)" /></g>
      <g className="beam beam-r"><path d="M202 128L188 14h44z" fill="url(#road-beam)" /></g>
      {/* far and near ridges */}
      <path d="M0 98l30-34 22 22 26-40 30 46 24-24 28 38 22-30 30 42v10H0z" fill="var(--muted)" opacity=".45" />
      <path d="M0 106l40-30 24 20 34-38 40 48 28-22 36 30 38-22v38H0z" fill="var(--strong)" opacity=".9" />
      {/* snow caps */}
      <path d="M98 58l-8 10 8-3 6 5zM30 64l-5 6 5-2 4 3z" fill="var(--surface)" opacity=".85" />
      {/* ground and road running to the vanishing point */}
      <path d="M0 108h240v42H0z" fill="var(--strong)" />
      <path d="M112 106h16l52 44H60z" fill="var(--surface)" stroke="var(--strong)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M120 108v4M120 116v6M120 127v9M120 141v9" stroke="var(--tape)" strokeWidth="2.4" strokeLinecap="butt" fill="none" />
      <rect x="8" y="143" width="224" height="3" rx="1.5" fill="var(--accent)" />
    </svg>
  );
}
