"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  useAudioTrack,
  DailyProvider,
  useCallObject,
  useDaily,
  useDailyEvent,
  useLocalSessionId,
  useParticipantIds,
  useVideoTrack,
} from "@daily-co/daily-react";
import type {
  DailyEventObjectAppMessage,
  DailyEventObjectFatalError,
  DailyEventObjectParticipantLeft,
} from "@daily-co/daily-js";
import { useAvatarReady } from "@lemonsliceai/avatar/react";
import { cn } from "@/lib/utils";
import { AgentVideoView } from "@/components/agent-call/AgentVideoView";
import { CallControlsBar } from "@/components/agent-call/CallControlsBar";
import { PreJoinPreview } from "@/components/agent-call/PreJoinPreview";
import { RingingControls } from "@/components/agent-call/RingingControls";

const WIDGET_ASPECT_RATIO = 2 / 3;
const DEFAULT_PLACEHOLDER_VIDEO = "/welcome.mp4";
// Backstop in case the avatar never shows up and no error event tells us why.
const RINGING_TIMEOUT_MS = 60_000;

type DailyParticipant = {
  local?: boolean;
  user_name?: string;
  participantType?: string;
};

type AvatarAppMessage = {
  type?: string;
  fatal?: boolean;
  error?: string;
  text?: string;
  message?: string;
};

type StartSessionResponse = {
  session_id?: string;
  room_url?: string;
  token?: string;
  detail?: string;
  error?: string;
};

// user_name is set to "LemonSlice" by the Pipecat LemonSliceTransportClient
function isAvatarParticipant(p: DailyParticipant) {
  return !p.local && p.user_name?.trim().toLowerCase() === "lemonslice";
}

function deleteSession(sessionId: string, keepalive = false) {
  return fetch("/api/session", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId }),
    keepalive,
  }).catch(() => {
    // Backend might already be gone; the session also ends when we leave the room.
  });
}

export interface AgentCallUIProps {
  customActiveWidth?: number;
  customActiveHeight?: number;
  placeholderVideoUrl?: string | null;
  className?: string;
}

