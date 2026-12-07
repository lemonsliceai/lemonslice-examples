"use client";

/**
 * LiveKit voice-agent UI.
 *
 * 1. **Pre-join** — "Start call" asks `/api/token` for a token. The token dispatches the agent to a new room.
 * 2. **Calling** — In the room, ringing until `LiveKitAvatarReadyWatcher` reports the avatar's first video frame.
 *    The user can cancel. If nothing arrives within RINGING_TIMEOUT_MS, we give up.
 * 3. **Active** — Full controls. The call ends when the user hangs up, the avatar or agent leaves,
 *    the agent reports a failure on `lemonslice/message`, or the connection drops.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useTrackToggle,
  useRoomContext,
  useRemoteParticipants,
  useTracks,
} from "@livekit/components-react";
import { LiveKitAvatarReadyWatcher } from "@lemonsliceai/avatar/livekit-react";
import {
  DisconnectReason,
  RoomEvent,
  Track,
  isVideoTrack,
  supportsVP9,
  type Participant,
  type RemoteParticipant,
  type TranscriptionSegment,
} from "livekit-client";
import { XMarkIcon } from "@heroicons/react/16/solid";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AgentVideoView } from "@/components/agent-call/AgentVideoView";
import { CallControlsBar } from "@/components/agent-call/CallControlsBar";
import { PreJoinPreview } from "@/components/agent-call/PreJoinPreview";

const WIDGET_ASPECT_RATIO = 2 / 3;
const DEFAULT_PLACEHOLDER_VIDEO = "/welcome.mp4";

/** Identity the LemonSlice avatar joins with (the plugin's default). */
const AVATAR_IDENTITY = "lemonslice-avatar-agent";
/** Text stream topic the agent reads typed messages from. */
const TOPIC_CHAT = "lk.chat";
/** Data topic the agent uses to report failures (see agent/src/agent.py). */
const TOPIC_LEMONSLICE_MESSAGE = "lemonslice/message";
/** Give up ringing after this long. The agent reports its own startup failures sooner. */
const RINGING_TIMEOUT_MS = 60_000;

/** The agent worker: an agent participant that isn't the avatar. */
function isAgentWorker(p: Participant) {
  return p.isAgent && p.identity !== AVATAR_IDENTITY;
}

