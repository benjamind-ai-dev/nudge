import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionError, SectionLabel } from "@/components/common/section";

export interface ComingUpRowView {
  id: string;
  title: string;
  invoiceLabel: string | null;
  whenLabel: string;
}

interface ComingUpListProps {
  rows: ComingUpRowView[];
  /** More sends are scheduled than the rows shown. */
  hasMore: boolean;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export function ComingUpList({ rows, hasMore, isLoading, isError, onRetry }: ComingUpListProps) {
  return (
    <section>
      <SectionLabel className="mb-2.5">Coming up this week</SectionLabel>
      <Card className="gap-0 py-0">
        {isLoading ? (
          <div className="space-y-2 px-5 py-4">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : isError ? (
          <div className="px-5 py-2">
            <SectionError what="upcoming emails" onRetry={onRetry} />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted-foreground">No follow-up emails are scheduled this week.</p>
        ) : (
          <ul>
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1 border-t px-5 py-[13px] text-[13.5px] first:border-t-0"
              >
                <span className="min-w-0">
                  {row.title}
                  {row.invoiceLabel && <span className="text-faint"> · {row.invoiceLabel}</span>}
                </span>
                <span className="font-mono text-faint whitespace-nowrap">{row.whenLabel}</span>
              </li>
            ))}
            {hasMore && (
              <li className="border-t px-5 py-[11px] text-[13px] text-muted-foreground">More emails are scheduled this week.</li>
            )}
          </ul>
        )}
      </Card>
    </section>
  );
}
