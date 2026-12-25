//! The four recording qualities (chapters 5 and 9).
//!
//! Firmware counterparts: `beads/dsp/processor.h` (the table of rates),
//! `beads/dsp/delay_line.h` (how samples are stored), `beads/dsp/mu_law.h`,
//! `beads/dsp/granular_processor.h` (the feedback colouring) and
//! `beads/dsp/fx/wow_and_flutter.h`.

use std::f32::consts::TAU;

use crate::basics::OnePole;
use crate::delay_line::DelayLine;

/// Beads sets aside 768 kB of memory for the recording buffer.
const BUFFER_BITS: usize = 768 * 1000 * 8;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Quality {
    BrightDigital,
    ColdDigital,
    SunnyTape,
    ScorchedCassette,
}

impl Quality {
    /// How many samples per second the granular engine runs at.
    pub fn sample_rate(self) -> f32 {
        match self {
            Quality::BrightDigital => 48_000.0,
            Quality::ColdDigital => 32_000.0,
            Quality::SunnyTape | Quality::ScorchedCassette => 24_000.0,
        }
    }

    /// How many bits each recorded sample takes up in memory.
    pub fn bits(self) -> u32 {
        match self {
            Quality::BrightDigital => 16,
            Quality::ColdDigital | Quality::SunnyTape => 12,
            Quality::ScorchedCassette => 8,
        }
    }

    /// How many mono samples fit in the buffer. Fewer bits per sample and
    /// fewer samples per second both buy a longer recording.
    pub fn buffer_len(self) -> usize {
        BUFFER_BITS / self.bits() as usize
    }

    /// What a sample turns into after being stored in the buffer and read
    /// back. The real module packs integers into memory; we get the same
    /// sound by rounding the value and keeping it as a float.
    pub fn store(self, sample: f32) -> f32 {
        match self {
            Quality::BrightDigital => quantize(sample, 16),
            Quality::ColdDigital | Quality::SunnyTape => quantize(sample, 12),
            Quality::ScorchedCassette => mu_law_decode(mu_law_encode(sample)),
        }
    }

    /// The dry signal is degraded too, so dry and wet match in character.
    pub fn colour_dry(self, sample: f32) -> f32 {
        match self {
            Quality::BrightDigital | Quality::SunnyTape => sample,
            // Steps of 1/4096: one bit finer than the recording itself.
            Quality::ColdDigital => quantize(sample, 13),
            Quality::ScorchedCassette => mu_law_decode(mu_law_encode(sample)),
        }
    }

    /// How much treble survives each trip round the feedback loop
    /// (1.0 would keep all of it).
    pub fn feedback_brightness(self) -> f32 {
        match self.bits() {
            8 => 0.75,
            12 => 0.9,
            _ => 0.999,
        }
    }

    /// How hard the feedback loop is driven into soft clipping. `None`
    /// means the loop stays clean and relies on the limiter alone.
    pub fn feedback_drive(self) -> Option<f32> {
        match self.bits() {
            8 => Some(1.75),
            12 => Some(1.3),
            _ => None,
        }
    }
}

/// Round a -1..+1 sample to the nearest value an integer with `bits` bits
/// can hold.
pub fn quantize(sample: f32, bits: u32) -> f32 {
    let steps = (1_u32 << (bits - 1)) as f32;
    (sample * steps).round().clamp(-steps, steps - 1.0) / steps
}

/// Squeeze a sample into 8 bits using mu-law companding: quiet sounds get
/// fine steps, loud sounds get coarse ones. (The firmware uses the classic
/// telephone G.711 table; this is the smooth curve that table approximates.)
pub fn mu_law_encode(sample: f32) -> i8 {
    const MU: f32 = 255.0;
    let x = sample.clamp(-1.0, 1.0);
    let compressed = (1.0 + MU * x.abs()).ln() / (1.0 + MU).ln();
    (compressed.copysign(x) * 127.0).round() as i8
}

/// Undo `mu_law_encode`.
pub fn mu_law_decode(code: i8) -> f32 {
    const MU: f32 = 255.0;
    let y = code as f32 / 127.0;
    ((1.0 + MU).powf(y.abs()) - 1.0) / MU * y.signum()
}

/// The slow pitch wobble of a worn cassette: a very short delay whose length
/// drifts up and down. Because a moving read head changes pitch, the sound
/// goes slightly sharp and flat.
pub struct WowAndFlutter {
    lines: [DelayLine; 2],
    filters: [OnePole; 2],
    wow_phase: f32,
    flutter_phase: f32,
    sample_rate: f32,
}

impl WowAndFlutter {
    pub fn new(sample_rate: f32) -> Self {
        Self {
            lines: [DelayLine::new(128), DelayLine::new(128)],
            filters: [OnePole::default(), OnePole::default()],
            wow_phase: 0.0,
            flutter_phase: 0.0,
            sample_rate,
        }
    }

    pub fn process(&mut self, left: f32, right: f32) -> (f32, f32) {
        // Wow is slow and deep, flutter is faster and shallow.
        self.wow_phase = (self.wow_phase + 0.23 / self.sample_rate).fract();
        self.flutter_phase = (self.flutter_phase + 1.99 / self.sample_rate).fract();
        let wow = 0.5 + 0.5 * (TAU * self.wow_phase).sin();
        let flutter = 0.5 + 0.5 * (TAU * self.flutter_phase).sin();
        let delay = (2.0 + 105.0 * wow + 17.0 * flutter) as f64;

        let mut out = [0.0; 2];
        for (channel, input) in [left, right].into_iter().enumerate() {
            self.lines[channel].write(input);
            let wobbly = self.lines[channel].read_linear(delay);
            // A little treble loss, as on real tape.
            out[channel] = self.filters[channel].process(wobbly, 0.95);
        }
        (out[0], out[1])
    }
}
