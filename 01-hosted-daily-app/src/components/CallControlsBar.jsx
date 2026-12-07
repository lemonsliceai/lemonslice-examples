import { Mic, MicOff, PhoneOff } from "lucide-react";

import Button from "./Button";
import TextComposer from "./TextComposer";

/** Mic + text field + hang up, shown once the avatar is on screen. */
export default function CallControlsBar({
  message,
  onMessageChange,
  onSendMessage,
  micEnabled,
  onToggleMic,
  onHangUp,
}) {
  return (
    <div className="mx-auto flex w-[min(100%,600px)] min-w-0 items-center gap-2 self-stretch px-3">
      <Button
        variant={micEnabled ? "default" : "outline"}
        className="h-11 w-11 shrink-0 rounded-full"
        onClick={onToggleMic}
        title={micEnabled ? "Mute" : "Unmute"}
      >
        {micEnabled ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5 text-red-500" />}
      </Button>
      <div className="w-0 min-w-0 flex-1">
        <TextComposer value={message} onChange={onMessageChange} onSubmit={onSendMessage} />
      </div>
      <Button
        variant="destructive"
        className="h-11 w-11 shrink-0 rounded-full"
        onClick={onHangUp}
        title="Hang up"
      >
        <PhoneOff className="h-5 w-5" />
      </Button>
    </div>
  );
}
