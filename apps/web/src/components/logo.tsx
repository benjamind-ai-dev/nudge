import { Link } from "react-router";
import { cn } from "../lib/utils";

interface LogoProps {
  /** Renders a link to this route. Omit on signed-out pages: plain text, no link. */
  to?: string;
  className?: string;
}

export function Logo({ to, className }: LogoProps) {
  const classes = cn("font-mono text-[19px] font-medium text-sidebar-active-foreground", className);
  const mark = (
    <>
      nudge<span className="text-logo-mark">_</span>
    </>
  );

  if (!to) {
    return <span className={classes}>{mark}</span>;
  }
  return (
    <Link to={to} aria-label="Nudge home" className={classes}>
      {mark}
    </Link>
  );
}

export function Avatar({ initials, className }: { initials: string; className?: string }) {
  return (
    <span
      className={cn(
        "flex size-[30px] flex-none items-center justify-center rounded-full bg-sidebar-active text-xs font-medium text-sidebar-active-foreground",
        className,
      )}
    >
      {initials}
    </span>
  );
}
