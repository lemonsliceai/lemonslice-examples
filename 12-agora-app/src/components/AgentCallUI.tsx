"use client";

/**
 * Agora voice-agent UI with a LemonSlice avatar.
 *
 * 1. **Pre-join** — "Start call" asks `/api/session` to start an Agora agent with a LemonSlice
 *    avatar in a new channel, then joins that channel.
 * 2. **Calling** — Rings until the avatar's first video frame renders. The user can cancel,
 *    and we give up after RINGING_TIMEOUT_MS.
 * 3. **Active** — Mic and hang-up. The call ends when the user hangs up, the avatar or agent
 *    leaves, or the connection drops. Ending a call stops the agent via `/api/session/stop`.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import type {
  ConnectionDisconnectedReason,
  ConnectionState,
  IAgoraRTCClient,
  IAgoraRTCRemoteUser,
  IMicrophoneAudioTrack,
  IRemoteAudioTrack,
  IRemoteVideoTrack,
} from "agora-rtc-sdk-ng";
import { XMarkIcon } from "@heroicons/react/16/solid";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AgentVideoView } from "@/components/agent-call/AgentVideoView";
import { CallControlsBar } from "@/components/agent-call/CallControlsBar";
import { PreJoinPreview } from "@/components/agent-call/PreJoinPreview";

const WIDGET_ASPECT_RATIO = 2 / 3;
const DEFAULT_PLACEHOLDER_VIDEO = "/welcome.mp4";
/** Give up ringing after this long. */
const RINGING_TIMEOUT_MS = 60_000;

/** What `/api/session` returns (see src/lib/agora-agent.ts). */
type CallSession = {
  appId: string;
  channel: string;
  uid: number;
  token: string;
  agentUid: number;
  avatarUid: number;
  agentId: string;
};

// agora-rtc-sdk-ng touches `window` on import, so load it in the browser only.
async function loadAgora() {
  const { default: AgoraRTC } = await import("agora-rtc-sdk-ng");
  AgoraRTC.setLogLevel(2); // warnings and errors
  return AgoraRTC;
}

/** Stops the agent, retrying once. If both tries fail, Agora stops it after its idle timeout. */
async function stopAgent(session: CallSession, attempt = 1): Promise<void> {
  try {
    const res = await fetch("/api/session/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId: session.agentId, channel: session.channel }),
      keepalive: true,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    if (attempt < 2) return stopAgent(session, attempt + 1);
    console.error("Couldn't stop the agent:", e);
  }
}

function useRingtone(ringing: boolean) {
  useEffect(() => {
    if (!ringing) return;
    const audio = new Audio("/sounds/ring.m4a");
    audio.volume = 0.5;
    const play = () => {
      audio.currentTime = 0;
      void audio.play().catch(() => {});
    };
    play();
    const id = setInterval(play, 2000);
    return () => {
      clearInterval(id);
      audio.pause();
    };
  }, [ringing]);
}

/** In-channel UI. `onEnd(notice?)` leaves the channel and shows `notice` on the pre-join screen. */
function ActiveCallPanel({
  session,
  activeWidth,
  activeHeight,
  placeholderVideoUrl,
  onEnd,
}: {
  session: CallSession;
  activeWidth: number;
  activeHeight: number;
  placeholderVideoUrl?: string | null;
  onEnd: (notice?: string) => void;
}) {
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const micRef = useRef<IMicrophoneAudioTrack | null>(null);
  const avatarAudioRef = useRef<IRemoteAudioTrack | null>(null);
  // Set when the browser blocks the avatar's audio until the user taps (e.g. iOS Safari).
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [avatarVideo, setAvatarVideo] = useState<IRemoteVideoTrack | null>(null);
  const [avatarReady, setAvatarReady] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  // Pending until the mic is published.
  const [micPending, setMicPending] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let client: IAgoraRTCClient | null = null;

    // Only the avatar's media is played: it publishes the agent's voice, lip-synced with its video.
    const onUserPublished = async (user: IAgoraRTCRemoteUser, mediaType: "audio" | "video" | "datachannel") => {
      if (user.uid !== session.avatarUid || !client || mediaType === "datachannel") return;
      await client.subscribe(user, mediaType);
      if (mediaType === "audio") {
        avatarAudioRef.current = user.audioTrack ?? null;
        user.audioTrack?.play();
      } else if (user.videoTrack) {
        user.videoTrack.on("first-frame-decoded", () => setAvatarReady(true));
        setAvatarVideo(user.videoTrack);
      }
    };
    const onUserLeft = (user: IAgoraRTCRemoteUser) => {
      if (user.uid === session.avatarUid) onEnd("The avatar left the call.");
      else if (user.uid === session.agentUid) onEnd("The agent left the call.");
    };
    const onConnectionStateChange = (
      state: ConnectionState,
      _prev: ConnectionState,
      reason?: ConnectionDisconnectedReason,
    ) => {
      // We leave ourselves when a call ends; anything else is unexpected.
      if (state === "DISCONNECTED" && reason && String(reason) !== "LEAVE") {
        onEnd(`Disconnected from the call (${reason}).`);
      }
    };

    (async () => {
      const AgoraRTC = await loadAgora();
      if (cancelled) return;
      AgoraRTC.onAutoplayFailed = () => setSoundBlocked(true);
      client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });
      clientRef.current = client;
      client.on("user-published", (user, mediaType) => {
        onUserPublished(user, mediaType).catch((e) => console.error("Couldn't subscribe to the avatar:", e));
      });
      client.on("user-left", onUserLeft);
      client.on("connection-state-change", onConnectionStateChange);
      await client.join(session.appId, session.channel, session.token, session.uid);
    })().catch((e) => {
      if (!cancelled) onEnd(`Couldn't join the call: ${e instanceof Error ? e.message : String(e)}`);
    });

    return () => {
      cancelled = true;
      void loadAgora().then((AgoraRTC) => {
        AgoraRTC.onAutoplayFailed = undefined;
      });
      avatarAudioRef.current = null;
      micRef.current?.close();
      micRef.current = null;
      clientRef.current = null;
      if (client) {
        client.removeAllListeners();
        void client.leave();
      }
    };
  }, [session, onEnd]);

  useRingtone(!avatarReady);

  useEffect(() => {
    if (avatarReady) return;
    const id = setTimeout(() => onEnd("The avatar didn't start in time. Please try again."), RINGING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [avatarReady, onEnd]);

  // Open the mic only once the avatar is on screen, so nothing is said to an empty call.
  useEffect(() => {
    if (!avatarReady) return;
    let cancelled = false;
    (async () => {
      const AgoraRTC = await loadAgora();
      const mic = await AgoraRTC.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true });
      if (cancelled || !clientRef.current) {
        mic.close();
        return;
      }
      micRef.current = mic;
      await clientRef.current.publish(mic);
      setMicEnabled(true);
    })()
      .catch((e) => {
        console.error(e);
        if (!cancelled) onEnd("This demo needs your microphone. Allow access and try again.");
      })
      .finally(() => setMicPending(false));
    return () => {
      cancelled = true;
    };
  }, [avatarReady, onEnd]);

  const toggleMic = useCallback(async () => {
    const mic = micRef.current;
    if (!mic) return;
    setMicPending(true);
    try {
      await mic.setMuted(micEnabled);
      setMicEnabled(!micEnabled);
    } finally {
      setMicPending(false);
    }
  }, [micEnabled]);

  return (
    <div className="w-full flex flex-col items-center gap-4">
      <AgentVideoView
        compact={!avatarReady}
        width={activeWidth}
        height={activeHeight}
        placeholderVideoUrl={placeholderVideoUrl}
        agentVideoTrack={avatarVideo}
        showVideo={avatarReady}
      />

      {soundBlocked ? (
        <Button
          variant="secondary"
          className="rounded-full px-5"
          onClick={() => {
            avatarAudioRef.current?.play();
            setSoundBlocked(false);
          }}
        >
          Tap to turn on sound
        </Button>
      ) : null}

      {avatarReady ? (
        <CallControlsBar
          micEnabled={micEnabled}
          micPending={micPending}
          onToggleMic={() => void toggleMic()}
          onHangUp={() => onEnd()}
        />
      ) : (
        <div className="flex items-center gap-2">
          <Button disabled variant="secondary" className="rounded-full px-5">
            Calling…
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-full"
            onClick={() => onEnd()}
            title="Cancel call"
            aria-label="Cancel call"
          >
            <XMarkIcon className="w-5 h-5" />
          </Button>
        </div>
      )}
    </div>
  );
}

