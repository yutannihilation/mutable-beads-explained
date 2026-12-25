//! Many grains at once (chapters 4, 6 and 7).
//!
//! Firmware counterparts: `beads/dsp/granular_player.h` and
//! `beads/dsp/delay_granular_player.h`.

use crate::basics::{Rng, semitones_to_ratio};
use crate::delay_line::DelayLine;
use crate::grain::{Grain, GrainSpec, HEAD_SAFETY_ZONE};
use crate::random::{attenurandomize, random_pan};
use crate::seed::Seed;

/// Beads can play this many grains at the same time.
pub const NUM_GRAINS: usize = 32;

/// The longest grain, in seconds.
pub const MAX_GRAIN_SECONDS: f32 = 4.0;

/// The four knobs that describe a grain, and their attenurandomizers.
#[derive(Clone, Copy)]
pub struct GrainKnobs {
    /// TIME: 0 = the newest sound in the buffer, 1 = the oldest.
    pub time: f32,
    /// SIZE: below 1/3 plays backwards; 1/3 is shortest; 1 is longest.
    pub size: f32,
    /// SHAPE: see `GrainEnvelope`.
    pub shape: f32,
    /// PITCH, in semitones (-24 to +24).
    pub pitch: f32,
    pub time_spread: f32,
    pub size_spread: f32,
    pub shape_spread: f32,
    pub pitch_spread: f32,
}

/// Turn the SIZE knob into a grain length in seconds.
///
/// The scale is exponential: equal turns of the knob multiply the length by
/// equal factors, from 4 s down to a nominal 8 ms (nine halvings). The
/// envelope's minimum fades make the very shortest grains last a bit longer.
pub fn grain_seconds(size: f32) -> f32 {
    let shortness = if size < 1.0 / 3.0 {
        let u = size * 3.0;
        u * (2.0 - u)
    } else {
        1.0 - 1.5 * (size - 1.0 / 3.0)
    };
    let shortness = (1.025 * shortness).min(1.0);
    MAX_GRAIN_SECONDS * semitones_to_ratio(-108.0 * shortness)
}

pub struct Cloud {
    grains: Vec<Grain>,
    /// Grain slots, best candidate for reuse first.
    reuse_order: Vec<usize>,
    samples_since_last_seed: usize,
    sample_rate: f32,
}

impl Cloud {
    pub fn new(sample_rate: f32) -> Self {
        Self {
            grains: (0..NUM_GRAINS).map(|_| Grain::default()).collect(),
            reuse_order: (0..NUM_GRAINS).collect(),
            samples_since_last_seed: 1,
            sample_rate,
        }
    }

    pub fn active_grains(&self) -> usize {
        self.grains.iter().filter(|grain| !grain.is_done()).count()
    }

    /// Start a new grain. The knobs are read here, once, and the grain
    /// keeps those values for its whole life.
    pub fn seed(&mut self, line: &DelayLine, knobs: &GrainKnobs, seed: Seed, rng: &mut Rng) {
        // TIME can reach the whole tape, except a margin at each end.
        let margin = HEAD_SAFETY_ZONE as f32 + 1.0;
        let reach = line.len() as f32 - 2.0 * margin;

        let size = attenurandomize(knobs.size, knobs.size_spread, 1.0, true, rng);
        let time = attenurandomize(knobs.time, knobs.time_spread, 1.0, true, rng);
        let shape = attenurandomize(knobs.shape, knobs.shape_spread, 1.0, true, rng);
        let pitch = attenurandomize(knobs.pitch, knobs.pitch_spread, 24.0, false, rng);
        let direction = if size < 1.0 / 3.0 { -1.0 } else { 1.0 };

        // The more grains overlap, the quieter each one is, so that a dense
        // cloud is not much louder than a sparse one.
        let overlapping = (self.active_grains() + 1) as f32;
        let gain = 1.0 / overlapping.sqrt();

        // Grains are spread across the stereo field only when something
        // about them is random.
        let randomness = knobs.time_spread.abs()
            + knobs.size_spread.abs()
            + knobs.shape_spread.abs()
            + knobs.pitch_spread.abs()
            + if seed.regular { 0.0 } else { 1.0 };
        let pan = random_pan(0.5 * overlapping * randomness.min(1.0), rng);

        let until_next_seed = seed.samples_until_next as usize;
        let slot = self.reuse_order[0];
        self.grains[slot].start(
            line,
            GrainSpec {
                delay: time * reach + margin,
                speed: direction * semitones_to_ratio(pitch),
                duration: grain_seconds(size) * self.sample_rate,
                shape,
                gain,
                pan,
                fractional_sample: seed.fractional_sample,
            },
            self.sample_rate,
        );
        self.prepare_next_slots(until_next_seed);
    }

    /// Decide which slot the *next* grain will take, and make sure it will
    /// be silent by then.
    ///
    /// Slots are sorted by how much longer their grain will sound. Free
    /// slots have nothing left to play, so they come first. When no slot is
    /// free, the grains nearest their end are faded out quickly, ahead of
    /// time, so that reusing their slot does not make a click.
    fn prepare_next_slots(&mut self, until_next_seed: usize) {
        let grains = &self.grains;
        self.reuse_order
            .sort_by_key(|&slot| grains[slot].remaining());

        let instant = (0.005 * self.sample_rate) as usize;
        let relaxed = (0.1 * self.sample_rate) as usize;
        let interval = self.samples_since_last_seed;
        // The slot that goes next must be silent by the time the next seed
        // arrives, and that can be sooner than 5 ms.
        let mut fade_times = [instant.min(until_next_seed), instant, interval, relaxed];
        if interval > relaxed {
            fade_times.swap(2, 3);
        }
        for (position, fade_time) in fade_times.into_iter().enumerate() {
            self.grains[self.reuse_order[position]].fade_out(fade_time);
        }
        self.samples_since_last_seed = 0;
    }

    /// Add up what every grain plays for this sample.
    pub fn render(&mut self, line: &DelayLine) -> (f32, f32) {
        let mut left = 0.0;
        let mut right = 0.0;
        for grain in &mut self.grains {
            let (l, r) = grain.render(line);
            left += l;
            right += r;
        }
        self.samples_since_last_seed += 1;
        (left, right)
    }
}
