//! tiny-beads: a small, readable model of the ideas inside Mutable
//! Instruments Beads.
//!
//! This is a teaching model, not a port. Each module matches one chapter of
//! the explainer site and names the firmware file it simplifies. Everything is
//! mono in, stereo out, one sample at a time, in plain `f32`.

pub mod basics;
pub mod beads;
pub mod cloud;
pub mod delay_line;
pub mod envelope;
pub mod grain;
pub mod pitch_shifter;
pub mod quality;
pub mod random;
pub mod reverb;
pub mod seed;
pub mod source;
pub mod wav;
