"use client";

import { XMarkIcon } from "@heroicons/react/16/solid";
import { Button } from "@/components/ui/button";

export function RingingControls({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Button size="default" disabled variant="secondary" className="h-11 rounded-full px-5">
        Calling…
      </Button>
      <Button
        onClick={onCancel}
        variant="outline"
        size="icon"
        className="h-11 w-11 rounded-full"
        title="Cancel call"
        aria-label="Cancel call"
      >
        <XMarkIcon className="w-5 h-5" />
      </Button>
    </div>
  );
}
