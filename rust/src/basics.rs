//! Small building blocks used everywhere (chapter 3).
//!
//! Firmware counterparts: `stmlib/dsp/dsp.h`, `stmlib/dsp/units.h`,
//! `beads/dsp/limiter.h`.

use std::f32::consts::TAU;

/// Convert a pitch interval in semitones to a frequency (or speed) ratio.
/// +12 semitones is one octave up, which doubles the frequency.
pub fn semitones_to_ratio(semitones: f32) -> f32 {
    2.0_f32.powf(semitones / 12.0)
}

/// An S-shaped curve from 0 to 1 that starts and ends flat.
/// Used for every fade that must not click.
pub fn smoothstep(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// Squash a signal so that it never exceeds -1..+1, bending gently instead
/// of cutting off flat. This is what gives the tape settings their warmth.
pub fn soft_clip(x: f32) -> f32 {
    if x < -3.0 {
        -1.0
    } else if x > 3.0 {
        1.0
    } else {
        x * (27.0 + x * x) / (27.0 + 9.0 * x * x)
    }
}

/// The simplest low-pass filter: every sample, move a fraction of the way
/// from where we are to where the input is.
///
/// A `coefficient` of 1.0 follows the input exactly (no filtering);
/// a small coefficient follows it lazily (a lot of smoothing).
#[derive(Default)]
pub struct OnePole {
    state: f32,
}

impl OnePole {
    pub fn process(&mut self, input: f32, coefficient: f32) -> f32 {
        self.state += coefficient * (input - self.state);
        self.state
    }
}

/// Removes a constant offset ("DC") from a signal: low-pass it to find the
/// slow-moving part, then subtract that part.
pub struct DcBlocker {
    slow_part: OnePole,
    coefficient: f32,
}

impl DcBlocker {
    pub fn new(cutoff_hz: f32, sample_rate: f32) -> Self {
        Self {
            slow_part: OnePole::default(),
            coefficient: (TAU * cutoff_hz / sample_rate).min(1.0),
        }
    }

    pub fn process(&mut self, input: f32) -> f32 {
        input - self.slow_part.process(input, self.coefficient)
    }
}

/// Turns the volume down when the signal gets too loud.
///
/// It tracks how loud the signal has recently been (rising fast, falling
/// slowly), and when that level is above the ceiling it returns a gain
/// below 1 that brings the level back to the ceiling.
pub struct Limiter {
    peak: f32,
    smoothed_peak: f32,
    release: f32,
    ceiling: f32,
}

impl Limiter {
    /// `release` is how fast the tracked level falls back, per sample.
    pub fn new(release: f32, ceiling: f32) -> Self {
        Self {
            peak: 0.5,
            smoothed_peak: 0.5,
            release,
            ceiling,
        }
    }

    /// Feed the current loudness, get back the gain to multiply by.
    pub fn gain(&mut self, level: f32) -> f32 {
        let level = level.abs().min(40.0);
        follow(&mut self.peak, level, 0.1, self.release);
        follow(&mut self.smoothed_peak, self.peak, 0.5, self.release);
        if self.smoothed_peak <= self.ceiling {
            1.0
        } else {
            self.ceiling / self.smoothed_peak
        }
    }
}

/// Like a one-pole filter, but with different speeds for going up and down.
fn follow(state: &mut f32, target: f32, up: f32, down: f32) {
    let error = target - *state;
    *state += error * if error > 0.0 { up } else { down };
}

/// A tiny random number generator (xorshift), so the crate needs no
/// dependencies and every run produces the same sound.
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u32) -> Self {
        Self(seed.max(1))
    }

    /// A random number in 0..1.
    pub fn uniform(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x >> 8) as f32 / 16_777_216.0
    }

    /// A random number in -1..+1.
    pub fn bipolar(&mut self) -> f32 {
        2.0 * self.uniform() - 1.0
    }
}
