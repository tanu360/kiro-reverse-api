import type { IconSvgElement } from "@hugeicons/react";
import { type JSX, type ReactNode, useId } from "react";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardHeading,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { HeadingIdContext } from "@/components/ui/heading-context";
import { cn } from "@/lib/utils";

export interface SectionCardProps {
  id?: string;
  icon?: IconSvgElement;
  title: string;
  description?: ReactNode;
  descriptionVariant?: "stacked" | "inline";
  meta?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  footerClassName?: string;
  tone?: "default" | "danger";
  slim?: boolean;
  panelClassName?: string;
  className?: string;
  children: ReactNode;
}

export function SectionCard({
  id,
  icon,
  title,
  description,
  descriptionVariant = "stacked",
  meta,
  actions,
  footer,
  tone = "default",
  slim = false,
  panelClassName,
  footerClassName,
  className,
  children,
}: SectionCardProps): JSX.Element {
  const fallbackId = useId();
  const headingId = `${id ?? fallbackId}-title`;
  const danger = tone === "danger";
  return (
    <Card
      aria-labelledby={headingId}
      className={cn(
        "@container min-w-0 scroll-mt-20 transition-[border-color] duration-700 data-highlighted:duration-200",
        danger ? "data-highlighted:border-destructive/72" : "data-highlighted:border-ring",
        className,
      )}
      data-slot="section-card"
      divided
      id={id}
      render={<section />}
      tone={tone}
    >
      <HeadingIdContext.Provider value={headingId}>
        <CardHeader icon={icon} iconTone={danger ? "danger" : "default"}>
          <CardHeading>
            <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <CardTitle
                className={cn("outline-none", danger && "text-destructive-foreground")}
                id={headingId}
                render={({ children: heading, ...props }) => <h2 {...props}>{heading}</h2>}
              >
                {title}
              </CardTitle>
              {meta ? (
                <span
                  className="text-meta text-muted-foreground tabular-nums"
                  data-slot="card-meta"
                >
                  {meta}
                </span>
              ) : null}
            </div>
            {description ? (
              <CardDescription variant={descriptionVariant}>{description}</CardDescription>
            ) : null}
          </CardHeading>
          {actions ? <CardAction>{actions}</CardAction> : null}
        </CardHeader>
        {slim ? children : <CardPanel className={panelClassName}>{children}</CardPanel>}
        {footer ? <CardFooter className={footerClassName}>{footer}</CardFooter> : null}
      </HeadingIdContext.Provider>
    </Card>
  );
}

export function SettingsFrame({
  badge,
  meta,
  descriptionVariant = "stacked",
  slim = true,
  ...props
}: SectionCardProps & {
  badge?: ReactNode;
}): JSX.Element {
  return (
    <SectionCard
      descriptionVariant={descriptionVariant}
      meta={meta ?? badge}
      slim={slim}
      {...props}
    />
  );
}
