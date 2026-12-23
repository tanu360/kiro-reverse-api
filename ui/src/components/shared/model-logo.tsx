import { CubeIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { modelOrigin } from "@/lib/model-maker";
import { cn } from "@/lib/utils";
import { KiroLogo } from "./brand-logos";
import { MODEL_MAKERS, type ModelMaker } from "./model-logos";

const BOX = "inline-flex size-4 shrink-0 items-center justify-center";

export function MakerLogo({
  maker,
  className,
}: {
  maker: ModelMaker;
  className?: string;
}): JSX.Element {
  const { Mark } = MODEL_MAKERS[maker];
  return (
    <span aria-hidden="true" className={cn(BOX, className)}>
      <Mark className="size-full" />
    </span>
  );
}

export function ModelLogo({
  model,
  className,
}: {
  model: string;
  className?: string;
}): JSX.Element {
  const origin = modelOrigin(model);
  const box = cn(BOX, className);
  if (origin === "kiro") {
    return (
      <span aria-hidden="true" className={box}>
        <KiroLogo className="size-full" />
      </span>
    );
  }
  if (origin) return <MakerLogo className={className} maker={origin} />;
  return (
    <span aria-hidden="true" className={cn(box, "text-icon-muted")}>
      <HugeiconsIcon className="size-full" icon={CubeIcon} />
    </span>
  );
}
