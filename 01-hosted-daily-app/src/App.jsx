import { useCallback, useEffect, useRef, useState } from "react";
import Daily from "@daily-co/daily-js";
import { DailyProvider } from "@daily-co/daily-react";

import { createRoom } from "./api";
import AgentVideoView from "./components/AgentVideoView";
import InCall from "./components/InCall";
import PreJoinPreview from "./components/PreJoinPreview";
import RingingControls from "./components/RingingControls";

const PLACEHOLDER_VIDEO = "/welcome.mp4";
const WIDGET_ASPECT_RATIO = 2 / 3;
// Give the force-end app message a moment to go out before we leave the room.
const FORCE_END_FLUSH_MS = 300;

/**
 * Call lifecycle:
 * 1. idle — pre-join preview and "Start call".
 * 2. calling — our backend creates a LemonSlice room and we join it. We ring
 *    until the avatar's first video frame renders, then show the call view.
 */
export default function App() {
  const [phase, setPhase] = useState("idle");
  const [callObject, setCallObject] = useState(null);
  const [avatarReady, setAvatarReady] = useState(false);
  const [notice, setNotice] = useState(null);
  const callRef = useRef(null);
  // True from "Start call" until the call ends; makes endCall run once per call.
  const live = useRef(false);
  // Bumped on every start and end, so an in-flight start can tell it was cancelled.
  const attempt = useRef(0);
  // Daily allows one call object at a time; wait for the last one to be destroyed.
  const teardown = useRef(Promise.resolve());
  const activeSize = useActiveSize();

  const endCall = useCallback((reason) => {
    if (!live.current) return;
    live.current = false;
    attempt.current += 1;
    const call = callRef.current;
    callRef.current = null;
    if (call) teardown.current = leaveAndDestroy(call);
    setCallObject(null);
    setAvatarReady(false);
    setPhase("idle");
    setNotice(reason ?? null);
  }, []);

  const startCall = useCallback(async () => {
    live.current = true;
    attempt.current += 1;
    const myAttempt = attempt.current;
    const cancelled = () => attempt.current !== myAttempt;
    setNotice(null);
    setPhase("calling");
    try {
      const [room] = await Promise.all([createRoom(), teardown.current]);
      if (cancelled()) return;
      const call = Daily.createCallObject({ audioSource: true, videoSource: false });
      callRef.current = call;
      setCallObject(call);
      // Join muted; InCall turns the mic on once the avatar is on screen.
      await call.join({ url: room.room_url, token: room.token, startAudioOff: true });
    } catch (error) {
      console.error("Could not start the call", error);
      if (!cancelled()) endCall(error.message ?? "Could not start the call.");
    }
  }, [endCall]);

  // Best effort: stop the avatar if the tab closes mid-call.
  useEffect(() => {
    if (!callObject) return;
    const onUnload = () => {
      callObject.sendAppMessage({ event: "force-end" }, "*");
      callObject.leave();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [callObject]);

  useRingtone(phase !== "idle" && !avatarReady);

  const onAvatarReady = useCallback(() => setAvatarReady(true), []);

  return (
    <div className="bg-background flex min-h-screen flex-col items-center justify-center p-4">
      {phase === "idle" ? (
        <PreJoinPreview
          placeholderVideo={PLACEHOLDER_VIDEO}
          onStartCall={startCall}
          notice={notice}
        />
      ) : callObject ? (
        <DailyProvider callObject={callObject}>
          <InCall
            activeSize={activeSize}
            placeholderVideo={PLACEHOLDER_VIDEO}
            avatarReady={avatarReady}
            onAvatarReady={onAvatarReady}
            onEnd={endCall}
          />
        </DailyProvider>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <AgentVideoView compact placeholderVideoUrl={PLACEHOLDER_VIDEO} />
          <RingingControls onCancel={() => endCall()} />
        </div>
      )}
    </div>
  );
}

async function leaveAndDestroy(call) {
  try {
    if (call.meetingState() === "joined-meeting") {
      // Stops the avatar (and billing) now instead of at its idle timeout.
      call.sendAppMessage({ event: "force-end" }, "*");
      await new Promise((resolve) => setTimeout(resolve, FORCE_END_FLUSH_MS));
    }
    await call.leave();
  } catch (error) {
    console.error("Error leaving the call", error);
  } finally {
    await call.destroy();
  }
}

/** Largest 2:3 frame that fits the window above the controls bar. */
function useActiveSize() {
  const [size, setSize] = useState({ width: 320, height: 480 });
  useEffect(() => {
    const calc = () => {
      const bottomPadding = window.innerWidth < 640 ? 140 : 96;
      const height = Math.floor((window.innerHeight - bottomPadding) * 0.96);
      setSize({ width: Math.floor(height * WIDGET_ASPECT_RATIO), height });
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, []);
  return size;
}

function useRingtone(ringing) {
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
