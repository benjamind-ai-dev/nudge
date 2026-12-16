import { AccountMenu } from "./account-menu";
import { Avatar, Logo } from "./logo";

interface TopbarProps {
  accountEmail: string;
  accountInitials: string;
  onSignOut: () => void;
  isSigningOut: boolean;
  signOutError: string | null;
  userName: string | null;
  onMenuOpen: () => void;
}

/** Phone-width only (820px and below): logo left, avatar → account menu right. */
export function Topbar({
  accountEmail,
  accountInitials,
  onSignOut,
  isSigningOut,
  signOutError,
  userName,
  onMenuOpen,
}: TopbarProps) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between bg-sidebar px-[18px] py-3.5 shell:hidden">
      <Logo to="/dashboard" />
      <AccountMenu
        triggerClassName="rounded-full"
        userName={userName}
        accountEmail={accountEmail}
        onSignOut={onSignOut}
        isSigningOut={isSigningOut}
        signOutError={signOutError}
        onOpen={onMenuOpen}
        ariaLabel={userName ? `Account menu for ${userName}` : "Account menu"}
      >
        <Avatar initials={accountInitials} />
      </AccountMenu>
    </header>
  );
}
