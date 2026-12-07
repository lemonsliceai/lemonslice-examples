import { NextRequest, NextResponse } from "next/server";
import { stopAgent } from "@/lib/agora-agent";

// Ends a call. The browser calls this on hang-up and when the page closes (via sendBeacon).
export async function POST(request: NextRequest) {
  const parsed: unknown = await request.json().catch(() => null);
  const body = (parsed && typeof parsed === "object" ? parsed : {}) as { agentId?: unknown; channel?: unknown };
  if (typeof body.agentId !== "string" || !body.agentId || typeof body.channel !== "string" || !body.channel) {
    return NextResponse.json({ error: "Missing agentId or channel" }, { status: 400 });
  }
  try {
    await stopAgent(body.agentId, body.channel);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Couldn't stop the agent." }, { status: 502 });
  }
}
