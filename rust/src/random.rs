//! The attenurandomizers (chapter 8).
//!
//! Firmware counterpart: `beads/dsp/randomized_parameter.h`. Only the case
//! with nothing patched into the CV input is modelled.

use crate::basics::Rng;

/// Apply an attenurandomizer to a knob value.
///
/// `amount` is the small knob, from -1 (fully counter-clockwise) to +1
/// (fully clockwise); 0 leaves `base` untouched.
///
/// * Clockwise: each grain lands anywhere, with every value equally likely.
/// * Counter-clockwise: most grains stay near `base`, a few stray far away.
///
/// When `clamp` is true the parameter lives in 0..1 and `range` is 1. For
/// PITCH, `clamp` is false and `range` is 24 semitones either way.
pub fn attenurandomize(base: f32, amount: f32, range: f32, clamp: bool, rng: &mut Rng) -> f32 {
    // How far to move from the knob position towards a random target.
    let blend = if amount > 0.0 {
        amount
    } else {
        // A random amount of randomness: usually small, sometimes large.
        (-3.0 * amount * rng.uniform()).min(1.0)
    };
    let offset_to_target = if clamp {
        rng.uniform() * range - base
    } else {
        rng.bipolar() * range
    };
    let value = base + offset_to_target * blend;
    if clamp { value.clamp(0.0, 1.0) } else { value }
}

/// A random stereo position around the centre (0.5). `spread` of 0 keeps
/// every grain in the middle; larger values scatter them wider.
pub fn random_pan(spread: f32, rng: &mut Rng) -> f32 {
    let side = rng.uniform() - 0.5;
    let width = (spread * rng.uniform()).min(1.0);
    0.5 + side * width
}
