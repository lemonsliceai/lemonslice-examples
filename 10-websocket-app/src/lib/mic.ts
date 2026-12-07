export const MIC_SAMPLE_RATE = 16000;

export type MicCapture = {
  setMuted: (muted: boolean) => void;
  getLevel: () => number;
  stop: () => Promise<void>;
};

/** Captures the microphone as 16 kHz mono PCM16 chunks for the bridge socket. */
export async function startMicCapture(
  onChunk: (pcm16: ArrayBuffer) => void,
  { muted: initiallyMuted = false }: { muted?: boolean } = {},
): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  stream.getAudioTracks().forEach((track) => {
    track.enabled = !initiallyMuted;
  });

  // Native rate: Firefox throws if a mic stream is connected to a context
  // running at any other rate. The worklet resamples to MIC_SAMPLE_RATE.
  const context = new AudioContext();

  try {
    if (context.state === "suspended") await context.resume();
    await context.audioWorklet.addModule("/worklets/mic-processor.js");

    const source = context.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(context, "mic-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 1,
      processorOptions: { muted: initiallyMuted, targetSampleRate: MIC_SAMPLE_RATE },
    });

    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const levelBuffer = new Float32Array(analyser.fftSize);

    let muted = initiallyMuted;

    worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(event.data);

    source.connect(worklet);
    source.connect(analyser);

    return {
      setMuted(next: boolean) {
        muted = next;
        worklet.port.postMessage({ type: "mute", value: next });
        stream.getAudioTracks().forEach((track) => {
          track.enabled = !next;
        });
      },
      getLevel() {
        if (muted) return 0;
        analyser.getFloatTimeDomainData(levelBuffer);
        let sum = 0;
        for (let i = 0; i < levelBuffer.length; i++) sum += levelBuffer[i] * levelBuffer[i];
        return Math.min(1, Math.sqrt(sum / levelBuffer.length) * 4);
      },
      async stop() {
        worklet.port.onmessage = null;
        source.disconnect();
        worklet.disconnect();
        analyser.disconnect();
        stream.getTracks().forEach((track) => track.stop());
        await context.close();
      },
    };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    await context.close().catch(() => {});
    throw error;
  }
}

/** A short, user-facing explanation of why the microphone could not start. */
export function describeMicError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone access was blocked. Allow it in your browser and start a new call.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found.";
    case "NotReadableError":
      return "The microphone is in use by another app.";
    default:
      return error instanceof Error && error.message
        ? `Couldn't start the microphone: ${error.message}`
        : "Couldn't start the microphone.";
  }
}
