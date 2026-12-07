import os
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException

LEMONSLICE_CREATE_ROOM_ENDPOINT = "https://lemonslice.com/api/liveai/rooms"

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env.local")
load_dotenv(PROJECT_ROOT / ".env")

app = FastAPI()


@app.post("/api/create-room")
async def create_room():
    agent_id = os.getenv("AGENT_ID")
    api_key = os.getenv("API_KEY")
    if not agent_id or not api_key:
        raise HTTPException(status_code=500, detail="Set AGENT_ID and API_KEY in .env")

    async with httpx.AsyncClient(timeout=30) as client:
        try:
            response = await client.post(
                LEMONSLICE_CREATE_ROOM_ENDPOINT,
                headers={"X-API-Key": api_key},
                json={"agent_id": agent_id},
            )
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="Could not reach LemonSlice") from exc

    if response.status_code >= 400:
        try:
            body = response.json()
        except ValueError:
            body = {}
        message = (body.get("error") or body.get("detail")) if isinstance(body, dict) else None
        raise HTTPException(
            status_code=502,
            detail=f"LemonSlice returned {response.status_code}: {message or 'room creation failed'}",
        )

    data = response.json()
    # The token lets the browser join the private Daily room.
    return {"room_url": data["room_url"], "token": data.get("token")}
