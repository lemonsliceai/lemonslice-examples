// The AudioContext runs at the device's native rate (Firefox refuses to
// connect a microphone stream to a context running at any other rate), so the
// conversion to the bridge's rate happens here.
const CHUNK_MS = 50;

class MicProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const processorOptions = (options && options.processorOptions) || {};
    const targetSampleRate = processorOptions.targetSampleRate || 16000;
    this._buffer = new Int16Array((targetSampleRate * CHUNK_MS) / 1000);
    this._offset = 0;
    this._muted = Boolean(processorOptions.muted);

    // `sampleRate` is the context's rate, a global in the worklet scope.
    this._ratio = sampleRate / targetSampleRate;
    this._phase = 0;
    this._sum = 0;
    this._count = 0;
    this._last = 0;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === "mute") {
        this._muted = Boolean(event.data.value);
      }
    };
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;

    for (let i = 0; i < input.length; i++) {
      this._sum += input[i];
      this._count += 1;
      this._phase += 1;
      // Each output sample is the mean of the input samples in its window,
      // a cheap low-pass that keeps the downsampling from aliasing.
      while (this._phase >= this._ratio) {
        this._phase -= this._ratio;
        if (this._count > 0) {
          this._last = this._sum / this._count;
          this._sum = 0;
          this._count = 0;
        }
        this._push(this._last);
      }
    }

    return true;
  }

  _push(value) {
    // Keep streaming silence while muted so the agent's turn detection does
    // not see the audio stream stall.
    const sample = this._muted ? 0 : Math.max(-1, Math.min(1, value));
    this._buffer[this._offset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;

    if (this._offset === this._buffer.length) {
      const chunk = this._buffer.slice();
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
      this._offset = 0;
    }
  }
}

registerProcessor("mic-processor", MicProcessor);
