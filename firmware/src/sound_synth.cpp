#include "sound_synth.h"

#include <math.h>
#include <string.h>

namespace sound {
namespace {

constexpr float kPi = 3.14159265358979323846f;
constexpr float kTwoPi = 2.0f * kPi;
constexpr float kMaxHarmonicHz = 6800.0f;  // Stay safely below 8 kHz Nyquist.
constexpr size_t kLeadSilenceMs = 20;      // 320 zero samples let the amp settle.
constexpr size_t kTailSilenceMs = 15;      // 240 zero samples before amp mute.
constexpr float kAttackMs = 4.0f;
constexpr float kReleaseMs = 10.0f;

struct Voice {
  uint16_t start_ms;
  uint16_t dur_ms;
  float freq;
  float gain;
  float bright;
  float decay;
};

size_t MsToSamples(size_t ms) {
  return static_cast<size_t>(kSampleRate) * ms / 1000;
}

float VoiceSample(const Voice& v, size_t sample_idx) {
  const size_t start = MsToSamples(v.start_ms);
  const size_t dur = MsToSamples(v.dur_ms);
  if (sample_idx < start || sample_idx >= start + dur || dur == 0) {
    return 0.0f;
  }
  const size_t local = sample_idx - start;
  const float t = static_cast<float>(local) / static_cast<float>(kSampleRate);

  // Smooth 4 ms half-cosine attack and 10 ms release prevent clicks.
  float env = 1.0f;
  const size_t attack = static_cast<size_t>(kAttackMs * kSampleRate / 1000.0f);
  const size_t release = static_cast<size_t>(kReleaseMs * kSampleRate / 1000.0f);
  if (attack > 0 && local < attack) {
    env *= 0.5f - 0.5f * cosf(kPi * static_cast<float>(local) / static_cast<float>(attack));
  }
  if (release > 0 && local + release >= dur) {
    const size_t rem = dur - 1 - local;
    env *= 0.5f - 0.5f * cosf(kPi * static_cast<float>(rem) / static_cast<float>(release));
  }

  // Three-harmonic marimba/chime synthesis; higher partials decay faster.
  const float w1 = 1.0f;
  const float w2 = (v.freq * 2.0f < kMaxHarmonicHz) ? (0.26f * v.bright) : 0.0f;
  const float w3 = (v.freq * 3.0f < kMaxHarmonicHz) ? (0.07f * v.bright) : 0.0f;
  float y = w1 * sinf(kTwoPi * v.freq * t) * expf(-v.decay * t);
  if (w2 > 0.0f) {
    y += w2 * sinf(kTwoPi * (v.freq * 2.0f) * t) * expf(-v.decay * 2.3f * t);
  }
  if (w3 > 0.0f) {
    y += w3 * sinf(kTwoPi * (v.freq * 3.0f) * t) * expf(-v.decay * 4.0f * t);
  }
  const float norm = w1 + w2 + w3;
  return (y / norm) * env * v.gain;
}

size_t RenderVoices(const Voice* voices, size_t count, uint8_t volume,
                    int16_t* out, size_t cap) {
  if (voices == nullptr || count == 0 || out == nullptr || volume == 0) {
    return 0;
  }
  size_t end_ms = 0;
  for (size_t i = 0; i < count; i++) {
    const size_t ve = static_cast<size_t>(voices[i].start_ms) + voices[i].dur_ms;
    if (ve > end_ms) end_ms = ve;
  }
  const size_t lead = MsToSamples(kLeadSilenceMs);
  const size_t tail = MsToSamples(kTailSilenceMs);
  size_t total = MsToSamples(end_ms) + tail;
  if (total > cap) total = cap;
  if (total <= lead + tail) {
    memset(out, 0, total * sizeof(int16_t));
    return total;
  }

  // Zero-allocate direct sample mixing so ESP32 loopTask stack stays tiny.
  const float amp = static_cast<float>(Amplitude(volume));
  const size_t active_end = total - tail;
  for (size_t i = 0; i < lead; i++) {
    out[i] = 0;
  }
  for (size_t i = lead; i < active_end; i++) {
    float mix = 0.0f;
    for (size_t vi = 0; vi < count; vi++) {
      mix += VoiceSample(voices[vi], i);
    }
    if (mix > 1.0f) mix = 1.0f;
    if (mix < -1.0f) mix = -1.0f;
    out[i] = static_cast<int16_t>(lroundf(mix * amp));
  }
  for (size_t i = active_end; i < total; i++) {
    out[i] = 0;
  }
  return total;
}

constexpr Voice kCheckVoices[] = {
    {20, 80, 784.00f, 0.52f, 0.70f, 5.5f},    // G5 warm tap
    {66, 140, 1174.66f, 0.78f, 0.85f, 4.6f},  // D6 rising marimba
};

constexpr Voice kUncheckVoices[] = {
    {20, 70, 987.77f, 0.45f, 0.45f, 6.0f},   // B5 soft tap
    {60, 130, 739.99f, 0.62f, 0.35f, 5.0f},  // F#5 gentle drop
};

constexpr Voice kDoneVoices[] = {
    {20, 320, 1046.50f, 0.38f, 0.60f, 3.6f},  // C6
    {105, 350, 1318.51f, 0.41f, 0.60f, 3.4f}, // E6
    {190, 400, 1567.98f, 0.44f, 0.60f, 3.2f}, // G6
    {280, 460, 2093.00f, 0.43f, 0.65f, 3.0f}, // C7
    {280, 440, 784.00f, 0.19f, 0.30f, 3.0f},  // G5 warm pad
};

constexpr Voice kAlarmVoices[] = {
    // Pair 1: E6 -> B5 chime with soft B6 shimmer.
    {20, 360, 1318.51f, 0.62f, 0.75f, 3.4f},
    {115, 400, 987.77f, 0.48f, 0.55f, 3.0f},
    {115, 280, 1975.53f, 0.10f, 0.35f, 5.0f},
    // Pair 2.
    {640, 360, 1318.51f, 0.62f, 0.75f, 3.4f},
    {735, 400, 987.77f, 0.48f, 0.55f, 3.0f},
    {735, 280, 1975.53f, 0.10f, 0.35f, 5.0f},
    // Pair 3 (slightly warmer, longer ring).
    {1260, 420, 1318.51f, 0.65f, 0.75f, 3.1f},
    {1355, 550, 987.77f, 0.52f, 0.55f, 2.7f},
    {1355, 320, 1975.53f, 0.10f, 0.35f, 4.8f},
};

}  // namespace

int16_t Envelope(size_t i, size_t n) {
  if (n == 0 || i >= n) return 0;
  // Raised cosine over the whole note: 0 at both ends, 1 in the middle.
  const float t = static_cast<float>(i) / static_cast<float>(n - 1);
  const float w = 0.5f - 0.5f * cosf(kTwoPi * t);
  return static_cast<int16_t>(w * 32767.0f);
}

int16_t Amplitude(uint8_t volume) {
  if (volume == 0) return 0;
  if (volume > 100) volume = 100;
  // Perceptual power curve with ~15% speaker headroom to avoid distortion.
  const float norm = static_cast<float>(volume) / 100.0f;
  return static_cast<int16_t>(lroundf(powf(norm, 1.5f) * 28000.0f));
}

size_t Render(Cue cue, uint8_t volume, int16_t* out, size_t cap) {
  if (out == nullptr || volume == 0) return 0;
  switch (cue) {
    case Cue::kCheck:
      return RenderVoices(kCheckVoices, sizeof(kCheckVoices) / sizeof(kCheckVoices[0]), volume, out, cap);
    case Cue::kUncheck:
      return RenderVoices(kUncheckVoices, sizeof(kUncheckVoices) / sizeof(kUncheckVoices[0]), volume, out, cap);
    case Cue::kDone:
      return RenderVoices(kDoneVoices, sizeof(kDoneVoices) / sizeof(kDoneVoices[0]), volume, out, cap);
    case Cue::kAlarm:
      return RenderVoices(kAlarmVoices, sizeof(kAlarmVoices) / sizeof(kAlarmVoices[0]), volume, out, cap);
    case Cue::kNone:
    default:
      return 0;
  }
}

}  // namespace sound
