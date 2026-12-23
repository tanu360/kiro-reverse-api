import {
  Children,
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";

function MarqueeText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}): React.ReactElement {
  const outerRef = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const measure = () => {
      setDistance(Math.max(0, Math.ceil(outer.scrollWidth - outer.clientWidth)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => {
      observer.disconnect();
    };
  }, []);

  const style = {
    "--marquee-distance": `${String(distance)}px`,
    "--marquee-duration": `${(1.2 + distance / 40).toFixed(2)}s`,
  } as CSSProperties;

  return (
    <span
      className={cn("marquee-text", className)}
      data-overflow={distance > 0 || undefined}
      ref={outerRef}
      style={style}
    >
      <span>{children}</span>
    </span>
  );
}

export function withMarqueeText(children: ReactNode): ReactNode {
  return Children.map(children, (child) =>
    typeof child === "string" || typeof child === "number" ? (
      <MarqueeText>{child}</MarqueeText>
    ) : (
      child
    ),
  );
}
