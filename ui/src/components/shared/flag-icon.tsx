import { type JSX, type ReactNode, useId } from "react";
import type { SupportedLang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Drawn inline because emoji flags do not render on Windows.

const LEFT = 1;
const RIGHT = 31;
const TOP = 3;
const HEIGHT = 20;
const LIFT = 3;
const AMPLITUDE = 0.75 * LIFT;

function ripple(x: number): number {
  return -AMPLITUDE * Math.sin((2 * Math.PI * (x - LEFT)) / (RIGHT - LEFT));
}

function band(from: number, to: number): string {
  const top = TOP + from;
  const bottom = TOP + to;
  return [
    `M${String(LEFT)} ${String(top)}`,
    `C6 ${String(top - LIFT)} 11 ${String(top - LIFT)} 16 ${String(top)}`,
    `S26 ${String(top + LIFT)} ${String(RIGHT)} ${String(top)}`,
    `L${String(RIGHT)} ${String(bottom)}`,
    `C26 ${String(bottom + LIFT)} 21 ${String(bottom + LIFT)} 16 ${String(bottom)}`,
    `S6 ${String(bottom - LIFT)} ${String(LEFT)} ${String(bottom)}`,
    "Z",
  ].join("");
}

const CLOTH = band(0, HEIGHT);

function onCloth(x: number, y: number): [number, number] {
  return [LEFT + x, TOP + y + ripple(LEFT + x)];
}

function star(cx: number, cy: number, radius: number, tipDegrees = -90): string {
  const [x, y] = onCloth(cx, cy);
  const points: string[] = [];
  for (let index = 0; index < 10; index += 1) {
    const r = index % 2 === 0 ? radius : radius * 0.382;
    const angle = ((tipDegrees + index * 36) * Math.PI) / 180;
    points.push(`${(x + r * Math.cos(angle)).toFixed(2)},${(y + r * Math.sin(angle)).toFixed(2)}`);
  }
  return points.join(" ");
}

function towardBigStar(cx: number, cy: number): string {
  return star(cx, cy, 1, (Math.atan2(5 - cy, 5 - cx) * 180) / Math.PI);
}

function points(...corners: [number, number][]): string {
  return corners.map(([x, y]) => onCloth(x, y).join(",")).join(" ");
}

const US_STRIPE = HEIGHT / 13;
const US_STAR_ROWS = [1.8, 4.2, 6.6, 9];
const US_STAR_COLUMNS = [1.8, 4.6, 7.4, 10.2];
const [BR_X, BR_Y] = onCloth(15, 10);
const [JP_X, JP_Y] = onCloth(15, 10);

const FLAGS: Record<SupportedLang, ReactNode> = {
  en: (
    <>
      <path d={CLOTH} fill="#fff" />
      {[0, 2, 4, 6, 8, 10, 12].map((stripe) => (
        <path d={band(stripe * US_STRIPE, (stripe + 1) * US_STRIPE)} fill="#b22234" key={stripe} />
      ))}
      <svg
        aria-hidden="true"
        height="26"
        overflow="hidden"
        width="12"
        x={LEFT}
        y="0"
        viewBox={`${String(LEFT)} 0 12 26`}
      >
        <path d={band(0, US_STRIPE * 7)} fill="#3c3b6e" />
      </svg>
      <g fill="#fff">
        {US_STAR_ROWS.flatMap((y) =>
          US_STAR_COLUMNS.map((x) => {
            const [cx, cy] = onCloth(x, y);
            return <circle cx={cx} cy={cy} key={`${String(x)}-${String(y)}`} r="0.55" />;
          }),
        )}
      </g>
    </>
  ),
  zh: (
    <>
      <path d={CLOTH} fill="#ee1c25" />
      <g fill="#ffde00">
        <polygon points={star(5, 5, 3)} />
        <polygon points={towardBigStar(10, 2)} />
        <polygon points={towardBigStar(12, 4)} />
        <polygon points={towardBigStar(12, 7)} />
        <polygon points={towardBigStar(10, 9)} />
      </g>
    </>
  ),
  ja: (
    <>
      <path d={CLOTH} fill="#fff" />
      <circle cx={JP_X} cy={JP_Y} fill="#bc002d" r="6" />
    </>
  ),
  vi: (
    <>
      <path d={CLOTH} fill="#da251d" />
      <polygon fill="#ffde00" points={star(15, 10, 6)} />
    </>
  ),
  "pt-BR": (
    <>
      <path d={CLOTH} fill="#009c3b" />
      <polygon fill="#ffdf00" points={points([3, 10], [15, 2.4], [27, 10], [15, 17.6])} />
      <circle cx={BR_X} cy={BR_Y} fill="#002776" r="5" />
      <path
        d={`M${String(BR_X - 4.8)} ${String(BR_Y + 0.6)}A8 8 0 0 1 ${String(BR_X + 4.75)} ${String(BR_Y + 1.5)}`}
        fill="none"
        stroke="#fff"
        strokeWidth="0.9"
      />
    </>
  ),
};

export function FlagIcon({
  code,
  className,
}: {
  code: SupportedLang;
  className?: string;
}): JSX.Element {
  const shadeId = `flag-shade-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex h-4.5 w-5.5 shrink-0", className)}
      data-slot="flag-icon"
    >
      {/* opacity-100 and size-full opt out of the buttons' icon dimming and sizing rules. */}
      <svg
        aria-hidden="true"
        className="block size-full overflow-visible opacity-100"
        viewBox="0 0 32 26"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id={shadeId} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#000" stopOpacity="0.06" />
            <stop offset="0.25" stopColor="#fff" stopOpacity="0.28" />
            <stop offset="0.55" stopColor="#000" stopOpacity="0.16" />
            <stop offset="0.8" stopColor="#fff" stopOpacity="0.18" />
            <stop offset="1" stopColor="#000" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        {FLAGS[code]}
        <path d={CLOTH} fill={`url(#${shadeId})`} />
      </svg>
    </span>
  );
}
