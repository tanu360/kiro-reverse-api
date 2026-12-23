import type { JSX, ReactNode } from "react";
import { DataTableInsetContext } from "@/components/shared/data-table";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function DataTableCard({
  toolbar,
  footer,
  children,
  className,
}: {
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <Card className={cn("min-w-0 gap-0 overflow-hidden", className)}>
      {toolbar ? (
        <div
          className="flex min-w-0 flex-col gap-3 border-border-subtle border-b p-4"
          data-slot="data-table-card-toolbar"
        >
          {toolbar}
        </div>
      ) : null}
      <div className="min-w-0" data-slot="data-table-card-body">
        <DataTableInsetContext.Provider value={true}>{children}</DataTableInsetContext.Provider>
      </div>
      {footer ? (
        <div className="border-border-subtle border-t p-4" data-slot="data-table-card-footer">
          {footer}
        </div>
      ) : null}
    </Card>
  );
}
