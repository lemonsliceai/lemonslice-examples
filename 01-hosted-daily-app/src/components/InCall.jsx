import { useCallback, useEffect, useRef, useState } from "react";
import {
  DailyAudio,
  useAppMessage,
  useAudioTrack,
  useDaily,
  useDailyEvent,
  useLocalSessionId,
  useParticipantIds,
  useVideoTrack,
} from "@daily-co/daily-react";
import { useAvatarReady } from "@lemonsliceai/avatar/react";

import AgentVideoView from "./AgentVideoView";
import CallControlsBar from "./CallControlsBar";
import RingingControls from "./RingingControls";

const READY_TIMEOUT_MS = 30_000;
const KICKOFF_MESSAGE = "hello";

/**
 * Everything inside the Daily room: ringing until the avatar's first video
 * frame renders, then the full call view.
 *
 * `onEnd(notice?)` is called exactly once when the call should end, with an
 * optional message to show on the pre-join screen.
 */
export default function InCall({ activeSize, placeholderVideo, avatarReady, onAvatarReady, onEnd }) {
  const daily = useDaily();
  const sendAppMessage = useAppMessage();

  // Hosted rooms contain only you and the LemonSlice avatar.
  const [agentSessionId] = useParticipantIds({ filter: "remote" });
  const agentVideo = useVideoTrack(agentSessionId ?? "");

  useAvatarReady(agentSessionId ? agentVideo.persistentTrack : null, {
    enabled: Boolean(agentSessionId) && !avatarReady,
    onReady: onAvatarReady,
  });

  // The hosted agent waits for a first message before it speaks.
  const kickedOff = useRef(false);
  useEffect(() => {
    if (!agentSessionId || kickedOff.current) return;
    kickedOff.current = true;
    sendAppMessage({ event: "chat-msg", message: KICKOFF_MESSAGE, name: "User" }, "*");
  }, [agentSessionId, sendAppMessage]);

  // Turn the mic on once the avatar is on screen, so nothing is said to an empty room.
  useEffect(() => {
    if (avatarReady) daily?.setLocalAudio(true);
  }, [daily, avatarReady]);

  useEffect(() => {
    if (avatarReady) return;
    const id = setTimeout(
      () => onEnd("The avatar didn't start in time. Please try again."),
      READY_TIMEOUT_MS,
    );
    return () => clearTimeout(id);
  }, [avatarReady, onEnd]);

  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const showToast = useCallback((text) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useDailyEvent(
    "participant-left",
    useCallback(
      (ev) => {
        if (!ev.participant.local) onEnd("The avatar left the call.");
      },
      [onEnd],
    ),
  );

  useDailyEvent(
    "error",
    useCallback(
      (ev) => onEnd(`Connection error: ${ev?.errorMsg ?? "unknown"}`),
      [onEnd],
    ),
  );

  // LemonSlice events: https://lemonslice.com/docs/hosted/integrations/daily-room-integration
  useDailyEvent(
    "app-message",
    useCallback(
      (ev) => {
        const data = ev?.data ?? {};
        switch (data.type) {
          case "user_transcription":
            if (data.transcription !== KICKOFF_MESSAGE) showToast(data.transcription);
            break;
          case "idle_timeout":
            onEnd("The call ended after a period of inactivity.");
            break;
          case "daily_error":
            if (data.fatal) onEnd(`The avatar hit an error: ${data.error}`);
            else console.warn("LemonSlice non-fatal error:", data.error);
            break;
          case "video_generation_error":
            onEnd("The avatar's video stopped. Please try again.");
            break;
          default:
            break;
        }
      },
      [onEnd, showToast],
    ),
  );

  const localSessionId = useLocalSessionId();
  const micOff = useAudioTrack(localSessionId).isOff;
  const [message, setMessage] = useState("");

  const handleSendMessage = useCallback(() => {
    const text = message.trim();
    if (!text) return;
    setMessage("");
    sendAppMessage({ event: "chat-msg", message: text, name: "User" }, "*");
  }, [message, sendAppMessage]);

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <div className="relative flex flex-col items-center">
        <AgentVideoView
          compact={!avatarReady}
          width={activeSize.width}
          height={activeSize.height}
          placeholderVideoUrl={placeholderVideo}
          agentSessionId={agentSessionId}
        />
        {toast ? (
          <div className="absolute inset-x-2 bottom-4 z-10 flex justify-center">
            <div className="max-w-[90%] rounded-2xl bg-black/20 px-3 py-2 text-center text-sm text-white backdrop-blur-xl">
              <div className="line-clamp-4">{toast}</div>
            </div>
          </div>
        ) : null}
      </div>

      {avatarReady ? (
        <CallControlsBar
          message={message}
          onMessageChange={setMessage}
          onSendMessage={handleSendMessage}
          micEnabled={!micOff}
          onToggleMic={() => daily?.setLocalAudio(micOff)}
          onHangUp={() => onEnd()}
        />
      ) : (
        <RingingControls onCancel={() => onEnd()} />
      )}

      <DailyAudio />
    </div>
  );
}
