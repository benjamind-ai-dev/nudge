import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, SectionLabel } from "@/components/common/section";

interface DayOneChecklistProps {
  doneCount: number;
  /** False while the connection is down: the DISCONNECTED row below has Reconnect. */
  connected: boolean;
  connectedTitle: string;
  connectedDetail: string;
}

// Temporary links (owner, 2026-12-16): step 2 → Follow-ups until RD-11 adds the
// ready-made follow-ups; step 3 → the email preview until LR-02 adds a real test send.
const STEPS = [
  {
    tag: "STEP 2",
    title: "Pick how Nudge follows up",
    detail: "Choose or edit the follow-up Nudge sends to customers who are late",
    action: "Choose",
    to: "/sequences",
  },
  {
    tag: "STEP 3",
    title: "See what your customers will get",
    detail: "Preview the emails before Nudge sends them",
    action: "Preview",
    to: "/templates",
  },
];

export function DayOneChecklist({ doneCount, connected, connectedTitle, connectedDetail }: DayOneChecklistProps) {
  return (
    <section>
      <SectionLabel className="mb-2.5">Get set up · {doneCount} of 3 done</SectionLabel>
      <Panel highlight className="px-0 py-0">
        <ul>
          <li className="flex items-center gap-[15px] px-5 py-[15px]">
            <Badge variant={connected ? "info" : "problem"} className="w-[92px] flex-none justify-center">
              {connected ? "DONE" : "STEP 1"}
            </Badge>
            <div className="min-w-0 flex-1 text-[14.5px] text-muted-foreground">
              {connectedTitle}
              {connectedDetail && <div className="mt-0.5 text-[13px]">{connectedDetail}</div>}
            </div>
          </li>
          {STEPS.map((step) => (
            <li key={step.tag} className="flex flex-wrap items-center gap-x-[15px] gap-y-2 border-t px-5 py-[15px]">
              <Badge variant="neutral" className="w-[92px] flex-none justify-center">
                {step.tag}
              </Badge>
              <div className="min-w-0 flex-1 text-[14.5px]">
                {step.title}
                <div className="mt-0.5 text-[13px] text-muted-foreground">{step.detail}</div>
              </div>
              <Button size="sm" asChild>
                <Link to={step.to}>{step.action}</Link>
              </Button>
            </li>
          ))}
        </ul>
      </Panel>
      <p className="mt-3 text-sm text-muted-foreground">
        Once you're set up, anything that needs you shows up here. On most days it'll say "All caught up ✓".
      </p>
    </section>
  );
}
