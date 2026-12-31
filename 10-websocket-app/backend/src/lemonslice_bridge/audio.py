"""PCM16 / mu-law helpers for translating between ElevenLabs and LemonSlice.

ElevenLabs agents may be configured for any `pcm_*` rate or `ulaw_8000`; the
LemonSlice tunnel only speaks PCM16, so mu-law has to be decoded here.
"""

from __future__ import annotations

import array
import sys
from dataclasses import dataclass

# Microphone audio between the browser, the bridge and the agent.
BRIDGE_SAMPLE_RATE = 16000
# The agent's speech, as sent to LemonSlice: the highest rate it accepts.
AGENT_SAMPLE_RATE = 24000
_IS_BIG_ENDIAN = sys.byteorder == "big"
_MULAW_BIAS = 0x84
_MULAW_CLIP = 32635


def _build_mulaw_decode_table() -> tuple[int, ...]:
    table = []
    for byte in range(256):
        value = ~byte & 0xFF
        mantissa = value & 0x0F
        exponent = (value >> 4) & 0x07
        sign = value & 0x80
        magnitude = ((mantissa << 3) + _MULAW_BIAS) << exponent
        magnitude -= _MULAW_BIAS
        table.append(-magnitude if sign else magnitude)
    return tuple(table)


_MULAW_DECODE_TABLE = _build_mulaw_decode_table()

#: Maps the top bits of a biased magnitude to a G.711 mu-law segment.
_MULAW_EXPONENT_TABLE = tuple(
    [0] * 2 + [1] * 2 + [2] * 4 + [3] * 8 + [4] * 16 + [5] * 32 + [6] * 64 + [7] * 128
)


@dataclass(frozen=True)
class AudioFormat:
    encoding: str  # "pcm" | "ulaw"
    sample_rate: int

    @property
    def is_mulaw(self) -> bool:
        return self.encoding == "ulaw"


def parse_audio_format(raw: str | None, *, default_sample_rate: int = 16000) -> AudioFormat:
    if not raw:
        return AudioFormat("pcm", default_sample_rate)

    encoding, separator, rate = raw.partition("_")
    encoding = encoding.lower()
    if encoding not in ("pcm", "ulaw") or not separator:
        raise ValueError(f"Unsupported ElevenLabs audio format: {raw!r}")
    try:
        sample_rate = int(rate)
    except ValueError as exc:
        raise ValueError(f"Unsupported ElevenLabs audio format: {raw!r}") from exc
    if sample_rate <= 0:
        raise ValueError(f"Unsupported ElevenLabs audio format: {raw!r}")
    return AudioFormat(encoding, sample_rate)


def mulaw_to_pcm16(payload: bytes) -> bytes:
    samples = array.array("h", (_MULAW_DECODE_TABLE[byte] for byte in payload))
    _ensure_little_endian(samples)
    return samples.tobytes()


def pcm16_to_mulaw(payload: bytes) -> bytes:
    samples = _samples_from_pcm16(payload)
    encoded = bytearray(len(samples))
    for index, sample in enumerate(samples):
        sign = 0x80 if sample < 0 else 0x00
        magnitude = min(abs(sample), _MULAW_CLIP) + _MULAW_BIAS
        exponent = _MULAW_EXPONENT_TABLE[(magnitude >> 7) & 0xFF]
        mantissa = (magnitude >> (exponent + 3)) & 0x0F
        encoded[index] = ~(sign | (exponent << 4) | mantissa) & 0xFF
    return bytes(encoded)


class PCM16Resampler:
    """Streaming linear-interpolation resampler for mono PCM16.

    Carries the last sample and the fractional read position across chunks, so
    a stream split into arbitrary chunks resamples without clicks at the seams.
    No anti-aliasing filter: fine for speech, and it keeps a native DSP
    dependency out of the bridge.
    """

    def __init__(self, from_rate: int, to_rate: int) -> None:
        if from_rate <= 0 or to_rate <= 0:
            raise ValueError("Sample rates must be positive")
        self.from_rate = from_rate
        self.to_rate = to_rate
        self._step = from_rate / to_rate
        self.reset()

    def reset(self) -> None:
        self._previous: int | None = None
        self._position = 0.0

    def process(self, payload: bytes) -> bytes:
        if self.from_rate == self.to_rate or not payload:
            return payload

        samples = _samples_from_pcm16(payload)
        if len(samples) == 0:
            return b""
        # Index 0 is the previous chunk's last sample, so interpolation spans the seam.
        source = samples if self._previous is None else array.array("h", [self._previous]) + samples
        last = len(source) - 1

        resampled = array.array("h")
        position = self._position
        while position <= last:
            left = int(position)
            right = min(left + 1, last)
            value = source[left] + (source[right] - source[left]) * (position - left)
            resampled.append(_clamp_pcm16(round(value)))
            position += self._step

        self._previous = source[last]
        self._position = position - last

        _ensure_little_endian(resampled)
        return resampled.tobytes()


def pcm16_duration_ms(payload: bytes, sample_rate: int) -> float:
    if sample_rate <= 0:
        return 0.0
    return (len(payload) / 2) / sample_rate * 1000.0


def to_bridge_pcm16(payload: bytes, source_format: AudioFormat, resampler: PCM16Resampler) -> bytes:
    pcm = mulaw_to_pcm16(payload) if source_format.is_mulaw else payload
    return resampler.process(pcm)


def from_bridge_pcm16(
    payload: bytes, target_format: AudioFormat, resampler: PCM16Resampler
) -> bytes:
    pcm = resampler.process(payload)
    return pcm16_to_mulaw(pcm) if target_format.is_mulaw else pcm


def _samples_from_pcm16(payload: bytes) -> array.array:
    usable = len(payload) - (len(payload) % 2)
    samples = array.array("h")
    samples.frombytes(payload[:usable])
    _ensure_little_endian(samples)
    return samples


def _ensure_little_endian(samples: array.array) -> None:
    if _IS_BIG_ENDIAN:
        samples.byteswap()


def _clamp_pcm16(value: int) -> int:
    return max(-32768, min(32767, value))
