"use client";

import { XMarkIcon } from "@heroicons/react/16/solid";
import { AgentVideoView } from "@/components/agent-call/AgentVideoView";
import { Button } from "@/components/ui/button";

/**
 * Shown from the moment the call starts until the avatar publishes video, both
 * before the LiveKit token exists and after the browser has joined the room.
 */
export function RingingView({
  placeholderVideo,
  onCancel,
}: {
  placeholderVideo: string | null;
  onCancel: () => void;
}) {
  return (
    <div className="flex w-full flex-col items-center gap-4">
      <AgentVideoView compact placeholderVideoUrl={placeholderVideo} agentVideoTrack={null} />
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
          <XMarkIcon className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}
