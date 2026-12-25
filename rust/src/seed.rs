//! Deciding when grains are born (chapter 7).
//!
//! Firmware counterpart: `beads/dsp/trigger_generator.cc`. Only the latched
//! mode is modelled: grains are seeded continuously at a rate set by DENSITY.

use crate::basics::{Rng, semitones_to_ratio};

/// The fastest rate at which grains are seeded: the note C3.
pub const MAX_SEED_HZ: f32 = 130.812_78;

/// A request to start one grain.
pub struct Seed {
    /// How long ago the grain should really have started, as a fraction of
    /// one sample (0..1).
    pub fractional_sample: f32,
    /// True when seeds arrive at a steady rate, false when randomly.
    pub regular: bool,
    /// How many samples from now the next seed is due, if DENSITY is left
    /// alone. The grain pool uses this to have a free slot ready in time.
    pub samples_until_next: f32,
}

pub struct Seeder {
    /// A ramp that climbs from 0 to 1; a grain is seeded each time it wraps.
    phase: f32,
    /// A random stretch applied to the current interval (random mode only).
    stretch: f32,
    sample_rate: f32,
}

impl Seeder {
    pub fn new(sample_rate: f32) -> Self {
        Self {
            phase: 0.0,
            stretch: 1.0,
            sample_rate,
        }
    }

    /// The seeding rate in Hz for a DENSITY knob position, and whether the
    /// timing is random. `None` in the dead zone around 12 o'clock.
    pub fn rate(density: f32) -> Option<(f32, bool)> {
        if density < 0.48 {
            // Left half: steady. Each 1/16 of the knob doubles the rate.
            Some((MAX_SEED_HZ * semitones_to_ratio(-density * 192.0), false))
        } else if density > 0.52 {
            // Right half: random, with the same kind of scale.
            let hz = 0.5 * MAX_SEED_HZ * semitones_to_ratio(-(1.0 - density) * 192.0);
            Some((hz, true))
        } else {
            None
        }
    }

    /// Call once per sample. Returns a seed when a grain should start now.
    pub fn tick(&mut self, density: f32, rng: &mut Rng) -> Option<Seed> {
        let (hz, random) = Self::rate(density)?;
        if !random {
            self.stretch = 1.0;
        }
        let step = self.step(hz);
        self.phase += step;
        if self.phase < 1.0 {
            return None;
        }

        // The ramp crossed 1 somewhere between the previous sample and this
        // one. The overshoot tells us exactly where.
        self.phase -= 1.0;
        let fractional_sample = self.phase / step;

        if random {
            // Draw the length of the next interval. Taking the logarithm of
            // a uniform random number gives the waiting times of events that
            // happen "at random", like raindrops.
            self.stretch = -1.0 / log_one_minus_x(0.1 + 0.9 * rng.uniform());
        }
        Some(Seed {
            fractional_sample,
            regular: !random,
            // The ramp has just started its next lap, at the speed it will
            // keep, so it already knows how long that lap will take.
            samples_until_next: (1.0 - self.phase) / self.step(hz),
        })
    }

    /// How far the ramp climbs per sample.
    fn step(&self, hz: f32) -> f32 {
        (hz / self.sample_rate * self.stretch).clamp(0.000_001, 0.25)
    }
}

/// A cheap approximation of ln(1 - x). Being an approximation, it also keeps
/// the longest interval from growing without limit as x approaches 1.
fn log_one_minus_x(x: f32) -> f32 {
    -x * (1.0 + x * (0.5 + x * (0.3333 + x * 0.25)))
}
