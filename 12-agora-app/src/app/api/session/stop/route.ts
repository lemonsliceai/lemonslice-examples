import { NextRequest, NextResponse } from "next/server";
import { stopAgent } from "@/lib/agora-agent";

// Ends a call. The browser calls this on hang-up and when the page closes (via sendBeacon).
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { agentId?: unknown };
  if (typeof body.agentId !== "string" || !body.agentId) {
    return NextResponse.json({ error: "Missing agentId" }, { status: 400 });
  }
  try {
    await stopAgent(body.agentId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Couldn't stop the agent." }, { status: 502 });
  }
}
