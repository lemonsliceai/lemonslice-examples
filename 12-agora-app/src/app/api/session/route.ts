import { NextResponse } from "next/server";
import { startAgent } from "@/lib/agora-agent";

// Starts a call: a new channel, an Agora agent with a LemonSlice avatar, and a token for the browser.
// Add your own auth before deploying; each call starts paid agent and avatar sessions.
export async function POST() {
  try {
    return NextResponse.json(await startAgent());
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't start the call." }, { status: 500 });
  }
}
