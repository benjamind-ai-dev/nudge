import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionError, SectionLabel } from "@/components/common/section";
import type {
  NeedsYouAction,
  NeedsYouRow,
} from "../../pages/home/home.view-model";

interface NeedsYouListProps {
  rows: NeedsYouRow[];
  count: number;
  moreCount: number;
  isCaughtUp: boolean;
  caughtUpText: string;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  isSaving: boolean;
  actionError: string | null;
  onOpenReply: (id: string) => void;
  onHandle: (id: string) => void;
  onReconnect: () => void;
  isReconnecting: boolean;
}

function RowAction({
  id,
  action,
  isSaving,
  onOpenReply,
  onHandle,
  onReconnect,
  isReconnecting,
}: {
  id: string;
  action: NeedsYouAction;
  isSaving: boolean;
  onOpenReply: (id: string) => void;
  onHandle: (id: string) => void;
  onReconnect: () => void;
  isReconnecting: boolean;
}) {
  if (!action) return null;
  switch (action.kind) {
    case "open_reply":
      return (
        <Button size="sm" onClick={() => onOpenReply(id)}>
          {action.label}
        </Button>
      );
    case "handle":
      return (
        <Button size="sm" disabled={isSaving} onClick={() => onHandle(id)}>
          {action.label}
        </Button>
      );
    case "reconnect":
      return (
        <Button size="sm" disabled={isReconnecting} onClick={onReconnect}>
          {action.label}
        </Button>
      );
    case "link":
      return (
        <Button size="sm" asChild>
          <Link to={action.to}>{action.label}</Link>
        </Button>
      );
    case "external":
      return (
        <Button size="sm" asChild>
          <a href={action.href} target="_blank" rel="noreferrer">
            {action.label} ↗
          </a>
        </Button>
      );
  }
}

export function NeedsYouList({
  rows,
  count,
  moreCount,
  isCaughtUp,
  caughtUpText,
  isLoading,
  isError,
  onRetry,
  isSaving,
  actionError,
  onOpenReply,
  onHandle,
  onReconnect,
  isReconnecting,
}: NeedsYouListProps) {
  return (
    <section>
      <SectionLabel className="mb-2.5">
        {count > 0 ? `Needs you · ${count}` : "Needs you"}
      </SectionLabel>
      <Card className="gap-0 py-0">
        {isLoading ? (
          <div className="space-y-2 px-5 py-4">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-2/3" />
          </div>
        ) : isError ? (
          <div className="px-5 py-2">
            <SectionError what="what needs you" onRetry={onRetry} />
          </div>
        ) : isCaughtUp ? (
          <div className="px-5 py-5">
            <div className="text-[15px]">All caught up ✓</div>
            <p className="mt-1 text-sm text-muted-foreground">{caughtUpText}</p>
          </div>
        ) : (
          <>
            {actionError && (
              <p
                className="border-b px-5 py-3 text-sm text-muted-foreground"
                role="status"
              >
                {actionError}
              </p>
            )}
            <ul>
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-x-[15px] gap-y-2 border-t px-5 py-[15px] first:border-t-0"
                >
                  <Badge
                    variant={row.tone}
                    className="w-[92px] flex-none justify-center"
                  >
                    {row.tag}
                  </Badge>
                  <div className="min-w-0 flex-1 text-[14.5px]">
                    {row.title}
                    {(row.amountLabel || row.detail) && (
                      <div className="mt-0.5 text-[13px] text-muted-foreground">
                        {row.amountLabel && (
                          <span className="font-mono text-money">
                            {row.amountLabel}
                          </span>
                        )}
                        {row.amountLabel && row.detail && " · "}
                        {row.detail}
                      </div>
                    )}
                  </div>
                  <RowAction
                    id={row.id}
                    action={row.action}
                    isSaving={isSaving}
                    onOpenReply={onOpenReply}
                    onHandle={onHandle}
                    onReconnect={onReconnect}
                    isReconnecting={isReconnecting}
                  />
                </li>
              ))}
              {moreCount > 0 && (
                <li className="border-t px-5 py-[11px] text-[13px] text-muted-foreground">
                  {moreCount} more {moreCount === 1 ? "needs" : "need"} you.
                </li>
              )}
            </ul>
          </>
        )}
      </Card>
    </section>
  );
}
