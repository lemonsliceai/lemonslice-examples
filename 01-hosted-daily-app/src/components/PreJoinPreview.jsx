import { Video } from "lucide-react";

import Button from "./Button";

const PREVIEW_SIZE_PX = 250;

/** Shown before a call: looping preview + "Start call". */
export default function PreJoinPreview({ placeholderVideo, onStartCall, notice }) {
  return (
    <div className="flex flex-col items-center gap-4">
      <div
        className="bg-muted overflow-hidden rounded-full"
        style={{ width: PREVIEW_SIZE_PX, height: PREVIEW_SIZE_PX }}
      >
        <video
          src={placeholderVideo}
          className="h-full w-full object-cover"
          playsInline
          autoPlay
          loop
          muted
        />
      </div>
      <Button onClick={onStartCall} className="h-9 px-4 py-2">
        <Video className="h-5 w-5" />
        Start call
      </Button>
      {notice ? (
        <p className="text-muted-foreground max-w-xs text-center text-sm">{notice}</p>
      ) : null}
    </div>
  );
}
