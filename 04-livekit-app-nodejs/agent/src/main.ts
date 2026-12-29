import {
  DEFAULT_API_CONNECT_OPTIONS,
  type JobContext,
  inference,
  ServerOptions,
  cli,
  defineAgent,
  voice,
} from "@livekit/agents";
import type { Room } from "@livekit/rtc-node";
import * as lemonslice from "@livekit/agents-plugin-lemonslice";
import { BackgroundVoiceCancellation } from "@livekit/noise-cancellation-node";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Repo root = parent of `agent/` (same `.env.local` as Next.js)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
dotenv.config({ path: path.join(repoRoot, ".env.local") });
dotenv.config({ path: path.join(repoRoot, ".env") });

/**
 * Reference image for the LemonSlice avatar. Must be a full HTTP(S) URL that is
 * publicly reachable on the internet — LemonSlice’s servers fetch it. 
 * 
 * A site path (e.g. `/avatar.png`), a local file path, or `localhost` URLs their 
 * infra cannot reach will not work. 
 * 
 * Host the image on your app, blob storage, a CDN, etc.
 */

const AGENT_IMAGE_URL =
  "https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/inf2-image-uploads/resized-image-MsYROR20dQfBG4KOLMe0pR7t34TSB0.jpg";
const AGENT_NAME = process.env.AGENT_NAME;
if (!AGENT_NAME) {
  throw new Error("Missing required env var: AGENT_NAME");
}

// The browser listens on this data topic and ends the call on these messages
// (see src/components/AgentCallUI.tsx).
const ROOM_MESSAGE_TOPIC = "lemonslice/message";
// How long to wait for the avatar's video after starting it. The browser gives up at 60s.
const AVATAR_JOIN_TIMEOUT_MS = 45_000;

const ASSISTANT_INSTRUCTIONS = `
You are Jess, an AI avatar powered by LemonSlice.
You are powered by a cutting-edge diffusion transformer video model. The user is speaking to you via a browser.

# Looks.
You appear as a friendly young woman with black hair.

# Safety,
if the user gets inappropriate, steer the conversation back to acceptable topics.

Critical rule reminder. Three sentences or less.
`.trim();

class Assistant extends voice.Agent {
  constructor() {
    super({
      instructions: ASSISTANT_INSTRUCTIONS,
    });
  }
}

/**
 * VP9 with SVC where the browser supports it, otherwise VP8 with simulcast.
 * Both adapt the avatar's video quality to each viewer's bandwidth.
 */
function avatarVideoOptions(supportsVp9: boolean) {
  if (supportsVp9) return { video_codec: "vp9", scalability_mode: "L3T3_KEY" };
  return { video_codec: "vp8", simulcast: true };
}

async function publishRoomMessage(room: Room, type: string, message: string) {
  try {
    await room.localParticipant?.publishData(
      new TextEncoder().encode(JSON.stringify({ type, message })),
      { reliable: true, topic: ROOM_MESSAGE_TOPIC },
    );
  } catch (e) {
    console.error(`Could not send ${type} to the room`, e);
  }
}

export default defineAgent({
  entry: async (ctx: JobContext) => {
    // Set by the token route from the browser's codec support.
    const metadata = JSON.parse(ctx.job.metadata || "{}") as { supports_vp9?: boolean };

    const session = new voice.AgentSession({
      llm: new inference.LLM({ model: "google/gemma-4-31b-it" }),
      stt: new inference.STT({ model: "deepgram/nova-3", language: "en" }),
      tts: "cartesia/sonic-3:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc",
    });

    // The session closes itself after unrecoverable STT/LLM/TTS errors. Tell the
    // browser, then end the job; the avatar leaves when the agent does.
    session.on(voice.AgentSessionEventTypes.Close, (ev) => {
      if (!ev.error) return;
      void publishRoomMessage(ctx.room, "pipeline_error", "The agent hit an error. Please try again.").then(
        () => ctx.shutdown("pipeline error"),
      );
    });

    await ctx.connect();

    // The user may have cancelled while this job was starting. Don't start an
    // avatar for an empty room.
    const userJoined = await Promise.race([
      ctx.waitForParticipant().then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 10_000)),
    ]);
    if (!userJoined) {
      console.info("The user left before the call started");
      ctx.shutdown("user left");
      return;
    }

    const avatar = new lemonslice.AvatarSession({
      agentImageUrl: AGENT_IMAGE_URL,
      agentPrompt: "A person talking.",
      extraPayload: avatarVideoOptions(metadata.supports_vp9 === true),
      // Allow time for a new image to be optimized on first use
      connOptions: { ...DEFAULT_API_CONNECT_OPTIONS, timeoutMs: 45_000 },
    });

    try {
      await avatar.start(session, ctx.room);
      await session.start({
        agent: new Assistant(),
        room: ctx.room,
        inputOptions: {
          noiseCancellation: BackgroundVoiceCancellation(),
        },
        outputOptions: {
          audioEnabled: false,
        },
      });
    } catch (e) {
      console.error("Avatar failed to start", e);
      const detail = e instanceof Error ? e.message : String(e);
      await publishRoomMessage(ctx.room, "startup_failure", `The avatar couldn't start: ${detail}`);
      ctx.shutdown("avatar startup failure");
      return;
    }

    try {
      await avatar.waitForJoin({ timeout: AVATAR_JOIN_TIMEOUT_MS });
    } catch (e) {
      console.error("Avatar didn't join", e);
      await publishRoomMessage(ctx.room, "startup_failure", "The avatar didn't join in time.");
      ctx.shutdown("avatar startup failure");
      return;
    }

    // The avatar is on screen; greet the user.
    session.generateReply();
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: AGENT_NAME,
  }),
);
