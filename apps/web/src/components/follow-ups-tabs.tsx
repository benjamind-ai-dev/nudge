import { NavLink } from "react-router";
import { cn } from "../lib/utils";

const TABS = [
  { to: "/sequences", label: "Follow-ups" },
  { to: "/templates", label: "Emails" },
];

/**
 * The two halves of the Follow-ups area. Until RD-06 merges them into one
 * page, they are today's Sequences and Templates pages.
 */
export function FollowUpsTabs() {
  return (
    <nav aria-label="Follow-ups" className="flex gap-0.5 border-b border-border">
      {TABS.map(({ to, label }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            cn(
              "-mb-px border-b-2 border-transparent px-4 py-2.5 text-[14.5px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
              isActive && "border-primary text-foreground",
            )
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
