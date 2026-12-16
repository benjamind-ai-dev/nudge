import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

interface AccountMenuProps {
  /** The avatar (and, on desktop, the name card) that opens the menu. */
  children: ReactNode;
  triggerClassName?: string;
  /** The signed-in person (who "Sign out" signs out). */
  userName: string | null;
  accountEmail: string;
  onSignOut: () => void;
  isSigningOut: boolean;
  signOutError: string | null;
  /** Called when the menu opens, so an old error isn't shown again. */
  onOpen: () => void;
  /** Accessible name when the trigger has no visible text (avatar only). */
  ariaLabel?: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
}

/** Avatar menu: who is signed in, Settings, Sign out (RD-18). */
export function AccountMenu({
  children,
  triggerClassName,
  userName,
  accountEmail,
  onSignOut,
  isSigningOut,
  signOutError,
  onOpen,
  ariaLabel,
  side = "bottom",
  align = "end",
}: AccountMenuProps) {
  return (
    <DropdownMenu onOpenChange={(open) => open && onOpen()}>
      <DropdownMenuTrigger
        aria-label={ariaLabel}
        className={cn(
          "rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          triggerClassName,
        )}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="w-60">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm text-foreground">{userName ?? "Signed in"}</span>
          {accountEmail && accountEmail !== userName && (
            <span className="block truncate text-xs text-muted-foreground">{accountEmail}</span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isSigningOut}
          onSelect={(event) => {
            // Keep the menu open so a failure can be shown here.
            event.preventDefault();
            onSignOut();
          }}
        >
          {isSigningOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
        {signOutError && (
          <p role="alert" className="px-2 py-1.5 text-xs text-destructive">
            {signOutError}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
