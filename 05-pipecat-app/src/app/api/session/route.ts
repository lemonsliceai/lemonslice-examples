import { NextRequest, NextResponse } from "next/server";
import { BACKEND_BASE_URL } from "@/lib/pipecat-backend";
const DAILY_API_KEY = process.env.DAILY_API_KEY;
const DAILY_API_BASE_URL = "https://api.daily.co/v1";

async function createDailyRoom() {
  if (!DAILY_API_KEY) throw new Error("Missing DAILY_API_KEY");
  const roomName = `lemonslice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const response = await fetch(`${DAILY_API_BASE_URL}/rooms`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DAILY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: roomName,
      properties: {
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
        eject_at_room_exp: true,
      },
    }),
    cache: "no-store",
  });

  const payload = await response.json();
  if (!response.ok || !payload?.url || !payload?.name) {
    throw new Error(`Failed creating Daily room: ${JSON.stringify(payload)}`);
  }
  return { roomUrl: payload.url as string, roomName: payload.name as string };
}

async function createDailyToken(roomName: string) {
  if (!DAILY_API_KEY) throw new Error("Missing DAILY_API_KEY");
  const response = await fetch(`${DAILY_API_BASE_URL}/meeting-tokens`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DAILY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      properties: {
        room_name: roomName,
        is_owner: true,
      },
    }),
    cache: "no-store",
  });

  const payload = await response.json();
  if (!response.ok || !payload?.token) {
    throw new Error(`Failed creating Daily token: ${JSON.stringify(payload)}`);
  }
  return payload.token as string;
}

async function tryDeleteDailyRoom(roomName: string) {
  if (!DAILY_API_KEY) return;
  try {
    await fetch(`${DAILY_API_BASE_URL}/rooms/${encodeURIComponent(roomName)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${DAILY_API_KEY}` },
      cache: "no-store",
    });
  } catch {
    // Best-effort cleanup for this example; room still expires via `exp`.
  }
}

export async function POST() {
  let cleanupRoomName: string | null = null;
  try {
    const { roomUrl, roomName } = await createDailyRoom();
    cleanupRoomName = roomName;
    const token = await createDailyToken(roomName);

    const response = await fetch(`${BACKEND_BASE_URL}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        daily_room_url: roomUrl,
        daily_token: token,
      }),
      cache: "no-store",
    });

    const payload = await response.json();
    if (!response.ok) {
      await tryDeleteDailyRoom(cleanupRoomName);
      cleanupRoomName = null;
      return NextResponse.json(payload, { status: response.status });
    }

    cleanupRoomName = null;
    return NextResponse.json({
      session_id: payload.session_id,
      room_url: payload.room_url ?? roomUrl,
      token,
    });
  } catch (error) {
    if (cleanupRoomName) await tryDeleteDailyRoom(cleanupRoomName);
    return NextResponse.json(
      {
        error: "Failed to start Pipecat session",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const sessionId = typeof body?.session_id === "string" ? body.session_id : "";
  if (!sessionId) {
    return NextResponse.json({ error: "session_id is required" }, { status: 400 });
  }

  try {
    const response = await fetch(`${BACKEND_BASE_URL}/session/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      cache: "no-store",
    });

    const payload = await response.json();
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Failed to stop Pipecat session",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
