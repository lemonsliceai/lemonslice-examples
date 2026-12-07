"use client";

import { useEffect, useRef } from "react";
import type { IRemoteVideoTrack } from "agora-rtc-sdk-ng";
import { cn } from "@/lib/utils";

const COMPACT_SIZE_PX = 250;

type AgentVideoViewProps = {
  /** When true, the frame is a small ringing circle; when false, a large rounded rectangle. */
  compact: boolean;
  width: number;
  height: number;
  placeholderVideoUrl?: string | null;
  /** The avatar's video. It plays as soon as it arrives, hidden until `showVideo`. */
  agentVideoTrack: IRemoteVideoTrack | null;
  showVideo: boolean;
  className?: string;
};

export function AgentVideoView({
  compact,
  width,
  height,
  placeholderVideoUrl,
  agentVideoTrack,
  showVideo,
  className,
}: AgentVideoViewProps) {
  const playerRef = useRef<HTMLDivElement>(null);

  // Agora only decodes (and reports the first frame of) a track that is playing,
  // so play it while ringing and reveal it once it has rendered.
  useEffect(() => {
    const el = playerRef.current;
    if (!el || !agentVideoTrack) return;
    agentVideoTrack.play(el, { fit: "cover" });
    return () => agentVideoTrack.stop();
  }, [agentVideoTrack]);

  const size = compact ? COMPACT_SIZE_PX : undefined;

  return (
    <div
      className={cn("relative flex items-center justify-center", compact && "overflow-visible", className)}
      style={{ width: size ?? width, height: size ?? height }}
    >
      {compact ? (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border-[3px] border-foreground/45 origin-center animate-ring-ripple"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border-[3px] border-foreground/38 origin-center animate-ring-ripple [animation-delay:500ms]"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border-[3px] border-foreground/30 origin-center animate-ring-ripple [animation-delay:1000ms]"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border-[3px] border-foreground/22 origin-center animate-ring-ripple [animation-delay:1500ms]"
          />
        </>
      ) : null}
      <div
        className={cn(
          "relative overflow-hidden bg-muted flex items-center justify-center",
          compact ? "rounded-full" : "rounded-3xl",
          compact && "z-[1] origin-center animate-ring-pulse will-change-transform",
        )}
        style={{ width: size ?? width, height: size ?? height }}
      >
        {placeholderVideoUrl ? (
          <video
            src={placeholderVideoUrl}
            className="absolute inset-0 w-full h-full object-cover"
            playsInline
            autoPlay
            loop
            muted
          />
        ) : null}
        <div
          ref={playerRef}
          className={cn("absolute inset-0 transition-opacity", showVideo ? "opacity-100" : "opacity-0")}
        />
      </div>
    </div>
  );
}
