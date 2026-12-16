import { Skeleton } from "@/components/ui/skeleton";
import { Panel, SectionError, SectionLabel } from "@/components/common/section";

export interface PaidRowView {
  id: string;
  customerName: string;
  amountLabel: string;
}

interface PaidThisMonthCardProps {
  totalLabel: string;
  rows: PaidRowView[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export function PaidThisMonthCard({ totalLabel, rows, isLoading, isError, onRetry }: PaidThisMonthCardProps) {
  return (
    <Panel>
      <SectionLabel>Paid this month</SectionLabel>
      {isLoading ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : isError ? (
        <SectionError what="payments" onRetry={onRetry} />
      ) : (
        <>
          <div className="mt-1.5 mb-2 font-mono text-2xl tracking-[-.6px]">{totalLabel}</div>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet this month.</p>
          ) : (
            rows.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-2.5 py-[5px] text-sm">
                <span className="min-w-0 truncate">{row.customerName}</span>
                <span className="font-mono">{row.amountLabel}</span>
              </div>
            ))
          )}
        </>
      )}
    </Panel>
  );
}
