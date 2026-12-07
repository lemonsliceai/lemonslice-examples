"use client";

import { Button } from "@/components/ui/button";
import { VideoCameraIcon } from "@heroicons/react/16/solid";
import { cn } from "@/lib/utils";
import { PlaceholderMedia } from "@/components/agent-call/PlaceholderMedia";
import { PLACEHOLDER_VIDEO_URL } from "@/lib/constants";

const PREVIEW_SIZE_PX = 250;

/** Shown before we have a LiveKit token: looping preview, “Start call”, and why the last call ended. */
export function PreJoinPreview({
  onStartCall,
  starting = false,
  notice,
  className,
}: {
  onStartCall: () => void;
  starting?: boolean;
  notice?: string | null;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-4", className)}>
      <div
        className="relative overflow-hidden rounded-full bg-muted"
        style={{ width: PREVIEW_SIZE_PX, height: PREVIEW_SIZE_PX }}
      >
        <PlaceholderMedia url={PLACEHOLDER_VIDEO_URL} />
      </div>
      <Button onClick={onStartCall} disabled={starting} size="default" className="gap-2">
        <VideoCameraIcon className="w-5 h-5" />
        {starting ? "Starting…" : "Start call"}
      </Button>
      {notice ? (
        <p role="status" className="text-muted-foreground max-w-xs text-center text-sm">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
