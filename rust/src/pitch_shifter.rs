//! The rotary-head pitch shifter used in delay mode (chapter 10).
//!
//! Firmware counterpart: `beads/dsp/tap.h`.

use crate::delay_line::DelayLine;

/// Changes pitch without changing speed, in real time.
///
/// A replay head that keeps moving towards the write head plays faster, so
/// higher. But it soon runs out of tape. The trick is to use two heads half
/// a window apart, and cross-fade between them: each head is silent at the
/// moment it jumps back to the start of its sweep.
pub struct RotaryPitchShifter {
    /// How far the first head is into its sweep, in samples.
    sweep: f64,
    window: f64,
}

impl RotaryPitchShifter {
    /// Beads sweeps each head over 2048 samples.
    pub fn new(window: usize) -> Self {
        Self {
            sweep: 0.0,
            window: window as f64,
        }
    }

    /// Read from `line` about `delay` samples back, shifted by `ratio`
    /// (2.0 = an octave up, 0.5 = an octave down).
    pub fn process(&mut self, line: &DelayLine, delay: f64, ratio: f64) -> f32 {
        // Each sample, the heads drift by the difference in speed.
        self.sweep = (self.sweep + ratio - 1.0).rem_euclid(self.window);

        let half = self.window / 2.0;
        let base = (delay + half).max(self.window + 3.0);
        let head_1 = line.read(base - self.sweep);
        let head_2 = line.read(base - (self.sweep + half) % self.window);

        // A triangle: 0 when head 1 jumps, 1 when it is mid-sweep.
        let t = (self.sweep / self.window) as f32;
        let head_1_gain = if t < 0.5 { 2.0 * t } else { 2.0 - 2.0 * t };
        head_2 + (head_1 - head_2) * head_1_gain
    }
}
