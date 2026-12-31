"use client";

/**
 * 1. `POST /api/session` creates the LemonSlice session and the LiveKit room, and
 *    returns a subscribe-only viewer token.
 * 2. `WS /api/bridge/:id` claims that session: the bridge opens the LemonSlice
 *    tunnel and the voice agent call, then carries microphone PCM16 up and
 *    conversation events down. Closing it ends the LemonSlice session.
 * 3. LiveKit is subscribe-only — the avatar is the only thing published.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { BridgeEventLog, type LogEntry } from "@/components/agent-call/BridgeEventLog";
import { LiveKitCallView } from "@/components/agent-call/LiveKitCallView";
import { PanelResizeHandle } from "@/components/agent-call/PanelResizeHandle";
import { PreJoinPreview } from "@/components/agent-call/PreJoinPreview";
import { RingingView } from "@/components/agent-call/RingingView";
import { useActiveSize } from "@/hooks/useActiveSize";
import { useRingtone } from "@/hooks/useRingtone";
import {
  connectBridge,
  createSession,
  releaseSession,
  type BridgeConnection,
  type BridgeEvent,
  type SessionInfo,
} from "@/lib/bridge";
import { describeMicError, startMicCapture, type MicCapture } from "@/lib/mic";

const PLACEHOLDER_VIDEO = "/welcome.mp4";
const MIC_LEVEL_INTERVAL_MS = 100;
const TOAST_DURATION_MS = 3000;
const MIC_ERROR_TOAST_DURATION_MS = 8000;
const RING_TIMEOUT_MS = 60_000;
const MAX_LOG_ENTRIES = 200;
const DEFAULT_PANEL_FRACTION = 0.3;
const MIN_PANEL_FRACTION = 0.2;
const MAX_PANEL_FRACTION = 0.5;

type CallPhase = "idle" | "ringing" | "live";

/** "Closed with code 1000" and the like say nothing useful to a user. */
function endedNotice(who: string, reason: string): string {
  return reason && !reason.startsWith("closed")
    ? `${who} ended the call (${reason}).`
    : `${who} ended the call.`;
}

