//! One grain: a replay head with its own volume curve (chapter 6).
//!
//! Firmware counterparts: `beads/dsp/delay_grain.h`, `beads/dsp/grain.h`,
//! `beads/dsp/voice_stealing_envelope.h`.

use crate::basics::smoothstep;
use crate::delay_line::DelayLine;
use crate::envelope::GrainEnvelope;

/// Grains stay at least this many samples away from the write head, and
/// fade out as they come closer than that.
pub const HEAD_SAFETY_ZONE: f64 = 256.0;

/// Everything that is decided at the moment a grain is born. Nothing here
/// changes for the rest of the grain's life.
pub struct GrainSpec {
    /// Where to start reading, in samples behind the write head.
    pub delay: f32,
    /// Playback speed. 1 = original pitch, 2 = an octave up, -1 = backwards.
    pub speed: f32,
    /// How long the grain lasts, in samples.
    pub duration: f32,
    /// The SHAPE knob, 0 to 1.
    pub shape: f32,
    /// Overall volume of this grain.
    pub gain: f32,
    /// 0 = hard left, 0.5 = centre, 1 = hard right.
    pub pan: f32,
    /// How long ago the grain really started, as a fraction of one sample.
    pub fractional_sample: f32,
}

pub struct Grain {
    /// Current distance behind the write head, in samples.
    delay: f64,
    speed: f64,
    envelope: GrainEnvelope,
    gain_left: f32,
    gain_right: f32,
    /// An extra fade used when this grain must make room for a new one.
    steal_gain: f32,
    steal_step: f32,
}

impl Default for Grain {
    fn default() -> Self {
        Self {
            delay: 0.0,
            speed: 1.0,
            envelope: GrainEnvelope::default(),
            gain_left: 0.0,
            gain_right: 0.0,
            steal_gain: 1.0,
            steal_step: 0.0,
        }
    }
}

impl Grain {
    pub fn is_done(&self) -> bool {
        self.envelope.is_done() || self.steal_gain <= 0.0
    }

    /// About how many more samples this grain will sound for: until its envelope
    /// ends or, if it is being faded out to make room, until that fade ends.
    pub fn remaining(&self) -> usize {
        if self.is_done() {
            return 0;
        }
        let envelope = self.envelope.remaining();
        let fade = if self.steal_step > 0.0 {
            self.steal_gain / self.steal_step
        } else {
            f32::INFINITY
        };
        envelope.min(fade).ceil() as usize
    }

    pub fn start(&mut self, line: &DelayLine, spec: GrainSpec, sample_rate: f32) {
        let capacity = line.len() as f32;
        let mut delay = spec.delay;
        let mut duration = spec.duration;

        // The write head moves forward one sample per sample. A grain
        // playing at speed 1 moves at the same pace, so it stays the same
        // distance behind. Only the *difference* in speed matters: a faster
        // grain closes the gap, a slower or reversed one falls behind.
        let closing_speed = spec.speed - if line.is_frozen() { 0.0 } else { 1.0 };
        delay -= spec.fractional_sample * closing_speed;

        if closing_speed != 0.0 {
            duration = duration.min(capacity / closing_speed.abs());
        }
        if closing_speed > 0.0 {
            // Start far enough back that we never catch up with the write head.
            delay = delay.max(duration * closing_speed);
        } else if closing_speed < 0.0 {
            // Start near enough that we never fall off the far end.
            delay = delay.min(capacity + duration * closing_speed);
        }

        self.delay = delay as f64;
        self.speed = spec.speed as f64;

        // Pan law: roughly constant loudness as the grain moves across.
        let pan = spec.pan;
        self.gain_left = (1.0 - pan) * (1.0 + pan) * spec.gain;
        self.gain_right = pan * (2.0 - pan) * spec.gain;

        self.envelope
            .start(duration, spec.shape, spec.fractional_sample, sample_rate);
        self.steal_gain = 1.0;
        self.steal_step = 0.0;
    }

    /// Ask the grain to be silent within `samples` samples. A grain that
    /// will have finished by then anyway is left alone.
    pub fn fade_out(&mut self, samples: usize) {
        if self.remaining() > samples {
            self.steal_step = 1.0 / samples.max(1) as f32;
        }
    }

    /// Produce this grain's contribution to the left and right outputs for
    /// one sample, and move its replay head.
    pub fn render(&mut self, line: &DelayLine) -> (f32, f32) {
        if self.is_done() {
            return (0.0, 0.0);
        }

        // Move the replay head. The write head has just advanced by one
        // sample too, unless the buffer is frozen.
        self.delay -= self.speed;
        if !line.is_frozen() {
            self.delay += 1.0;
        }

        // Stop if the grain has run into either end of the tape.
        let capacity = line.len() as f64;
        if self.delay < 0.0 || self.delay >= capacity {
            self.steal_gain = 0.0;
            return (0.0, 0.0);
        }

        // Fade out near the ends, so that stopping there is silent.
        let distance_to_end = self.delay.min(capacity - self.delay);
        let edge_fade = smoothstep((distance_to_end / HEAD_SAFETY_ZONE) as f32);

        self.steal_gain -= self.steal_step;
        let volume = self.envelope.next_value() * self.steal_gain.max(0.0) * edge_fade;
        let sample = line.read(self.delay) * volume;
        (sample * self.gain_left, sample * self.gain_right)
    }
}
