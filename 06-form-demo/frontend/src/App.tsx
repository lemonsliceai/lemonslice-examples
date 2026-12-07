"use client";

import { RoomAudioRenderer, RoomContext } from "@livekit/components-react";
import { LiveKitAvatarReadyWatcher } from "@lemonsliceai/avatar/livekit-react";
import { useCallback, useEffect, useState } from "react";
import { AgentSidebar } from "./components/AgentSidebar";
import { Landing } from "./components/Landing";
import { PipelineHud } from "./components/PipelineHud";
import { PreConnectScreen } from "./components/PreConnectScreen";
import { type CallEnd, useLiveKitRoom } from "./useLiveKitRoom";

/** Empty = same origin (`/api/token`). Set when the UI is hosted separately from the token API. */
const TOKEN_URL = process.env.NEXT_PUBLIC_TOKEN_URL ?? "";

type AppPhase = "preconnect" | "joining" | "demo";

function connectErrorNotice(err: unknown): string {
  if (err instanceof Error && (err.name === "NotAllowedError" || /microphone|permission/i.test(err.message))) {
    return "Microphone access is needed for this demo. Allow it and try again.";
  }
  return "Couldn't start the call. Please try again.";
}

const JOIN_TIMEOUT_MS = 60_000;

export default function App() {
  const [phase, setPhase] = useState<AppPhase>("preconnect");
  const [notice, setNotice] = useState<string | null>(null);

  const handleCallEnded = useCallback(({ notice: endNotice, afterBooking }: CallEnd) => {
    // Stay on the demo so the booking confirmation stays up; dismissing it returns to the start screen.
    if (afterBooking) return;
    setNotice(endNotice);
    setPhase("preconnect");
  }, []);

  const lk = useLiveKitRoom(TOKEN_URL, handleCallEnded);

  useEffect(() => {
    if (phase === "joining" && lk.avatarJoined) {
      setPhase("demo");
    }
  }, [phase, lk.avatarJoined]);

  // Don't wait forever if no agent picks up the job or the avatar never appears.
  // The agent reports its own startup failures sooner.
  const { disconnect } = lk;
  useEffect(() => {
    if (phase !== "joining") return;
    const id = setTimeout(() => {
      void disconnect();
      setNotice("The avatar didn't start in time. Is the agent running? Please try again.");
      setPhase("preconnect");
    }, JOIN_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [phase, disconnect]);

  const handleStartDemo = useCallback(() => {
    if (phase !== "preconnect") return;
    setNotice(null);
    setPhase("joining");
    void lk.connect().catch((err) => {
      console.error(err);
      setNotice(connectErrorNotice(err));
      setPhase("preconnect");
    });
  }, [lk, phase]);

  const handleDisconnect = useCallback(() => {
    void lk.disconnect();
    setPhase("preconnect");
  }, [lk]);

  const showDemo = phase === "demo";

  return (
    <div className="flex h-[100dvh] w-full min-h-0 overflow-hidden bg-white">
      {showDemo ? (
        <>
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center text-[15px] leading-relaxed text-muted min-[950px]:hidden">
            <p className="m-0 max-w-[360px] text-foreground">
              Your screen is too small for this demo. 
            </p>
          </div>
          <div className="hidden h-full min-h-0 min-w-0 flex-1 min-[950px]:flex">
            <Landing />
            <AgentSidebar
              room={lk.room}
              connectionState={lk.connectionState}
              sidebar={lk.sidebar}
              avatarJoined={lk.avatarJoined}
              transcript={lk.transcript}
              interim={lk.interim}
              onDisconnect={handleDisconnect}
              sendUiEvent={lk.sendUiEvent}
              sendChat={lk.sendChat}
              micEnabled={lk.micEnabled}
              onToggleMicrophone={() => void lk.toggleMicrophone()}
            />
          </div>
          <div className="fixed bottom-3 left-3 right-3 z-50 hidden w-auto max-w-[min(280px,calc(100vw-1.5rem))] sm:right-auto min-[950px]:block">
            <PipelineHud pipeline={lk.pipeline} />
          </div>
        </>
      ) : (
        <PreConnectScreen onStart={handleStartDemo} isJoining={phase === "joining"} notice={notice} />
      )}
      {/* Remote agent TTS during connect (pre-demo) and in the demo — same pattern as lemonslice-examples. */}
      {lk.room ? (
        <RoomContext.Provider value={lk.room}>
          <LiveKitAvatarReadyWatcher onReady={lk.markAvatarReady} />
          <RoomAudioRenderer />
        </RoomContext.Provider>
      ) : null}
    </div>
  );
}
