"use client";

export interface SegmentedOption<T extends string> {
  value: T; label: React.ReactNode; testid?: string;
  /** Names an icon-only option for screen readers; also its tooltip. */
  ariaLabel?: string;
  /** The colour of this option while it is chosen: good (green), bad (red), maybe (grey). Plain options are indigo. */
  tone?: "good" | "maybe" | "bad";
}

/**
 * The kit's segmented control: a few exclusive choices in one compact bar as wide as its labels (Free / Maybe / Can't, Comment / Call).
 * Buttons with aria-pressed, --ctl-h tall. For filters and view switches only; a record's status is a StatusBadge.
 */
export function Segmented<T extends string>({ options, value, onChange, label, testid, disabled, fill }: {
  options: SegmentedOption<T>[]; value: T | undefined | null; onChange(value: T): void; label: string; testid?: string; disabled?: boolean;
  /** Share the row's width equally (a phone card), instead of hugging the labels. */
  fill?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={`segd${fill ? " fill" : ""}`} data-testid={testid}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} data-tone={o.tone} disabled={disabled} data-testid={o.testid} aria-label={o.ariaLabel} title={o.ariaLabel} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}
