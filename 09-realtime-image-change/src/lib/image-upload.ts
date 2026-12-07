/** Match agent TARGET_IMAGE_* — keeps LiveKit data packets under the 64KB limit. */
const TARGET_WIDTH = 368;
const TARGET_HEIGHT = 560;
/** Tried in order until the encoded image fits under MAX_BASE64_CHARS. */
const JPEG_QUALITIES = [0.85, 0.7, 0.55, 0.4];
/** Leaves room for the rest of the JSON message inside LiveKit's 64KB data packet limit. */
const MAX_BASE64_CHARS = 60_000;

/**
 * Decode a File, center-crop to 2:3 portrait, JPEG-encode, return raw base64.
 * LiveKit `publishData` rejects payloads over 64KB, so uploads must be compressed
 * before they cross the data channel (LemonSlice still receives image_base64 via the agent).
 */
export async function fileToUploadBase64(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    const targetRatio = TARGET_WIDTH / TARGET_HEIGHT;
    const srcRatio = srcW / srcH;

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > targetRatio) {
      sw = Math.round(srcH * targetRatio);
      sx = Math.round((srcW - sw) / 2);
    } else {
      sh = Math.round(srcW / targetRatio);
      sy = Math.round((srcH - sh) / 2);
    }

    const canvas = document.createElement("canvas");
    canvas.width = TARGET_WIDTH;
    canvas.height = TARGET_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create canvas for image upload");
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, TARGET_WIDTH, TARGET_HEIGHT);

    for (const quality of JPEG_QUALITIES) {
      const base64 = await encodeJpegBase64(canvas, quality);
      if (base64.length <= MAX_BASE64_CHARS) return base64;
    }
    throw new Error("This image is too detailed to send. Try a simpler image or a URL.");
  } finally {
    bitmap.close();
  }
}

async function encodeJpegBase64(canvas: HTMLCanvasElement, quality: number): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to encode JPEG"))),
      "image/jpeg",
      quality,
    );
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
