import { DailyVideo } from "@daily-co/daily-react";

const COMPACT_SIZE_PX = 250;
const RIPPLES = [
  "border-foreground/45",
  "border-foreground/38 [animation-delay:500ms]",
  "border-foreground/30 [animation-delay:1000ms]",
  "border-foreground/22 [animation-delay:1500ms]",
];

/**
 * While ringing (`compact`), a pulsing circle over the placeholder video.
 * Once the avatar is ready, a large rounded 2:3 frame showing its video.
 */
export default function AgentVideoView({
  compact,
  width,
  height,
  placeholderVideoUrl,
  agentSessionId,
}) {
  const w = compact ? COMPACT_SIZE_PX : width;
  const h = compact ? COMPACT_SIZE_PX : height;

  return (
    <div className="relative flex items-center justify-center" style={{ width: w, height: h }}>
      {compact &&
        RIPPLES.map((cls) => (
          <span
            key={cls}
            aria-hidden
            className={`animate-ring-ripple pointer-events-none absolute inset-0 origin-center rounded-full border-[3px] ${cls}`}
          />
        ))}
      <div
        className={`bg-muted relative overflow-hidden ${
          compact ? "animate-ring-pulse z-[1] rounded-full will-change-transform" : "rounded-3xl"
        }`}
        style={{ width: w, height: h }}
      >
        <video
          src={placeholderVideoUrl}
          className="absolute inset-0 h-full w-full object-cover"
          playsInline
          autoPlay
          loop
          muted
        />
        {!compact && agentSessionId ? (
          <DailyVideo
            sessionId={agentSessionId}
            type="video"
            fit="cover"
            className="absolute inset-0 h-full w-full"
          />
        ) : null}
      </div>
    </div>
  );
}