export interface AgentCallUIProps {
  placeholderVideoUrl?: string | null;
  className?: string;
}

export default function AgentCallUI({ placeholderVideoUrl, className }: AgentCallUIProps) {
  const [session, setSession] = useState<CallSession | null>(null);
  const sessionRef = useRef<CallSession | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSize, setActiveSize] = useState({ width: 320, height: 480 });

  useEffect(() => {
    const calc = () => {
      const headerHeight = 24;
      const bottomPadding = window.innerWidth < 640 ? 140 : 72;
      const sidePadding = 32;
      const maxHeight = Math.floor(
        Math.min(
          (window.innerHeight - headerHeight - bottomPadding) * 0.96,
          (window.innerWidth - sidePadding) / WIDGET_ASPECT_RATIO,
        ),
      );
      setActiveSize({ width: Math.floor(maxHeight * WIDGET_ASPECT_RATIO), height: maxHeight });
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, []);

  // Stop the agent if the tab closes mid-call; otherwise it runs until its idle timeout.
  useEffect(() => {
    const onPageHide = () => {
      const current = sessionRef.current;
      if (!current) return;
      navigator.sendBeacon(
        "/api/session/stop",
        new Blob([JSON.stringify({ agentId: current.agentId, channel: current.channel })], {
          type: "application/json",
        }),
      );
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  const handleStartCall = useCallback(async () => {
    // One call at a time: a second click would start a second agent and avatar.
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/session", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as Partial<CallSession> & { error?: string };
      if (!res.ok || !data.agentId) {
        throw new Error(data.error ?? `Couldn't start the call (${res.status})`);
      }
      sessionRef.current = data as CallSession;
      setSession(data as CallSession);
    } catch (e) {
      console.error(e);
      setNotice(e instanceof Error ? e.message : "Couldn't start the call.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, []);

  // Several things can end a call at once (e.g. the avatar and then the agent leaving).
  // Stop the agent once and keep the first reason.
  const endCall = useCallback((reason?: string) => {
    const current = sessionRef.current;
    if (current) {
      sessionRef.current = null;
      void stopAgent(current);
    }
    setSession(null);
    if (reason) setNotice((prev) => prev ?? reason);
  }, []);

  const placeholderVideo = placeholderVideoUrl ?? DEFAULT_PLACEHOLDER_VIDEO;

  if (!session) {
    return (
      <PreJoinPreview
        placeholderVideo={placeholderVideo}
        onStartCall={handleStartCall}
        starting={starting}
        notice={notice}
        className={className}
      />
    );
  }

  return (
    <div className={cn("flex flex-col items-stretch w-full", className)}>
      <ActiveCallPanel
        session={session}
        activeWidth={activeSize.width}
        activeHeight={activeSize.height}
        placeholderVideoUrl={placeholderVideo}
        onEnd={endCall}
      />
    </div>
  );
}
