/**
 * Ask our backend to create a LemonSlice room. The backend holds the API key;
 * Vite proxies `/api` to it in development (see vite.config.ts).
 *
 * @returns {Promise<{ room_url: string, token?: string }>}
 */
export async function createRoom() {
  const response = await fetch("/api/create-room", { method: "POST" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.detail ?? `Could not create a room (${response.status})`);
  }
  return response.json();
}
