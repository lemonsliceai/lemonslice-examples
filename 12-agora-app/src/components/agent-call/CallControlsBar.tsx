"use client";

import { Button } from "@/components/ui/button";
import { MicrophoneIcon, PhoneIcon } from "@heroicons/react/16/solid";
import MicrophoneSlashIcon from "@/components/MicrophoneSlashIcon";

/** Mute and hang up, shown once the avatar is on screen. */
export function CallControlsBar({
  micEnabled,
  micPending,
  onToggleMic,
  onHangUp,
}: {
  micEnabled: boolean;
  micPending: boolean;
  onToggleMic: () => void;
  onHangUp: () => void;
}) {
  return (
    <div className="flex items-center justify-center gap-3">
      <Button
        variant={micEnabled ? "default" : "outline"}
        size="icon"
        className="h-11 w-11 rounded-full"
        disabled={micPending}
        onClick={onToggleMic}
        title={micEnabled ? "Mute" : "Unmute"}
      >
        {micEnabled ? (
          <MicrophoneIcon className="w-5 h-5" />
        ) : (
          <MicrophoneSlashIcon className="w-5 h-5 text-red-500" />
        )}
      </Button>
      <Button
        onClick={onHangUp}
        variant="destructive"
        size="icon"
        className="h-11 w-11 rounded-full bg-red-500"
        title="Hang up"
      >
        <PhoneIcon className="w-5 h-5 rotate-[135deg] translate-y-0.5" />
      </Button>
    </div>
  );
}
