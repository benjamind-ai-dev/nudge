import { Link } from "react-router";
import { FileText, House, Mail, Settings, type LucideIcon } from "lucide-react";
import { cn } from "../lib/utils";
import { AccountMenu } from "./account-menu";
import { Avatar, Logo } from "./logo";
import type { NavIcon, ShellNavItem } from "./app-layout.view-model";

const ICONS: Record<NavIcon, LucideIcon> = {
  home: House,
  invoices: FileText,
  "follow-ups": Mail,
  settings: Settings,
};

interface SidebarProps {
  navItems: ShellNavItem[];
  accountName: string;
  accountEmail: string;
  accountInitials: string;
  onSignOut: () => void;
  isSigningOut: boolean;
  signOutError: string | null;
  userName: string | null;
  onMenuOpen: () => void;
}

/**
 * Desktop: a 248px sticky column (logo, 4 items, user card).
 * At 820px and below: a fixed bottom tab bar with the same 4 items.
 */
export function Sidebar({
  navItems,
  accountName,
  accountEmail,
  accountInitials,
  onSignOut,
  isSigningOut,
  signOutError,
  userName,
  onMenuOpen,
}: SidebarProps) {
  return (
    <aside
      className={cn(
        "z-20 flex border-sidebar-border bg-sidebar",
        // mobile: bottom tab bar
        "fixed inset-x-0 bottom-0 flex-row justify-around border-t p-1.5 pb-[calc(6px+env(safe-area-inset-bottom))]",
        // desktop: sticky left column
        "shell:sticky shell:top-0 shell:h-screen shell:w-[248px] shell:flex-none shell:flex-col shell:justify-start shell:gap-0.5 shell:border-t-0 shell:border-r shell:px-4 shell:py-[26px]",
      )}
    >
      <Logo to="/dashboard" className="hidden px-3 pb-7 shell:block" />

      <nav aria-label="Main" className="contents">
        {navItems.map(({ to, label, icon, isActive, count }) => {
          const Icon = ICONS[icon];
          return (
            <Link
              key={to}
              to={to}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center gap-[3px] rounded-[7px] px-2.5 py-1.5 text-[11px] text-sidebar-foreground transition-colors hover:text-sidebar-active-foreground",
                "shell:flex-none shell:flex-row shell:gap-3 shell:px-3 shell:py-2.5 shell:text-[15px]",
                isActive && "bg-sidebar-active text-sidebar-active-foreground",
              )}
            >
              <Icon className="size-[21px] flex-none shell:size-[18px]" strokeWidth={1.6} />
              <span>{label}</span>
              {count !== null && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden rounded-full bg-sidebar-active px-1.5 font-mono text-[11.5px] text-sidebar-active-foreground shell:ml-auto shell:inline"
                  >
                    {count}
                  </span>
                  {/* Outside the badge, which phones hide: screen readers hear it at every width. */}
                  <span className="sr-only">{`, ${count} need${count === 1 ? "s" : ""} you`}</span>
                </>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto hidden border-t border-sidebar-border pt-3 shell:block">
        <AccountMenu
          triggerClassName="flex w-full items-center gap-2.5 px-2.5 py-1 text-left text-[12.5px] text-sidebar-foreground transition-colors hover:text-sidebar-active-foreground"
          userName={userName}
          accountEmail={accountEmail}
          onSignOut={onSignOut}
          isSigningOut={isSigningOut}
          signOutError={signOutError}
          onOpen={onMenuOpen}
          side="top"
          align="start"
        >
          <Avatar initials={accountInitials} />
          <span className="min-w-0">
            <span className="block truncate">{accountName}</span>
            {accountEmail && <span className="block truncate opacity-70">{accountEmail}</span>}
          </span>
        </AccountMenu>
      </div>
    </aside>
  );
}