function useAvatarVideo() {
  const tracks = useTracks([Track.Source.Camera]);
  const raw = tracks.find((t) => t.participant.identity === AVATAR_IDENTITY)?.publication?.track;
  return raw && isVideoTrack(raw) ? raw : null;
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

/**
 * In-room UI. `onEnd(notice?)` leaves the room and shows `notice` on the pre-join screen.
 */
function ActiveCallPanel({
  activeWidth,
  activeHeight,
  placeholderVideoUrl,
  onEnd,
}: {
  activeWidth: number;
  activeHeight: number;
  placeholderVideoUrl?: string | null;
  onEnd: (notice?: string) => void;
}) {
  const room = useRoomContext();
  const remoteParticipants = useRemoteParticipants();
  const avatarVideo = useAvatarVideo();
  const [readySignal, setReadySignal] = useState(false);
  // The watcher can also fire on a timed fallback, so wait for the video track too.
  const avatarReady = readySignal && avatarVideo !== null;

  // Keep the mic off while ringing, so nothing is said to an empty room.
  useEffect(() => {
    room.localParticipant.setMicrophoneEnabled(avatarReady)
      .catch((e) => console.warn("Microphone unavailable; typed messages still work.", e));
  }, [room, avatarReady]);

  useRingtone(!avatarReady);

  useEffect(() => {
    if (avatarReady) return;
    const id = setTimeout(() => {
      const agentJoined = [...room.remoteParticipants.values()].some(isAgentWorker);
      onEnd(
        agentJoined
          ? "The avatar didn't start in time. Please try again."
          : "No agent joined the room. Is the agent running (npm run dev:agent)?",
      );
    }, RINGING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [room, avatarReady, onEnd]);

  useEffect(() => {
    const onParticipantDisconnected = (p: RemoteParticipant) => {
      if (p.identity === AVATAR_IDENTITY) onEnd("The avatar left the call.");
      else if (isAgentWorker(p)) onEnd("The agent left the call.");
    };
    const onData = (
      payload: Uint8Array,
      _p?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== TOPIC_LEMONSLICE_MESSAGE) return;
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload)) as { type?: string; message?: string };
        if (msg.type === "startup_failure" || msg.type === "pipeline_error") {
          onEnd(msg.message ?? "The agent hit an error. Please try again.");
        }
      } catch (e) {
        console.error("Bad message on", TOPIC_LEMONSLICE_MESSAGE, e);
      }
    };
    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, onEnd]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((text: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage(text);
    toastTimeoutRef.current = setTimeout(() => setToastMessage(null), 3000);
  }, []);

  // Caption what the user said, from final transcripts only.
  useEffect(() => {
    const handler = (segments: TranscriptionSegment[], participant?: Participant) => {
      if (participant?.identity !== room.localParticipant.identity) return;
      const text = segments
        .filter((s) => s.final)
        .map((s) => s.text)
        .join(" ")
        .trim();
      if (text) showToast(text);
    };
    room.on(RoomEvent.TranscriptionReceived, handler);
    return () => {
      room.off(RoomEvent.TranscriptionReceived, handler);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, [room, showToast]);

  const { toggle: toggleMic, enabled: micEnabled, pending: micPending } = useTrackToggle({
    source: Track.Source.Microphone,
  });

  const [message, setMessage] = useState("");
  const agentIdentity = remoteParticipants.find(isAgentWorker)?.identity;

  const handleSendMessage = useCallback(async () => {
    const text = message.trim();
    if (!text || !agentIdentity) return;
    setMessage("");
    showToast(text);
    try {
      await room.localParticipant.sendText(text, { topic: TOPIC_CHAT, destinationIdentities: [agentIdentity] });
    } catch (e) {
      console.error("Send message failed:", e);
      showToast("Couldn't send your message. Please try again.");
      // Put it back for a retry, unless the user has started typing something else.
      setMessage((draft) => draft || text);
    }
  }, [message, room, agentIdentity, showToast]);

  return (
    <div className="w-full flex flex-col items-center gap-4">
      <div className="relative flex flex-col items-center">
        <AgentVideoView
          compact={!avatarReady}
          width={activeWidth}
          height={activeHeight}
          placeholderVideoUrl={placeholderVideoUrl}
          agentVideoTrack={avatarReady ? avatarVideo : null}
        />
        {toastMessage ? (
          <div className="absolute left-2 right-2 flex justify-center z-10" style={{ bottom: 16 }}>
            <div className="mx-auto bg-black/20 backdrop-blur-xl text-white rounded-2xl px-3 py-2 text-sm text-center max-w-[90%] overflow-hidden">
              <div className="line-clamp-4">{toastMessage}</div>
            </div>
          </div>
        ) : null}
      </div>

      {avatarReady ? (
        <CallControlsBar
          message={message}
          onMessageChange={setMessage}
          onSendMessage={() => void handleSendMessage()}
          micEnabled={micEnabled}
          micPending={micPending}
          onToggleMic={() => toggleMic()}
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

      <LiveKitAvatarReadyWatcher onReady={() => setReadySignal(true)} />
      <RoomAudioRenderer />
    </div>
  );
}

export interface AgentCallUIProps {
  customActiveWidth?: number;
  customActiveHeight?: number;
  placeholderVideoUrl?: string | null;
  className?: string;
}

export default function AgentCallUI({
  customActiveWidth,
  customActiveHeight,
  placeholderVideoUrl,
  className,
}: AgentCallUIProps) {
  const [connection, setConnection] = useState<{ token: string; serverUrl: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  // Cleared when a call ends, so the error from leaving a room mid-connect is ignored.
  const inCallRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSize, setActiveSize] = useState({
    width: customActiveWidth ?? 320,
    height: customActiveHeight ?? 480,
  });

  const activeWidth = customActiveWidth ?? activeSize.width;
  const activeHeight = customActiveHeight ?? activeSize.height;

  useEffect(() => {
    if (customActiveWidth !== undefined && customActiveHeight !== undefined) return;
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
  }, [customActiveWidth, customActiveHeight]);

  const handleStartCall = useCallback(async () => {
    // One call at a time: a second click would dispatch a second agent and avatar.
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The agent picks the avatar's video codec from this (see agent/src/agent.py).
        body: JSON.stringify({ supports_vp9: supportsVP9() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        serverUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.token || !data.serverUrl) {
        throw new Error(data.error ?? `Token request failed (${res.status})`);
      }
      inCallRef.current = true;
      setConnection({ token: data.token, serverUrl: data.serverUrl });
    } catch (e) {
      console.error(e);
      setNotice(e instanceof Error ? e.message : "Could not start the call.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, []);

  // Several things can end a call at once (e.g. a failure message, then the agent leaving).
  // Keep the first reason.
  const endCall = useCallback((reason?: string) => {
    inCallRef.current = false;
    setConnection(null);
    if (reason) setNotice((prev) => prev ?? reason);
  }, []);

  const handleDisconnected = useCallback(
    (reason?: DisconnectReason) => {
      // We disconnect ourselves when a call ends; anything else is unexpected.
      if (reason === DisconnectReason.CLIENT_INITIATED) return;
      endCall(`Disconnected from the room (${reason != null ? DisconnectReason[reason] : "unknown reason"}).`);
    },
    [endCall],
  );

  const handleError = useCallback(
    (e: Error) => {
      if (inCallRef.current) endCall(`Connection error: ${e.message}`);
    },
    [endCall],
  );

  const placeholderVideo = placeholderVideoUrl ?? DEFAULT_PLACEHOLDER_VIDEO;

  if (!connection) {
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
      <LiveKitRoom
        token={connection.token}
        serverUrl={connection.serverUrl}
        connect
        audio={false}
        video={false}
        onDisconnected={handleDisconnected}
        onError={handleError}
        style={{ height: "100%" }}
      >
        <ActiveCallPanel
          activeWidth={activeWidth}
          activeHeight={activeHeight}
          placeholderVideoUrl={placeholderVideo}
          onEnd={endCall}
        />
      </LiveKitRoom>
    </div>
  );
}
