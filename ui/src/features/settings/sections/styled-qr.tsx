import type { JSX } from "react";

const QUIET = 2;
const EYE = 7;

interface QrModules {
  size: number;
  dark: boolean[][];
}

// Depends on the run format of the server's totp.QRSVG; null falls back to the server SVG.
export function parseQrSvg(svg: string): QrModules | null {
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  if (!view) return null;
  const runs = [...svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((run) => ({
    x: Number(run[1]),
    y: Number(run[2]),
    n: Number(run[3]),
  }));
  if (runs.length === 0) return null;
  // The top-left eye's corner is always dark, so the smallest x and y are the quiet zone.
  const quiet = Math.min(...runs.map((run) => Math.min(run.x, run.y)));
  const size = Number(view[1]) - 2 * quiet;
  if (size < 21) return null;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const run of runs) {
    const row = dark.at(run.y - quiet);
    if (!row) return null;
    for (let i = 0; i < run.n; i += 1) {
      const x = run.x - quiet + i;
      if (x < 0 || x >= size) return null;
      row[x] = true;
    }
  }
  return { size, dark };
}

function inEye(x: number, y: number, size: number): boolean {
  const near = (v: number) => v < EYE;
  const far = (v: number) => v >= size - EYE;
  return (near(x) && near(y)) || (far(x) && near(y)) || (near(x) && far(y));
}

// Keep data modules square: round dots failed to decode at some sizes.
export function StyledQr({ modules, label }: { modules: QrModules; label: string }): JSX.Element {
  const { size, dark } = modules;
  const side = size + 2 * QUIET;
  let modulesPath = "";
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!dark[y]?.[x] || inEye(x, y, size)) continue;
      let run = 1;
      while (x + run < size && dark[y]?.[x + run] && !inEye(x + run, y, size)) run += 1;
      modulesPath += `M${String(x + QUIET)} ${String(y + QUIET)}h${String(run)}v1h${String(-run)}z`;
      x += run - 1;
    }
  }
  const eyes = [
    [0, 0],
    [size - EYE, 0],
    [0, size - EYE],
  ] as const;
  return (
    <svg
      aria-label={label}
      className="block size-full"
      role="img"
      viewBox={`0 0 ${String(side)} ${String(side)}`}
    >
      <rect fill="var(--qr-tile)" height={side} rx={QUIET * 1.25} width={side} />
      <path d={modulesPath} fill="var(--qr-module)" shapeRendering="crispEdges" />
      {eyes.map(([ex, ey]) => (
        <g fill="var(--qr-eye)" key={`${String(ex)}-${String(ey)}`}>
          <rect
            fill="none"
            height={EYE - 1}
            rx={1.9}
            stroke="var(--qr-eye)"
            strokeWidth={1}
            width={EYE - 1}
            x={ex + QUIET + 0.5}
            y={ey + QUIET + 0.5}
          />
          <rect height={3} rx={0.9} width={3} x={ex + QUIET + 2} y={ey + QUIET + 2} />
        </g>
      ))}
    </svg>
  );
}
