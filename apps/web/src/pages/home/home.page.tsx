import { useHomeViewModel } from "./home.view-model";
import { ComingUpList } from "../../components/home/coming-up-list";
import { DayOneChecklist } from "../../components/home/day-one-checklist";
import { NeedsYouList } from "../../components/home/needs-you-list";
import { ReplySheet } from "../../components/home/reply-sheet";
import { OwedToYouCard } from "../../components/home/owed-to-you-card";
import { PaidThisMonthCard } from "../../components/home/paid-this-month-card";

export function HomePage() {
  const vm = useHomeViewModel();

  return (
    <div className="mx-auto w-full max-w-[1440px] px-6 py-6 lg:px-10">
      <h1 className="mb-6 text-[26px] font-medium">{vm.greeting}</h1>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1.7fr_1fr] lg:gap-8">
        <div className="flex min-w-0 flex-col gap-6">
          {vm.dayOne.show && (
            <DayOneChecklist
              doneCount={vm.dayOne.doneCount}
              connected={vm.dayOne.connected}
              connectedTitle={vm.dayOne.connectedTitle}
              connectedDetail={vm.dayOne.connectedDetail}
            />
          )}
          {vm.needsYou.show && (
            <NeedsYouList
              rows={vm.needsYou.rows}
              count={vm.needsYou.count}
              moreCount={vm.needsYou.moreCount}
              isCaughtUp={vm.needsYou.isCaughtUp}
              caughtUpText={vm.needsYou.caughtUpText}
              isLoading={vm.needsYou.isLoading}
              isError={vm.needsYou.isError}
              onRetry={vm.needsYou.onRetry}
              isSaving={vm.needsYou.isSaving}
              actionError={vm.needsYou.actionError}
              onOpenReply={vm.needsYou.onOpenReply}
              onHandle={vm.needsYou.onHandle}
              onReconnect={vm.needsYou.onReconnect}
              isReconnecting={vm.needsYou.isReconnecting}
            />
          )}
          <ComingUpList
            rows={vm.comingUp.rows}
            hasMore={vm.comingUp.hasMore}
            isLoading={vm.comingUp.isLoading}
            isError={vm.comingUp.isError}
            onRetry={vm.comingUp.onRetry}
          />
        </div>
        {/* On phones the money comes first; on desktop it is the right column. */}
        <div className="order-first flex min-w-0 flex-col gap-5 lg:order-none">
          <OwedToYouCard
            totalLabel={vm.owed.totalLabel}
            parts={vm.owed.parts}
            isEmpty={vm.owed.isEmpty}
            isLoading={vm.owed.isLoading}
            isError={vm.owed.isError}
            onRetry={vm.owed.onRetry}
          />
          <PaidThisMonthCard
            totalLabel={vm.paid.totalLabel}
            rows={vm.paid.rows}
            isLoading={vm.paid.isLoading}
            isError={vm.paid.isError}
            onRetry={vm.paid.onRetry}
          />
        </div>
      </div>
      <ReplySheet
        isOpen={vm.replySheet.isOpen}
        title={vm.replySheet.title}
        meta={vm.replySheet.meta}
        text={vm.replySheet.text}
        stoppedNote={vm.replySheet.stoppedNote}
        mailto={vm.replySheet.mailto}
        note={vm.replySheet.note}
        isSaving={vm.replySheet.isSaving}
        onClose={vm.replySheet.onClose}
        onMarkHandled={vm.replySheet.onMarkHandled}
      />
    </div>
  );
}
