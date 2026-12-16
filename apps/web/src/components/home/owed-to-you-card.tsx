import { Skeleton } from "@/components/ui/skeleton";
import { Panel, SectionError, SectionLabel } from "@/components/common/section";
import { cn } from "@/lib/utils";

export interface OwedPartView {
  key: "followingUp" | "notFollowedUp" | "notDue";
  label: string;
  cents: number;
  amountLabel: string;
  isProblem: boolean;
}

const BAR_COLOR: Record<OwedPartView["key"], string> = {
  followingUp: "bg-bar-following",
  notFollowedUp: "bg-bar-overdue",
  notDue: "bg-bar-not-due",
};

interface OwedToYouCardProps {
  totalLabel: string;
  parts: OwedPartView[];
  isEmpty: boolean;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export function OwedToYouCard({ totalLabel, parts, isEmpty, isLoading, isError, onRetry }: OwedToYouCardProps) {
  return (
    <Panel highlight>
      <SectionLabel>Owed to you</SectionLabel>
      {isLoading ? (
        <div className="mt-3 space-y-3">
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : isError ? (
        <SectionError what="what you're owed" onRetry={onRetry} />
      ) : (
        <>
          <div className="mt-1.5 font-mono text-[32px] tracking-[-.6px]">{totalLabel}</div>
          {isEmpty ? (
            <p className="mt-2 text-sm text-muted-foreground">Nothing owed right now.</p>
          ) : (
            <>
              <div
                className="mt-4 mb-3 flex h-2.5 gap-[2px] overflow-hidden rounded-[3px]"
                role="img"
                aria-label={parts.map((p) => `${p.amountLabel} ${p.label}`).join(", ")}
              >
                {parts
                  .filter((p) => p.cents > 0)
                  .map((p) => (
                    <div key={p.key} className={BAR_COLOR[p.key]} style={{ flexGrow: p.cents }} />
                  ))}
              </div>
              {parts.map((p) => (
                <div key={p.key} className="flex items-center gap-2.5 py-[5px] text-sm">
                  <span className={cn("size-[9px] flex-none rounded-[2px]", BAR_COLOR[p.key])} />
                  <span className={cn("w-[84px] font-mono", p.isProblem && "text-money")}>{p.amountLabel}</span>
                  <span className="text-muted-foreground">{p.label}</span>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </Panel>
  );
}
