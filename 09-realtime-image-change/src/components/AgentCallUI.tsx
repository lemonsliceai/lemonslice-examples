"use client";

/**
 * LiveKit voice-agent UI with realtime LemonSlice image updates.
 *
 * 1. **Pre-join** — "Start call" asks `/api/token` for a token. The token dispatches the agent to a new room.
 * 2. **Calling** — In the room, ringing until `LiveKitAvatarReadyWatcher` reports the avatar's first video frame.
 *    The user can cancel. If nothing arrives within RINGING_TIMEOUT_MS, we give up.
 * 3. **Active** — Full controls; the image panel can send a URL, an upload, or a Nano Banana edit.
 *    The call ends when the user hangs up, the avatar or agent leaves, the agent reports a failure
 *    on `lemonslice/message`, or the connection drops.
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
  ConnectionState,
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
import { ImageChangePanel } from "@/components/ImageChangePanel";
import {
  AGENT_EVENTS_TOPIC,
  IMAGE_CHANGE_TIMEOUT_MS,
  IMAGE_EDIT_TIMEOUT_MS,
  LEMONSLICE_RPC_TOPIC,
  appendImageChangeLog,
  publishImageEditCommand,
  publishSetImageCommand,
  type ImageChangeState,
} from "@/lib/agent-messages";

const WIDGET_ASPECT_RATIO = 2 / 3;
const TOPIC_CHAT = "lk.chat";
const DEFAULT_PLACEHOLDER_VIDEO = "/welcome.mp4";
/** Identity the LemonSlice avatar joins with (the plugin's default). */
const AVATAR_IDENTITY = "lemonslice-avatar-agent";
/** Data topic the agent uses to report failures (see agent/src/agent.py). */
const TOPIC_LEMONSLICE_MESSAGE = "lemonslice/message";
/** Give up ringing after this long. The agent reports its own startup failures sooner. */
const RINGING_TIMEOUT_MS = 60_000;
const BASE_IMAGE_URL =
  "https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/public/hero_agents/jess2/base.png";

const INITIAL_IMAGE_STATE: ImageChangeState = {
  phase: "idle",
  currentImageUrl: BASE_IMAGE_URL,
  events: [],
};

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

