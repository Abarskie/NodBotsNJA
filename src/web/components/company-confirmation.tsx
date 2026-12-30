import { useRef, useState } from 'react';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';

export function useCompanyConfirmation() {
  const [question, setQuestion] = useState('');
  const pending = useRef<((value: boolean) => void) | null>(null);
  function finish(value: boolean) {
    pending.current?.(value);
    pending.current = null;
    setQuestion('');
  }
  function ask(value: string) {
    pending.current?.(false);
    setQuestion(value);
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
    });
  }
  const dialog = (
    <Dialog
      open={Boolean(question)}
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{question}</DialogTitle>
        <div className="company-note-actions">
          <Button variant="ghost" onClick={() => finish(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => finish(true)}>
            Confirm
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return { ask, dialog };
}