function AgentCallUIInner({
  customActiveWidth,
  customActiveHeight,
  placeholderVideoUrl,
  className,
}: AgentCallUIProps) {
  const callObject = useDaily();
  const [callActive, setCallActive] = useState(false);
  const [sessionState, setSessionState] = useState<{ roomUrl: string; token: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [micPending, setMicPending] = useState(false);
  const [isBotReady, setIsBotReady] = useState(false);
  const [message, setMessage] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callActiveRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  // Bumped whenever a call starts or ends, so an in-flight start can tell it was cancelled.
  const callGenerationRef = useRef(0);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const [activeSize, setActiveSize] = useState({
    width: customActiveWidth ?? 320,
    height: customActiveHeight ?? 480,
  });

  const clearToastTimeout = useCallback(() => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (text: string, duration = 3000) => {
      clearToastTimeout();
      setToastMessage(text);
      setToastVisible(true);
      toastTimeoutRef.current = setTimeout(() => {
        setToastVisible(false);
        setToastMessage("");
        toastTimeoutRef.current = null;
      }, duration);
    },
    [clearToastTimeout],
  );

  const endCall = useCallback(
    async (nextNotice: string | null = null) => {
      if (!callActiveRef.current) return;
      callActiveRef.current = false;
      callGenerationRef.current += 1;
      const sessionId = sessionIdRef.current;
      sessionIdRef.current = null;

      clearToastTimeout();
      setToastVisible(false);
      setToastMessage("");
      setIsBotReady(false);
      setSessionState(null);
      setCallActive(false);
      setNotice(nextNotice);

      if (callObject) {
        try {
          await callObject.leave();
        } catch {
          // Ignore leave failures during teardown.
        }
      }
      if (sessionId) await deleteSession(sessionId);
    },
    [callObject, clearToastTimeout],
  );

  useEffect(() => {
    if (customActiveWidth !== undefined && customActiveHeight !== undefined) return;
    const calc = () => {
      if (typeof window === "undefined") return;
      const headerHeight = 24;
      const isMobile = window.innerWidth < 640;
      const bottomPadding = isMobile ? 140 : 72;
      const available = window.innerHeight - headerHeight - bottomPadding;
      const maxHeight = Math.floor(available * 0.96);
      const width = Math.floor(maxHeight * WIDGET_ASPECT_RATIO);
      setActiveSize({ width, height: maxHeight });
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, [customActiveWidth, customActiveHeight]);

  const callObjectRef = useRef(callObject);
  useEffect(() => {
    callObjectRef.current = callObject;
  }, [callObject]);

  // Unmount only (refs, no deps), so StrictMode remounts don't end a call that doesn't exist.
  useEffect(() => {
    return () => {
      if (callActiveRef.current) {
        callActiveRef.current = false;
        // A start still waiting on /api/session then deletes its session instead of joining.
        callGenerationRef.current += 1;
        void callObjectRef.current?.leave().catch(() => {});
        const sessionId = sessionIdRef.current;
        sessionIdRef.current = null;
        if (sessionId) void deleteSession(sessionId, true);
      }
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  const avatarParticipantIds = useParticipantIds({ filter: isAvatarParticipant });
  const selectedRemoteParticipantId = avatarParticipantIds[0] ?? null;
  const audioTrackState = useAudioTrack(selectedRemoteParticipantId ?? "local");
  const videoTrackState = useVideoTrack(selectedRemoteParticipantId ?? "local");
  const audioTrack = selectedRemoteParticipantId ? (audioTrackState.persistentTrack ?? null) : null;
  const videoTrack = selectedRemoteParticipantId ? (videoTrackState.persistentTrack ?? null) : null;
  // Follows Daily's own track state, which updates after setLocalAudio settles.
  // isOff also covers a mic the browser blocked.
  const localSessionId = useLocalSessionId();
  const micEnabled = !useAudioTrack(localSessionId).isOff;

  useAvatarReady(videoTrack, {
    enabled: Boolean(selectedRemoteParticipantId),
    onReady: () => setIsBotReady(true),
  });

  useEffect(() => {
    if (!callObject || !sessionState?.roomUrl) return;
    void (async () => {
      try {
        await callObject.setLocalAudio(isBotReady);
      } catch (error) {
        console.error("Failed to set mic state", error);
      }
    })();
  }, [callObject, isBotReady, sessionState?.roomUrl]);

  useEffect(() => {
    const el = remoteAudioRef.current;
    if (!el || !audioTrack) return;
    const stream = new MediaStream([audioTrack]);
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [audioTrack]);

  const handleStartCall = useCallback(async () => {
    if (callActiveRef.current || !callObject) return;
    callActiveRef.current = true;
    const generation = ++callGenerationRef.current;
    // Show the ringing view right away: the session endpoint waits until the
    // avatar session exists, which takes a few seconds.
    setCallActive(true);
    setNotice(null);
    setIsBotReady(false);

    let ok = false;
    let data: StartSessionResponse = {};
    try {
      const res = await fetch("/api/session", { method: "POST" });
      ok = res.ok;
      data = await res.json().catch(() => ({}));
    } catch (error) {
      data = { detail: error instanceof Error ? error.message : String(error) };
    }

    if (generation !== callGenerationRef.current) {
      // Cancelled while the session was being created.
      if (data.session_id) void deleteSession(data.session_id);
      return;
    }
    if (!ok || !data.session_id || !data.room_url || !data.token) {
      const detail = data.detail ?? data.error ?? "Unknown error";
      console.error("Failed to start session:", detail);
      await endCall(`Couldn't start the call: ${detail}`);
      return;
    }

    sessionIdRef.current = data.session_id;
    // Mount call UI immediately so participant/audio events are reflected without waiting
    // for the full Daily join lifecycle to settle.
    setSessionState({ roomUrl: data.room_url, token: data.token });

    try {
      await callObject.join({
        url: data.room_url,
        token: data.token,
        // Join muted; the mic turns on once the avatar is ready. audioSource: false
        // would stop Daily from ever turning it on.
        startAudioOff: true,
        videoSource: false,
      });
    } catch (error) {
      console.error("Failed to join Daily room", error);
      if (generation === callGenerationRef.current) {
        await endCall("Couldn't join the call. Please try again.");
      }
      return;
    }

    if (generation !== callGenerationRef.current) {
      // Ended while joining; the leave() in endCall may have run before the join finished.
      try {
        await callObject.leave();
      } catch {
        // Ignore leave failures during teardown.
      }
    }
  }, [callObject, endCall]);

  const handleToggleMic = useCallback(async () => {
    if (!callObject) return;
    setMicPending(true);
    try {
      await callObject.setLocalAudio(!micEnabled);
    } catch (error) {
      console.error("Failed to toggle mic", error);
    } finally {
      setMicPending(false);
    }
  }, [callObject, micEnabled]);

  const handleSendMessage = useCallback(async () => {
    const text = message.trim();
    if (!text || !callObject) return;
    setMessage("");
    showToast(text);
    try {
      const sessionId = sessionIdRef.current;
      if (!sessionId) throw new Error("No active call");
      const response = await fetch("/api/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message: text }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.detail ?? payload.error ?? "Failed to send message");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Failed to send message");
    }
  }, [callObject, message, showToast]);

  const activeWidth = customActiveWidth ?? activeSize.width;
  const activeHeight = customActiveHeight ?? activeSize.height;
  const placeholderVideo = placeholderVideoUrl ?? DEFAULT_PLACEHOLDER_VIDEO;
  const avatarJoined = avatarParticipantIds.length > 0;
  const compactLayout = !(avatarJoined && isBotReady);
  const displayVideoTrack = compactLayout ? null : videoTrack;
  const isRinging = callActive && compactLayout;

  useEffect(() => {
    if (!isRinging) return;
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
  }, [isRinging]);

  useEffect(() => {
    if (!isRinging) return;
    const id = setTimeout(() => {
      void endCall("The avatar didn't join in time. Please try again.");
    }, RINGING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [isRinging, endCall]);

  const onParticipantLeft = useCallback(
    (event: DailyEventObjectParticipantLeft) => {
      // Also how a call ends after the avatar's idle timeout, so this isn't an error.
      if (isAvatarParticipant(event.participant)) void endCall("The call ended.");
    },
    [endCall],
  );

  const onDailyError = useCallback(
    (event: DailyEventObjectFatalError) => {
      console.error("Daily error", event.errorMsg);
      void endCall("The call ended because of a connection error.");
    },
    [endCall],
  );

  const onAppMessage = useCallback(
    (event: DailyEventObjectAppMessage<AvatarAppMessage>) => {
      const data = event?.data ?? {};
      if (data.type === "daily_error") {
        if (data.fatal) void endCall("The avatar hit an error, so the call ended.");
        else console.warn("LemonSlice non-fatal error:", data.error);
        return;
      }
      if (data.type === "video_generation_error") {
        void endCall("The avatar's video stopped, so the call ended. Please try again.");
        return;
      }
      const text = data.text ?? data.message;
      if (text) showToast(text);
    },
    [endCall, showToast],
  );

  useDailyEvent("participant-left", onParticipantLeft);
  useDailyEvent("error", onDailyError);
  useDailyEvent("app-message", onAppMessage);

  if (!callActive) {
    return (
      <PreJoinPreview
        placeholderVideo={placeholderVideo}
        onStartCall={handleStartCall}
        notice={notice}
        className={className}
      />
    );
  }

  return (
    <div className={cn("flex flex-col items-stretch w-full", className)}>
      <div className="w-full flex flex-col items-center gap-4">
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
        <div className="relative flex flex-col items-center">
          <AgentVideoView
            compact={compactLayout}
            width={activeWidth}
            height={activeHeight}
            placeholderVideoUrl={placeholderVideo}
            agentVideoTrack={displayVideoTrack}
          />
          {toastVisible && toastMessage ? (
            <div className="absolute left-2 right-2 flex justify-center z-10" style={{ bottom: 16 }}>
              <div className="mx-auto bg-black/20 backdrop-blur-xl text-white rounded-2xl px-3 py-2 text-sm text-center max-w-[90%] overflow-hidden">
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
            onToggleMic={handleToggleMic}
            onHangUp={() => {
              void endCall();
            }}
          />
        )}

        {compactLayout && (
          <RingingControls
            onCancel={() => {
              void endCall();
            }}
          />
        )}
      </div>
    </div>
  );
}

export default function AgentCallUI(props: AgentCallUIProps) {
  const callObject = useCallObject({});
  return (
    <DailyProvider callObject={callObject}>
      <AgentCallUIInner {...props} />
    </DailyProvider>
  );
}
