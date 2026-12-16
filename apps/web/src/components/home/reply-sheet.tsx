import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ReplySheetProps {
  isOpen: boolean;
  title: string;
  meta: string;
  text: string;
  stoppedNote: string;
  /** "Reply by email" link; null hides the button. */
  mailto: string | null;
  /** Shown above the buttons: a newer reply came in, or saving failed. */
  note: string | null;
  isSaving: boolean;
  onClose: () => void;
  onMarkHandled: () => void;
}

export function ReplySheet({
  isOpen,
  title,
  meta,
  text,
  stoppedNote,
  mailto,
  note,
  isSaving,
  onClose,
  onMarkHandled,
}: ReplySheetProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-normal">{title}</DialogTitle>
          <DialogDescription className="font-mono text-[12.5px]">{meta}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto rounded-md border bg-field px-4 py-3 text-[14.5px] leading-relaxed whitespace-pre-wrap">
          {text || "The reply had no text."}
        </div>
        <p className="text-[13px] text-muted-foreground">{stoppedNote}</p>
        {note && (
          <p role="status" className="text-sm text-tag-problem">
            {note}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {mailto && (
            <Button variant="outline" asChild>
              <a href={mailto}>Reply by email</a>
            </Button>
          )}
          <Button variant="solid" disabled={isSaving} onClick={onMarkHandled}>
            {isSaving ? "Saving…" : "Mark handled"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
