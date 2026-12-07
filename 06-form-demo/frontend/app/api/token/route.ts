import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";

/** Same value as agent `LIVEKIT_AGENT_NAME` — requests this worker via explicit dispatch. */
const DEFAULT_AGENT_NAME = "form-demo";

// Every request must mint a fresh room + token; never prerender or cache this route.
export const dynamic = "force-dynamic";

export async function GET() {
  const livekitUrl = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const livekitAgentName = process.env.LIVEKIT_AGENT_NAME || DEFAULT_AGENT_NAME;

  if (!livekitUrl || !apiKey || !apiSecret) {
    return NextResponse.json(
      { error: "Missing LIVEKIT_URL, LIVEKIT_API_KEY, or LIVEKIT_API_SECRET" },
      { status: 500 },
    );
  }

  // Room and identity are always generated here so a caller can't mint a token into someone else's room.
  const roomName = `form-demo-${randomBytes(8).toString("hex")}`;
  const identity = `web-${randomBytes(6).toString("hex")}`;

  const at = new AccessToken(apiKey, apiSecret, { identity });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });
  at.roomConfig = new RoomConfiguration({
    // Deliver the avatar's audio and video as one stream so the browser keeps them lip-synced.
    syncStreams: true,
    agents: [new RoomAgentDispatch({ agentName: livekitAgentName })],
  });

  const token = await at.toJwt();
  return NextResponse.json({ token, url: livekitUrl, roomName, identity });
}
