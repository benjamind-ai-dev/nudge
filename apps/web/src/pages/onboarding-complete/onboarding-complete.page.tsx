import { Link } from "react-router";
import { useOnboardingCompleteViewModel } from "./onboarding-complete.view-model";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { Card } from "../../components/ui/card";
import { PageLoader } from "../../components/common/page-loader";

function toTitleCase(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

export function OnboardingCompletePage() {
  const vm = useOnboardingCompleteViewModel();

  // ── Error state ──────────────────────────────────────────────────────────
  if (vm.status === "error") {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center">
        <h1 className="text-[26px] font-medium leading-tight text-tag-problem">{vm.title}</h1>
        <p className="max-w-md text-muted-foreground">{vm.body}</p>
        <Button asChild variant="default">
          <Link to={vm.ctaHref}>{vm.ctaLabel}</Link>
        </Button>
      </div>
    );
  }

  // ── Loading state ────────────────────────────────────────────────────────
  if (vm.isLoading) {
    return <PageLoader />;
  }

  // ── Success state ────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-center">
      <h1 className="text-[26px] font-medium leading-tight text-success">{vm.title}</h1>

      {/* Connected businesses list */}
      <ul className="flex w-full max-w-sm flex-col gap-2">
        {vm.businesses.map((biz) => (
          <li key={biz.name}>
            <Card className="flex flex-row items-center justify-between gap-0 rounded-lg px-4 py-3">
              <span className="truncate text-foreground">{biz.name}</span>
              <Badge variant="neutral">
                {toTitleCase(biz.accountingProvider)}
              </Badge>
            </Card>
          </li>
        ))}
      </ul>

      {/* CTAs */}
      {vm.canAddMore ? (
        <div className="flex flex-col items-center gap-3">
          <Button asChild variant="default">
            <Link to={vm.addMoreHref}>Connect another business</Link>
          </Button>
          <Button asChild variant="ghost" className="text-muted-foreground hover:text-foreground">
            <Link to={vm.dashboardHref}>Go to dashboard</Link>
          </Button>
        </div>
      ) : (
        <Button asChild variant="default">
          <Link to={vm.dashboardHref}>Go to dashboard</Link>
        </Button>
      )}
    </div>
  );
}
