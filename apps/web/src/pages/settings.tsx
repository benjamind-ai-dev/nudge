import { SyncDataCard } from "../components/settings/sync-data-card";
import { useSettingsViewModel } from "./settings.view-model";

export function SettingsPage() {
  const vm = useSettingsViewModel();

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6 lg:px-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage how Nudge works.
        </p>
      </div>

      <SyncDataCard
        canResync={vm.canResync}
        isResyncing={vm.isResyncing}
        message={vm.resyncMessage}
        error={vm.resyncError}
        onResync={vm.resyncAllInvoices}
      />
    </div>
  );
}
