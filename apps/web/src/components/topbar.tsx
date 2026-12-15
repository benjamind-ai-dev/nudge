import { Link } from "react-router";
import { Avatar, Logo } from "./logo";

interface TopbarProps {
  accountInitials: string;
}

/** Phone-width only (820px and below): logo left, avatar → Settings right. */
export function Topbar({ accountInitials }: TopbarProps) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between bg-sidebar px-[18px] py-3.5 shell:hidden">
      <Logo to="/dashboard" />
      <Link to="/settings" aria-label="Settings">
        <Avatar initials={accountInitials} />
      </Link>
    </header>
  );
}