export default function AgentCallUI() {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [avatarReady, setAvatarReady] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [avatarSpeaking, setAvatarSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const [events, setEvents] = useState<LogEntry[]>([]);
  const [panelFraction, setPanelFraction] = useState(DEFAULT_PANEL_FRACTION);

  const bridgeRef = useRef<BridgeConnection | null>(null);
  const bridgeIdRef = useRef<string | null>(null);
  const bridgeOpenRef = useRef(false);
  const lastErrorRef = useRef<string | null>(null);
  const micRef = useRef<MicCapture | null>(null);
  const micStartingRef = useRef(false);
  const mutedRef = useRef(false);
  const callActiveRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextEventId = useRef(0);
  const callGeneration = useRef(0);
  const { width, height } = useActiveSize(1 - panelFraction);

  const ringing = phase !== "idle" && !avatarReady;
  useRingtone(ringing);

  const showToast = useCallback((text: string, durationMs = TOAST_DURATION_MS) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(""), durationMs);
  }, []);

  /** Idempotent: the bridge socket, LiveKit and timers can all report the same ending. */
  const endCall = useCallback((endNotice = "") => {
    if (!callActiveRef.current) return;
    callActiveRef.current = false;
    callGeneration.current += 1;

    // Closing the bridge socket makes the bridge send `terminate`. A socket
    // that never opened never claimed its session, so release it directly.
    bridgeRef.current?.close();
    bridgeRef.current = null;
    if (bridgeIdRef.current && !bridgeOpenRef.current) releaseSession(bridgeIdRef.current);
    bridgeIdRef.current = null;
    bridgeOpenRef.current = false;

    const mic = micRef.current;
    micRef.current = null;
    micStartingRef.current = false;
    mutedRef.current = false;
    void mic?.stop().catch(() => {});

    if (toastTimer.current) clearTimeout(toastTimer.current);
    setStarting(false);
    setSession(null);
    setPhase("idle");
    setAvatarReady(false);
    setAvatarSpeaking(false);
    setMicLevel(0);
    setMuted(false);
    setMessage("");
    setToast("");
    setNotice(endNotice);
  }, []);

  useEffect(() => () => endCall(), [endCall]);

  useEffect(() => {
    if (phase !== "live") return;
    const timer = window.setInterval(
      () => setMicLevel(micRef.current?.getLevel() ?? 0),
      MIC_LEVEL_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (!ringing) return;
    const timer = window.setTimeout(
      () => endCall("The avatar didn't start within a minute. Please try again."),
      RING_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [ringing, endCall]);

  const handleEvent = useCallback(
    (event: BridgeEvent) => {
      setEvents((entries) =>
        [...entries, { id: nextEventId.current++, at: Date.now(), event }].slice(-MAX_LOG_ENTRIES),
      );

      switch (event.type) {
        case "user_transcript":
          showToast(event.text);
          break;
        case "avatar_state":
          setAvatarSpeaking(event.speaking);
          break;
        case "agent_closed":
          endCall(endedNotice("The agent", event.reason));
          break;
        case "tunnel_closed":
          endCall(endedNotice("The avatar", event.reason));
          break;
        case "error":
          lastErrorRef.current = event.message;
          showToast(event.message);
          break;
        default:
          break;
      }
    },
    [endCall, showToast],
  );

  const handleStartCall = useCallback(async () => {
    // A ref, not `phase`: a double click fires twice before React re-renders.
    if (callActiveRef.current) return;
    callActiveRef.current = true;
    const generation = ++callGeneration.current;
    lastErrorRef.current = null;
    setStarting(true);
    setNotice("");
    setPhase("ringing");
    setEvents([]);

    let created: SessionInfo;
    try {
      created = await createSession();
    } catch (error) {
      console.error(error);
      if (generation === callGeneration.current) {
        endCall(`Couldn't start the call: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    } finally {
      setStarting(false);
    }
    if (generation !== callGeneration.current) {
      releaseSession(created.bridge_id);
      return;
    }

    bridgeIdRef.current = created.bridge_id;
    bridgeRef.current = connectBridge(created.bridge_id, {
      onEvent: handleEvent,
      onOpen: () => {
        bridgeOpenRef.current = true;
      },
      onClose: () => endCall(lastErrorRef.current ?? "Lost connection to the bridge."),
      onError: () => console.error("Bridge socket error"),
    });
    setSession(created);
    setPhase("live");
  }, [endCall, handleEvent]);

  // The mic opens only once the avatar is on screen, so nothing is captured
  // while LemonSlice is still booting.
  const handleAvatarReady = useCallback(async () => {
    setAvatarReady(true);
    const bridge = bridgeRef.current;
    if (!bridge || micRef.current || micStartingRef.current) return;
    micStartingRef.current = true;
    const generation = callGeneration.current;
    try {
      const mic = await startMicCapture((pcm16) => bridge.sendAudio(pcm16), {
        muted: mutedRef.current,
      });
      if (generation !== callGeneration.current) {
        await mic.stop().catch(() => {});
        return;
      }
      // Mute may have been toggled while the permission prompt was open.
      mic.setMuted(mutedRef.current);
      micRef.current = mic;
    } catch (error) {
      if (generation !== callGeneration.current) return;
      console.error(error);
      showToast(describeMicError(error), MIC_ERROR_TOAST_DURATION_MS);
    } finally {
      if (generation === callGeneration.current) micStartingRef.current = false;
    }
  }, [showToast]);

  const handleToggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    micRef.current?.setMuted(next);
    setMuted(next);
  }, []);

  const handleSendMessage = useCallback(() => {
    const text = message.trim();
    if (!text) return;
    bridgeRef.current?.sendUserMessage(text);
    setMessage("");
    showToast(text);
  }, [message, showToast]);

  const handleInterrupt = useCallback(() => bridgeRef.current?.sendInterrupt(), []);
  const handleHangUp = useCallback(() => endCall(), [endCall]);
  const handleAvatarLeft = useCallback(() => endCall("The avatar left the call."), [endCall]);
  const handleRoomDisconnected = useCallback(
    () => endCall("Disconnected from the video room."),
    [endCall],
  );

  const handleResize = useCallback((fraction: number) => {
    setPanelFraction(Math.min(MAX_PANEL_FRACTION, Math.max(MIN_PANEL_FRACTION, fraction)));
  }, []);

  return (
    <div
      // Only consumed at lg, where the two panes sit side by side.
      style={{ "--panel-width": `${panelFraction * 100}%` } as CSSProperties}
      className="flex min-h-screen w-full flex-col lg:h-screen lg:flex-row lg:overflow-hidden"
    >
      <div className="flex min-h-[50vh] w-full flex-1 flex-col items-center justify-center p-4 lg:h-full lg:min-h-0 lg:w-auto lg:min-w-0">
        {phase === "idle" ? (
          <PreJoinPreview
            placeholderVideo={PLACEHOLDER_VIDEO}
            onStartCall={handleStartCall}
            disabled={starting}
            notice={notice}
          />
        ) : (
          <>
            {avatarReady ? null : (
              <RingingView placeholderVideo={PLACEHOLDER_VIDEO} onCancel={handleHangUp} />
            )}
            {session ? (
              <LiveKitCallView
                ready={avatarReady}
                serverUrl={session.livekit_url}
                token={session.livekit_token}
                width={width}
                height={height}
                placeholderVideo={PLACEHOLDER_VIDEO}
                muted={muted}
                micLevel={micLevel}
                avatarSpeaking={avatarSpeaking}
                message={message}
                messageDisabledReason={
                  session.text_input
                    ? null
                    : `Voice only: ${session.provider_name} doesn't take typed messages`
                }
                toast={toast}
                onMessageChange={setMessage}
                onSendMessage={handleSendMessage}
                onToggleMute={handleToggleMute}
                onInterrupt={handleInterrupt}
                onAvatarReady={handleAvatarReady}
                onHangUp={handleHangUp}
                onAvatarLeft={handleAvatarLeft}
                onRoomDisconnected={handleRoomDisconnected}
              />
            ) : null}
          </>
        )}
      </div>

      <PanelResizeHandle onResize={handleResize} />

      <BridgeEventLog
        entries={events}
        className="min-h-[40vh] w-full border-t border-border lg:h-full lg:min-h-0 lg:w-[var(--panel-width)] lg:shrink-0 lg:border-t-0"
      />
    </div>
  );
}
