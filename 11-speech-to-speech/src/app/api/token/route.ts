import { randomUUID } from "node:crypto";
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";
import { type NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Mints a token for a new room and dispatches the agent to it.
 *
 * Every call gets a fresh room and identity, so the browser can't join someone else's call.
 * Add your own auth here before deploying.
 */
export async function POST(request: NextRequest) {
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  const agentName = (process.env.AGENT_NAME ?? "").trim();

  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    return NextResponse.json(
      { error: "Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET" },
      { status: 500 },
    );
  }
  if (!agentName) {
    return NextResponse.json({ error: "Missing AGENT_NAME. Set it in .env.local." }, { status: 500 });
  }

  const parsed: unknown = await request.json().catch(() => null);
  const body = (parsed && typeof parsed === "object" ? parsed : {}) as { supports_vp9?: unknown };
  const roomName = `room-${randomUUID()}`;
  const identity = `user-${randomUUID().slice(0, 8)}`;

  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name: identity,
    ttl: "1h",
  });
  at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true });
  at.roomConfig = new RoomConfiguration({
    // Keeps the avatar's lips in sync with its voice on jittery networks.
    syncStreams: true,
    agents: [
      new RoomAgentDispatch({
        agentName,
        // Read by the agent as job metadata.
        metadata: JSON.stringify({ supports_vp9: body.supports_vp9 === true }),
      }),
    ],
  });

  return NextResponse.json({ token: await at.toJwt(), serverUrl: LIVEKIT_URL });
}
