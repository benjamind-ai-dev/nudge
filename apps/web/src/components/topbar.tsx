import { AccountMenu } from "./account-menu";
import { Avatar, Logo } from "./logo";

interface TopbarProps {
  accountName: string;
  accountEmail: string;
  accountInitials: string;
  onSignOut: () => void;
  isSigningOut: boolean;
  signOutError: string | null;
  onCloseMenu: () => void;
}

/** Phone-width only (820px and below): logo left, avatar → account menu right. */
export function Topbar({
  accountName,
  accountEmail,
  accountInitials,
  onSignOut,
  isSigningOut,
  signOutError,
  onCloseMenu,
}: TopbarProps) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between bg-sidebar px-[18px] py-3.5 shell:hidden">
      <Logo to="/dashboard" />
      <AccountMenu
        triggerClassName="rounded-full"
        accountName={accountName}
        accountEmail={accountEmail}
        onSignOut={onSignOut}
        isSigningOut={isSigningOut}
        signOutError={signOutError}
        onClose={onCloseMenu}
        ariaLabel={`Account menu for ${accountName}`}
      >
        <Avatar initials={accountInitials} />
      </AccountMenu>
    </header>
  );
}
