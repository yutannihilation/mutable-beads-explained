//! A test sound, so the demos need no audio files.
//!
//! The plucked string is itself made from a delay line: a burst of noise
//! goes round and round a short loop, losing a little treble on each trip.
//! (This is the Karplus-Strong algorithm.)

use crate::basics::Rng;
use crate::delay_line::DelayLine;

/// One plucked note.
fn pluck(frequency: f32, seconds: f32, sample_rate: f32, rng: &mut Rng) -> Vec<f32> {
    let period = (sample_rate / frequency) as f64;
    let mut string = DelayLine::new(period as usize + 8);
    let mut previous = 0.0;
    (0..(seconds * sample_rate) as usize)
        .map(|n| {
            let burst = if (n as f64) < period {
                rng.bipolar()
            } else {
                0.0
            };
            let echo = string.read_linear(period);
            let sample = burst + 0.996 * 0.5 * (echo + previous);
            previous = echo;
            string.write(sample);
            sample
        })
        .collect()
}

/// An arpeggio of plucked notes, `seconds` long. New notes stop early enough
/// that the last one has rung out by the end.
pub fn plucked_phrase(sample_rate: f32, seconds: f32) -> Vec<f32> {
    // MIDI note numbers: an A minor shape, up and back down.
    const NOTES: [f32; 12] = [
        57.0, 64.0, 69.0, 72.0, 76.0, 72.0, 69.0, 64.0, 60.0, 67.0, 72.0, 64.0,
    ];
    const NOTE_SPACING: f32 = 0.3;
    const RING_SECONDS: f32 = 1.6;

    let mut rng = Rng::new(7);
    let mut phrase = vec![0.0; (seconds * sample_rate) as usize];
    let note_count = ((seconds - RING_SECONDS) / NOTE_SPACING).max(1.0) as usize;
    for (i, note) in NOTES.iter().cycle().take(note_count).enumerate() {
        let frequency = 440.0 * 2.0_f32.powf((note - 69.0) / 12.0);
        let start = (i as f32 * NOTE_SPACING * sample_rate) as usize;
        let ringing = pluck(frequency, RING_SECONDS, sample_rate, &mut rng);
        for (n, sample) in ringing.into_iter().enumerate() {
            if let Some(slot) = phrase.get_mut(start + n) {
                *slot += sample;
            }
        }
    }

    // Scale so the loudest moment sits at half of full volume.
    let peak = phrase.iter().fold(0.0_f32, |peak, s| peak.max(s.abs()));
    for sample in &mut phrase {
        *sample *= 0.5 / peak;
    }
    phrase
}
