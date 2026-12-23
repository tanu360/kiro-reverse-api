import type { LegacyAnimationControls } from "motion/react";
import type { ForwardedRef, SVGProps } from "react";
import { useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";

const NUMBER = /-?\d*\.?\d+/g;

export function pathAt(poses: string[], t: number) {
  const i = Math.min(Math.max(Math.floor(t), 0), poses.length - 2);
  const to = poses[i + 1].match(NUMBER) ?? [];
  let k = 0;
  return poses[i].replace(NUMBER, (from) => {
    const value = Number(from) + (Number(to[k++]) - Number(from)) * (t - i);
    return String(Math.round(value * 10000) / 10000);
  });
}

export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

// These Motion prop names clash with React's SVG props.
type MotionClash = "fx" | "onAnimationStart" | "onDrag" | "onDragEnd" | "onDragStart" | "values";

export interface AnimatedIconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | MotionClash> {
  size?: number;
  playOnMount?: boolean;
}

const TRIGGER =
  'a[href], button, [role="button"], [role^="menuitem"], [role="option"], [role="tab"], [role="combobox"]';
const DISABLED = ':disabled, [aria-disabled="true"], [data-disabled]';

interface UseIconAnimationOptions {
  controls: LegacyAnimationControls;
  loops?: boolean;
  playOnMount?: boolean;
  ref: ForwardedRef<AnimatedIconHandle>;
}

export function useIconAnimation({
  controls,
  loops = false,
  playOnMount = false,
  ref,
}: UseIconAnimationOptions) {
  const shouldReduceMotion = usePrefersReducedMotion();
  const svgRef = useRef<SVGSVGElement>(null);
  const isPlayingRef = useRef(false);
  const runRef = useRef(0);

  const startAnimation = useCallback(() => {
    if (shouldReduceMotion || isPlayingRef.current) return;

    isPlayingRef.current = true;
    const run = ++runRef.current;
    controls.set("normal");
    void controls.start("animate").then(() => {
      if (runRef.current === run) isPlayingRef.current = false;
    });
  }, [controls, shouldReduceMotion]);

  const stopAnimation = useCallback(() => {
    if (!loops) return;

    runRef.current++;
    isPlayingRef.current = false;
    void controls.start("normal");
  }, [controls, loops]);

  useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [
    startAnimation,
    stopAnimation,
  ]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const trigger: Element = svg.closest(TRIGGER) ?? svg;
    // Touch fires pointerenter on every tap; only a real hover plays the icon.
    const onEnter = (event: Event) => {
      if ((event as PointerEvent).pointerType === "touch" || trigger.matches(DISABLED)) return;
      startAnimation();
    };
    const onLeave = (event: Event) => {
      if ((event as PointerEvent).pointerType !== "touch") stopAnimation();
    };
    trigger.addEventListener("pointerenter", onEnter);
    trigger.addEventListener("pointerleave", onLeave);
    return () => {
      trigger.removeEventListener("pointerenter", onEnter);
      trigger.removeEventListener("pointerleave", onLeave);
    };
  }, [startAnimation, stopAnimation]);

  // Once per mount: a prop change or StrictMode's second effect run must not replay it.
  const playOnMountRef = useRef(playOnMount);
  useEffect(() => {
    if (!playOnMountRef.current) return;
    playOnMountRef.current = false;
    startAnimation();
  }, [startAnimation]);

  return svgRef;
}
