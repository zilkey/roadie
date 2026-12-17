"use client";
import NextLink from "next/link";
import { usePageLabel } from "@/components/ui/Breadcrumbs";
import { useArtist } from "@/lib/artist";
import { ROUTES, artistPath } from "@/lib/routes";
import { useSetupStatus } from "./useSetupStatus";

/** Where a /welcome page is, path-wise: Shell draws no app chrome (nav, tab bar, Ask) around these. */
export const isOnboardingPath = (path: string) => /^\/artists\/[^/]+\/welcome(\/|$)/.test(path);

/** The wrapper Shell uses for onboarding pages instead of the app frame. The tape-label font loads only here. */
export function OnboardingFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="onb" data-testid="onboarding">
      <link rel="stylesheet" precedence="default" href="https://fonts.googleapis.com/css2?family=Permanent+Marker&display=swap" />
      {children}
    </div>
  );
}

const STEPS = [
  { id: "people", name: "Invite" },
  { id: "links", name: "Links" },
  { id: "google", name: "Google" },
] as const;
export type OnboardingStep = (typeof STEPS)[number]["id"] | "ready";

/**
 * A stage with four coloured lights swinging over the band's name. Decorative; the swaying stops when the person asks for
 * reduced motion. The one place a saturated colour set is allowed besides celebrations and empty states.
 */
function StageLights() {
  const beams: [string, string, string][] = [["l1", "var(--onb-coral)", "M96 0L10 260h150z"], ["l2", "var(--onb-amber)", "M304 0L218 260h170z"], ["l3", "var(--onb-teal)", "M512 0L420 260h180z"], ["l4", "var(--onb-violet)", "M704 0L630 260h150z"]];
  return (
    <svg className="onb-lights" viewBox="0 0 800 260" preserveAspectRatio="xMidYMin slice" aria-hidden data-testid="onb-lights">
      <defs>
        {beams.map(([id, c]) => (
          <linearGradient key={id} id={`onb-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c} stopOpacity=".95" /><stop offset="1" stopColor={c} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>
      <rect x="0" y="0" width="800" height="7" fill="#3a3945" />
      {beams.map(([id, , d]) => <path key={id} className={`l ${id}`} d={d} fill={`url(#onb-${id})`} />)}
      {[96, 304, 512, 704].map((x) => <rect key={x} x={x - 12} y="3" width="24" height="14" rx="4" fill="#4a4955" />)}
    </svg>
  );
}

/**
 * One onboarding screen: the stage band (lights, a tape-label heading, where you are in the three steps, a way out to the
 * app), then the page's own content in a narrow column. `step` is the current one; "ready" is the Welcome screen.
 */
export function OnboardingPage({ step, title, sub, testid, children, label }: { step: OnboardingStep; title: string; sub?: React.ReactNode; testid?: string; children: React.ReactNode; label?: string }) {
  usePageLabel(label ?? title);
  const artist = useArtist();
  const { status } = useSetupStatus();
  const ready = step === "ready";
  const at = STEPS.findIndex((s) => s.id === step);
  return (
    <div data-testid={testid}>
      <header className="onb-stage" data-testid="onb-stage">
        <StageLights />
        <div className="onb-bar">
          <span className="tape-label tape-mini" aria-label="Roadie">Roadie</span>
          <NextLink href={artistPath(artist.slug, ROUTES.calendar.path)} className="onb-exit" data-testid="onb-exit">{ready ? "Go to Roadie" : "Skip for now"}</NextLink>
        </div>
        <div className="onb-hero">
          <h1 className="tape-label" data-testid="page-title">{title}</h1>
          {sub && <p>{sub}</p>}
          <ol className="onb-steps" aria-label="Setup steps" data-testid="onb-steps">
            {STEPS.map((s, i) => {
              const done = !!status?.[s.id];
              return (
                <li key={s.id} aria-current={i === at ? "step" : undefined} data-done={done ? "true" : "false"} data-testid={`onb-step-${s.id}`}>
                  <span className="dot" aria-hidden>{done ? "✓" : i + 1}</span><span className="nm">{s.name}</span>
                  <span className="sr-only">{done ? " (done)" : i === at ? " (you are here)" : ""}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </header>
      <div className="onb-main grid gap-6">{children}</div>
    </div>
  );
}
