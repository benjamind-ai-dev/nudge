import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Prototype `.lbl`: small mono uppercase section label. */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("font-mono text-[11.5px] tracking-[.7px] text-muted-foreground uppercase", className)}>
      {children}
    </div>
  );
}

/** Prototype `.panel`: hairline card; `highlight` adds the accent top line. */
export function Panel({
  children,
  highlight = false,
  className,
}: {
  children: ReactNode;
  highlight?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn("gap-0 px-[23px] py-[21px]", highlight && "border-t-[3px] border-t-accent-line", className)}>
      {children}
    </Card>
  );
}

/** Inline "couldn't load" with a retry, for one section of a page. */
export function SectionError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p className="py-2 text-sm text-muted-foreground">
      Couldn't load {what}.{" "}
      <button type="button" onClick={onRetry} className="text-primary underline-offset-4 hover:underline">
        Retry
      </button>
    </p>
  );
}
