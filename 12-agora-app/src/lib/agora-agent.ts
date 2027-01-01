import "server-only";
import { randomUUID } from "node:crypto";
import { ConvoAITokenBuilder, RtcRole, RtcTokenBuilder } from "agora-token";

/**
 * Starts and stops an Agora Conversational AI agent whose voice is rendered by a
 * LemonSlice avatar. Agora runs speech-to-text, the LLM and text-to-speech, and
 * streams the TTS audio to LemonSlice, which publishes the avatar's video and
 * lip-synced audio into the channel under AVATAR_UID.
 *
 * The LLM and TTS use Agora's managed mode, so they run on Agora's credentials and
 * need no API keys of their own: https://docs.agora.io/en/ai/build/managed-mode
 *
 * Docs: https://lemonslice.com/docs/agora and
 * https://docs.agora.io/en/ai/models/avatar/lemonslice
 */

const AGORA_API_BASE = "https://api.agora.io/api/conversational-ai-agent/v2/projects";

// Each call gets its own channel, so fixed UIDs are fine. All three must differ.
export const AGENT_UID = 1000;
export const USER_UID = 2000;
export const AVATAR_UID = 3000;

const TOKEN_TTL_SECONDS = 60 * 60;

// The avatar plays audio at the rate the TTS produces it; keep these equal.
const AUDIO_SAMPLE_RATE = 24000;

const AGENT_IMAGE_URL =
  "https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/inf2-image-uploads/resized-image-MsYROR20dQfBG4KOLMe0pR7t34TSB0.jpg";
const CARTESIA_VOICE_ID = "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc";
const OPENAI_MODEL = "gpt-5.6-luna";

const SYSTEM_PROMPT = `You are Jess, an AI avatar powered by LemonSlice, talking with the user on a video call.
You appear as a friendly young woman with black hair.
Keep replies to three sentences or less, in plain spoken language with no lists, markdown or emojis.
If the user gets inappropriate, steer the conversation back to acceptable topics.`;

const REQUIRED_ENV = [
  "AGORA_APP_ID",
  "AGORA_APP_CERTIFICATE",
  "LEMONSLICE_API_KEY",
] as const;

type Env = Record<(typeof REQUIRED_ENV)[number], string>;

function readEnv(): Env {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing ${missing.join(", ")}. Set them in .env.local.`);
  }
  return Object.fromEntries(REQUIRED_ENV.map((name) => [name, process.env[name]!])) as Env;
}

function rtcToken(env: Env, channel: string, uid: number): string {
  return RtcTokenBuilder.buildTokenWithUid(
    env.AGORA_APP_ID,
    env.AGORA_APP_CERTIFICATE,
    channel,
    uid,
    RtcRole.PUBLISHER,
    TOKEN_TTL_SECONDS,
    TOKEN_TTL_SECONDS,
  );
}

/**
 * Agora's recommended REST auth: one token with RTC and RTM privileges for the agent's
 * channel and UID, sent as the Authorization header and as the agent's join token.
 * https://docs.agora.io/en/conversational-ai/rest-api/restful-authentication
 */
function agentToken(env: Env, channel: string): string {
  return ConvoAITokenBuilder.buildToken(
    env.AGORA_APP_ID,
    env.AGORA_APP_CERTIFICATE,
    channel,
    String(AGENT_UID),
    TOKEN_TTL_SECONDS,
  );
}

function authHeader(token: string): string {
  return `agora token="${token}"`;
}

export type CallSession = {
  appId: string;
  channel: string;
  uid: number;
  token: string;
  agentUid: number;
  avatarUid: number;
  agentId: string;
};

export async function startAgent(): Promise<CallSession> {
  const env = readEnv();
  const channel = `lemonslice-${randomUUID()}`;
  const token = agentToken(env, channel);

  const body = {
    name: channel,
    properties: {
      channel,
      token,
      agent_rtc_uid: String(AGENT_UID),
      remote_rtc_uids: [String(USER_UID)],
      // Leave this many seconds after the user leaves the channel.
      idle_timeout: 30,
      asr: { vendor: "ares", language: "en-US" },
      llm: {
        credential_mode: "managed",
        vendor: "openai",
        style: "openai",
        url: "https://api.openai.com/v1/chat/completions",
        system_messages: [{ role: "system", content: SYSTEM_PROMPT }],
        greeting_message: "Hi, I'm Jess. How can I help you today?",
        failure_message: "Sorry, I ran into a problem. Could you say that again?",
        max_history: 32,
        params: { model: OPENAI_MODEL, reasoning_effort: "none" },
      },
      tts: {
        credential_mode: "managed",
        vendor: "cartesia",
        params: {
          model_id: "sonic-3.6",
          voice: { mode: "id", id: CARTESIA_VOICE_ID },
          output_format: { container: "raw", sample_rate: AUDIO_SAMPLE_RATE },
          language: "en",
        },
      },
      avatar: {
        vendor: "generic",
        enable: true,
        params: {
          api_key: env.LEMONSLICE_API_KEY,
          api_base_url: "https://lemonslice.com/api/liveai/agora",
          avatar_id: "lemonslice",
          agent_image_url: AGENT_IMAGE_URL,
          agent_prompt: "A person talking.",
          aspect_ratio: "2x3",
          video_encoding: "H264",
          audio_sample_rate: AUDIO_SAMPLE_RATE,
          agora_uid: String(AVATAR_UID),
          agora_token: rtcToken(env, channel, AVATAR_UID),
        },
      },
    },
  };

  const res = await fetch(`${AGORA_API_BASE}/${env.AGORA_APP_ID}/join`, {
    method: "POST",
    headers: { Authorization: authHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { agent_id?: string; detail?: string; reason?: string };
  if (!res.ok || !data.agent_id) {
    throw new Error(`Agora couldn't start the agent: ${data.detail ?? data.reason ?? `HTTP ${res.status}`}`);
  }

  return {
    appId: env.AGORA_APP_ID,
    channel,
    uid: USER_UID,
    token: rtcToken(env, channel, USER_UID),
    agentUid: AGENT_UID,
    avatarUid: AVATAR_UID,
    agentId: data.agent_id,
  };
}

/** Stops the agent; Agora then ends the LemonSlice avatar session. */
export async function stopAgent(agentId: string, channel: string): Promise<void> {
  const env = readEnv();
  const res = await fetch(`${AGORA_API_BASE}/${env.AGORA_APP_ID}/agents/${encodeURIComponent(agentId)}/leave`, {
    method: "POST",
    headers: { Authorization: authHeader(agentToken(env, channel)) },
  });
  // 404: the agent already left (e.g. its idle timeout fired).
  if (!res.ok && res.status !== 404) {
    throw new Error(`Agora couldn't stop the agent (HTTP ${res.status})`);
  }
}
