import { Outlet } from "react-router";
import { cn } from "../lib/utils";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { useAppLayoutViewModel } from "./app-layout.view-model";

export function AppLayout() {
  const vm = useAppLayoutViewModel();

  return (
    <div className="min-h-screen bg-background shell:flex">
      <Topbar
        accountEmail={vm.accountEmail}
        accountInitials={vm.accountInitials}
        onSignOut={vm.signOut}
        isSigningOut={vm.isSigningOut}
        signOutError={vm.signOutError}
        userName={vm.userName}
        onMenuOpen={vm.onMenuOpen}
      />
      <Sidebar
        navItems={vm.navItems}
        accountName={vm.accountName}
        accountEmail={vm.accountEmail}
        accountInitials={vm.accountInitials}
        onSignOut={vm.signOut}
        isSigningOut={vm.isSigningOut}
        signOutError={vm.signOutError}
        userName={vm.userName}
        onMenuOpen={vm.onMenuOpen}
      />
      {/* pb clears the phone bottom tab bar */}
      <main className="min-w-0 flex-1 pb-[100px] shell:pb-0">
        {vm.syncStatus && (
          <div className="mx-auto flex w-full max-w-[1440px] justify-end px-6 pt-4 lg:px-10">
            <span
              className={cn(
                "font-mono text-xs",
                vm.syncStatus.isProblem ? "text-money" : "text-muted-foreground",
              )}
            >
              {vm.syncStatus.text}
            </span>
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
