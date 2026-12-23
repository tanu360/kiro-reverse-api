// Output must match d3-path 3-digit rounding exactly.
function formatCoordinate(value: number): string {
  const scaled = Math.round(value * 1000);
  if (!(scaled > -1e12 && scaled < 1e12)) {
    return String(scaled / 1000);
  }
  if (scaled === 0) {
    return "0";
  }
  const negative = scaled < 0;
  const abs = negative ? -scaled : scaled;
  const whole = Math.floor(abs / 1000);
  const fraction = abs - whole * 1000;
  const head = negative ? `-${String(whole)}` : String(whole);
  if (fraction === 0) {
    return head;
  }
  if (fraction % 100 === 0) {
    return `${head}.${String(fraction / 100)}`;
  }
  if (fraction % 10 === 0) {
    return `${head}.${fraction < 100 ? "0" : ""}${String(fraction / 10)}`;
  }
  let pad = "";
  if (fraction < 10) {
    pad = "00";
  } else if (fraction < 100) {
    pad = "0";
  }
  return `${head}.${pad}${String(fraction)}`;
}

type PathContext = Pick<
  CanvasRenderingContext2D,
  | "arc"
  | "arcTo"
  | "bezierCurveTo"
  | "closePath"
  | "lineTo"
  | "moveTo"
  | "quadraticCurveTo"
  | "rect"
>;

interface PathGenerator<Datum> {
  (data: Datum[]): string | null;
  context(context: PathContext | null): unknown;
}

class FastPath implements PathContext {
  d = "";
  unsupported = false;
  private open = false;

  moveTo(x: number, y: number) {
    this.d += `M${formatCoordinate(x)},${formatCoordinate(y)}`;
    this.open = true;
  }

  lineTo(x: number, y: number) {
    this.d += `L${formatCoordinate(x)},${formatCoordinate(y)}`;
    this.open = true;
  }

  closePath() {
    if (this.open) {
      this.d += "Z";
    }
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number) {
    this.d += `Q${formatCoordinate(x1)},${formatCoordinate(y1)},${formatCoordinate(x)},${formatCoordinate(y)}`;
    this.open = true;
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.d += `C${formatCoordinate(x1)},${formatCoordinate(y1)},${formatCoordinate(x2)},${formatCoordinate(y2)},${formatCoordinate(x)},${formatCoordinate(y)}`;
    this.open = true;
  }

  arcTo() {
    this.unsupported = true;
  }

  arc() {
    this.unsupported = true;
  }

  rect() {
    this.unsupported = true;
  }
}

export function fastShapePath<Datum>(generator: PathGenerator<Datum>, data: Datum[]): string {
  const context = new FastPath();
  generator.context(context);
  generator(data);
  generator.context(null);
  return context.unsupported ? (generator(data) ?? "") : context.d;
}
