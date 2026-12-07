import { X } from "lucide-react";

import Button from "./Button";

/** Shown while ringing: a "Calling…" pill and a button to cancel the call. */
export default function RingingControls({ onCancel }) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="secondary" className="h-9 rounded-full px-5" disabled>
        Calling…
      </Button>
      <Button
        variant="outline"
        className="h-9 w-9 rounded-full"
        onClick={onCancel}
        title="Cancel call"
        aria-label="Cancel call"
      >
        <X className="h-5 w-5" />
      </Button>
    </div>
  );
}