function ActiveCallPanel({
  activeWidth,
  activeHeight,
  placeholderVideoUrl,
  imageState,
  setImageState,
  onEnd,
}: {
  activeWidth: number;
  activeHeight: number;
  placeholderVideoUrl?: string | null;
  imageState: ImageChangeState;
  setImageState: React.Dispatch<React.SetStateAction<ImageChangeState>>;
  /** Leaves the room and shows `notice` on the pre-join screen. */
  onEnd: (notice?: string) => void;
}) {
  const room = useRoomContext();
  const remoteParticipants = useRemoteParticipants();
  const videoTrack = useAvatarVideo();

  const [avatarJoined, setAvatarJoined] = useState(false);
  const compactLayout = !avatarJoined;

  const handleAvatarReady = useCallback(() => {
    setAvatarJoined(true);
  }, []);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearWatchdogs = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    if (editWatchdogRef.current) {
      clearTimeout(editWatchdogRef.current);
      editWatchdogRef.current = null;
    }
  }, []);

  const armImageChangeWatchdog = useCallback(() => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      setImageState((s) =>
        appendImageChangeLog(
          { ...s, phase: "idle" },
          "image_change_error",
          "Timed out waiting for image_change_complete",
        ),
      );
    }, IMAGE_CHANGE_TIMEOUT_MS);
  }, [setImageState]);

  // Keep the mic off while ringing, so nothing is said to an empty room.
  useEffect(() => {
    room.localParticipant.setMicrophoneEnabled(avatarJoined)
      .catch((e) => console.warn("Microphone unavailable; typed messages still work.", e));
  }, [room, avatarJoined]);

  useRingtone(compactLayout);

  useEffect(() => {
    if (avatarJoined) return;
    const id = setTimeout(() => {
      const agentJoined = [...room.remoteParticipants.values()].some(isAgentWorker);
      onEnd(
        agentJoined
          ? "The avatar didn't start in time. Please try again."
          : "No agent joined the room. Is the agent running (npm run dev:agent)?",
      );
    }, RINGING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [room, avatarJoined, onEnd]);

  const [message, setMessage] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const agentIdentity = remoteParticipants.find(isAgentWorker)?.identity ?? null;

  const showToast = useCallback((text: string, duration = 3000) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage(text);
    setToastVisible(true);
    toastTimeoutRef.current = setTimeout(() => {
      setToastVisible(false);
      setToastMessage("");
      toastTimeoutRef.current = null;
    }, duration);
  }, []);

  useEffect(() => {
    // Caption what the user said, from final transcripts only.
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

  useEffect(() => {
    const onParticipantDisconnected = (p: RemoteParticipant) => {
      if (p.identity === AVATAR_IDENTITY) onEnd("The avatar left the call.");
      else if (isAgentWorker(p)) onEnd("The agent left the call.");
    };

    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
    };
  }, [room, onEnd]);

  // Listen for agent/events + lemonslice image_change_*.
  useEffect(() => {
    const handler = (
      payload: Uint8Array,
      _participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      let data: {
        type?: string;
        image_url?: string;
        request_id?: string;
        message?: string;
      };
      try {
        data = JSON.parse(new TextDecoder().decode(payload)) as typeof data;
      } catch {
        return;
      }
      if (!data || typeof data !== "object" || !data.type) return;

      if (topic === TOPIC_LEMONSLICE_MESSAGE) {
        if (data.type === "startup_failure" || data.type === "pipeline_error") {
          onEnd(data.message ?? "The agent hit an error. Please try again.");
        }
        return;
      }

      if (topic === LEMONSLICE_RPC_TOPIC) {
        if (data.type === "image_change_complete") {
          clearWatchdogs();
          setImageState((s) =>
            appendImageChangeLog({ ...s, phase: "idle" }, "image_change_complete"),
          );
          return;
        }
        if (data.type === "image_change_error") {
          clearWatchdogs();
          const msg = data.message ?? "Image change failed";
          showToast(msg);
          setImageState((s) =>
            appendImageChangeLog({ ...s, phase: "idle" }, "image_change_error", msg),
          );
        }
        return;
      }

      if (topic !== AGENT_EVENTS_TOPIC) return;

      if (data.type === "tool_call") {
        setImageState((s) =>
          appendImageChangeLog(s, "tool_call", data.message),
        );
        return;
      }

      if (data.type === "fal_edit_started" || data.type === "fal_edit_complete") {
        const kind = data.type;
        setImageState((s) =>
          appendImageChangeLog(s, kind, data.message ?? data.image_url),
        );
        return;
      }

      if (data.type === "image_accepted") {
        if (editWatchdogRef.current) {
          clearTimeout(editWatchdogRef.current);
          editWatchdogRef.current = null;
        }
        armImageChangeWatchdog();
        setImageState((s) =>
          appendImageChangeLog(
            {
              ...s,
              currentImageUrl: data.image_url ?? s.currentImageUrl,
            },
            "image_accepted",
            data.message ?? data.image_url,
          ),
        );
        return;
      }

      if (data.type === "image_update_failed") {
        clearWatchdogs();
        const msg = data.message ?? "Image update failed";
        showToast(msg);
        setImageState((s) =>
          appendImageChangeLog({ ...s, phase: "idle" }, "image_update_failed", msg),
        );
      }
    };

    room.on(RoomEvent.DataReceived, handler);
    return () => {
      room.off(RoomEvent.DataReceived, handler);
      clearWatchdogs();
    };
  }, [room, setImageState, armImageChangeWatchdog, clearWatchdogs, showToast, onEnd]);

  const { toggle: toggleMic, enabled: micEnabled, pending: micPending } = useTrackToggle({
    source: Track.Source.Microphone,
  });

  const handleSendMessage = useCallback(() => {
    const text = message.trim();
    if (!text) return;
    if (!agentIdentity) {
      console.warn("No agent in room, cannot send message");
      return;
    }
    setMessage("");
    showToast(text);
    room.localParticipant
      .sendText(text, {
        topic: TOPIC_CHAT,
        destinationIdentities: [agentIdentity],
      })
      .catch((e) => console.error("Send message failed:", e));
  }, [message, room, agentIdentity, showToast]);

  const handleApplyUrl = useCallback(
    async (url: string) => {
      if (room.state !== ConnectionState.Connected) return;
      clearWatchdogs();
      try {
        await publishSetImageCommand(room.localParticipant, {
          type: "set_image",
          image_url: url,
        });
        armImageChangeWatchdog();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to publish set_image";
        showToast(msg);
        setImageState((s) =>
          appendImageChangeLog(s, "image_update_failed", msg),
        );
      }
    },
    [room, setImageState, armImageChangeWatchdog, clearWatchdogs, showToast],
  );

  const handleApplyUpload = useCallback(
    async (imageBase64: string) => {
      if (room.state !== ConnectionState.Connected) return;
      clearWatchdogs();
      try {
        await publishSetImageCommand(room.localParticipant, {
          type: "set_image",
          image_base64: imageBase64,
        });
        armImageChangeWatchdog();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to publish uploaded image";
        showToast(msg);
        setImageState((s) =>
          appendImageChangeLog(s, "image_update_failed", msg),
        );
      }
    },
    [room, setImageState, armImageChangeWatchdog, clearWatchdogs, showToast],
  );

  const handleGenerateEdit = useCallback(
    async (prompt: string) => {
      if (room.state !== ConnectionState.Connected) return;
      clearWatchdogs();
      const requestId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `edit-${Date.now()}`;
      setImageState((s) => ({ ...s, phase: "editing" }));
      editWatchdogRef.current = setTimeout(() => {
        setImageState((s) =>
          appendImageChangeLog(
            { ...s, phase: "idle" },
            "image_update_failed",
            "Timed out waiting for image_accepted",
          ),
        );
      }, IMAGE_EDIT_TIMEOUT_MS);
      try {
        await publishImageEditCommand(room.localParticipant, {
          type: "image_edit",
          request_id: requestId,
          prompt,
          source_image_url: imageState.currentImageUrl ?? undefined,
        });
      } catch (e) {
        clearWatchdogs();
        const msg = e instanceof Error ? e.message : "Failed to publish edit";
        showToast(msg);
        setImageState((s) =>
          appendImageChangeLog({ ...s, phase: "idle" }, "image_update_failed", msg),
        );
      }
    },
    [room, imageState.currentImageUrl, setImageState, clearWatchdogs, showToast],
  );

  // Iridescent ring for Fal edit until LemonSlice image_change_complete / error.
  const transitioning = imageState.phase === "editing";

  return (
    <div className="flex min-h-screen w-full flex-1 flex-col lg:h-screen lg:min-h-0 lg:flex-row lg:overflow-hidden">
      {/* Left half: call UI stays centered in this pane as the window resizes */}
      <div className="flex min-h-[50vh] w-full flex-1 flex-col items-center justify-center p-4 lg:h-full lg:min-h-0 lg:w-1/2 lg:flex-none">
        <div
          className="flex w-full max-w-full flex-col items-center justify-center gap-4"
          style={{ width: Math.max(activeWidth, 250) }}
        >
          <div className="relative flex flex-col items-center">
            {/* Attach the LiveKit track only after LiveKitAvatarReadyWatcher
                reports first-frame readiness — attaching early shows an empty gray circle. */}
            <AgentVideoView
              compact={compactLayout}
              width={activeWidth}
              height={activeHeight}
              placeholderVideoUrl={placeholderVideoUrl}
              agentVideoTrack={compactLayout ? null : videoTrack}
              imageTransitioning={transitioning && !compactLayout}
            />
            {toastVisible && toastMessage ? (
              <div
                className="absolute left-2 right-2 z-10 flex justify-center"
                style={{ bottom: 16 }}
              >
                <div className="mx-auto max-w-[90%] overflow-hidden rounded-2xl bg-black/20 px-3 py-2 text-center text-sm text-white backdrop-blur-xl">
                  <div className="line-clamp-4">{toastMessage}</div>
                </div>
              </div>
            ) : null}
          </div>

          {!compactLayout && (
            <CallControlsBar
              message={message}
              onMessageChange={setMessage}
              onSendMessage={handleSendMessage}
              micEnabled={micEnabled}
              micPending={micPending}
              onToggleMic={() => toggleMic()}
              onHangUp={() => onEnd()}
            />
          )}

          {compactLayout && (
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

        <LiveKitAvatarReadyWatcher onReady={handleAvatarReady} />
        <RoomAudioRenderer />
      </div>

      <div className="flex w-full min-h-0 flex-col lg:h-full lg:w-1/2 lg:overflow-hidden">
        <ImageChangePanel
          state={imageState}
          connected={avatarJoined}
          onApplyUrl={handleApplyUrl}
          onApplyUpload={handleApplyUpload}
          onGenerateEdit={handleGenerateEdit}
          className="lg:h-full lg:min-h-0"
        />
      </div>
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
  const [notice, setNotice] = useState<string | null>(null);
  const [imageState, setImageState] = useState<ImageChangeState>(INITIAL_IMAGE_STATE);
  const [activeSize, setActiveSize] = useState({
    width: customActiveWidth ?? 280,
    height: customActiveHeight ?? 420,
  });

  const activeWidth = customActiveWidth ?? activeSize.width;
  const activeHeight = customActiveHeight ?? activeSize.height;

  useEffect(() => {
    if (customActiveWidth !== undefined && customActiveHeight !== undefined) return;
    const calc = () => {
      if (typeof window === "undefined") return;
      const isMobile = window.innerWidth < 1024;
      // Fit inside the left half (desktop) or full width (stacked), leaving room for controls.
      const paneWidth = isMobile
        ? window.innerWidth - 32
        : Math.floor(window.innerWidth / 2) - 32;
      const paneHeight = isMobile
        ? Math.floor(window.innerHeight * 0.5) - 48
        : window.innerHeight - 48;
      const controlsBudget = isMobile ? 72 : 96;
      const maxW = Math.max(200, paneWidth);
      const maxH = Math.max(240, paneHeight - controlsBudget);
      let h = maxH;
      let w = Math.floor(h * WIDGET_ASPECT_RATIO);
      if (w > maxW) {
        w = Math.floor(maxW);
        h = Math.floor(w / WIDGET_ASPECT_RATIO);
      }
      setActiveSize({ width: w, height: h });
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
      setImageState(INITIAL_IMAGE_STATE);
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
    (e: Error) => endCall(`Connection error: ${e.message}`),
    [endCall],
  );

  const placeholderVideo = placeholderVideoUrl ?? DEFAULT_PLACEHOLDER_VIDEO;

  if (!connection) {
    return (
      <div
        className={cn(
          "flex min-h-screen w-full flex-col lg:h-screen lg:flex-row lg:overflow-hidden",
          className,
        )}
      >
        <div className="flex min-h-[50vh] w-full flex-1 items-center justify-center p-6 lg:h-full lg:w-1/2 lg:flex-none">
          <PreJoinPreview
            placeholderVideo={placeholderVideo}
            onStartCall={handleStartCall}
            starting={starting}
            notice={notice}
          />
        </div>
        <div className="flex w-full min-h-0 flex-col lg:h-full lg:w-1/2 lg:overflow-hidden">
          <ImageChangePanel
            state={imageState}
            connected={false}
            onApplyUrl={() => {}}
            onApplyUpload={() => {}}
            onGenerateEdit={() => {}}
            className="min-h-[50vh] lg:h-full lg:min-h-0"
          />
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-screen w-full flex-col lg:h-screen lg:overflow-hidden", className)}>
      <LiveKitRoom
        token={connection.token}
        serverUrl={connection.serverUrl}
        connect
        audio={false}
        video={false}
        onDisconnected={handleDisconnected}
        onError={handleError}
        className="flex min-h-screen w-full flex-1 flex-col lg:h-full lg:min-h-0"
      >
        <ActiveCallPanel
          activeWidth={activeWidth}
          activeHeight={activeHeight}
          placeholderVideoUrl={placeholderVideo}
          imageState={imageState}
          setImageState={setImageState}
          onEnd={endCall}
        />
      </LiveKitRoom>
    </div>
  );
}
