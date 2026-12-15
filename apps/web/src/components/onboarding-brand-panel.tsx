import { Logo } from "./sidebar";

/**
 * Brand panel for the split-screen auth/onboarding pages. Pure presentational.
 * Hidden below `md`; those pages show a small logo above the form instead.
 */
export function OnboardingBrandPanel() {
  return (
    <aside className="hidden w-[40%] max-w-[512px] flex-col justify-between bg-sidebar p-12 md:flex">
      <Logo />
      <p className="max-w-[320px] text-[19px] leading-snug text-sidebar-foreground">
        Nudge follows up on overdue invoices, so you don&apos;t have to.
      </p>
      <div aria-hidden />
    </aside>
  );
}
