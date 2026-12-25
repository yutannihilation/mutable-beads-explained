//! The reverb at the end of the chain (chapter 9).
//!
//! Firmware counterpart: `beads/dsp/fx/reverb.h`. The structure is the same
//! (four smearing stages, then two cross-fed loops) and so are the delay
//! times; the slow modulation of those times is left out to keep it short.

use crate::basics::OnePole;

/// A fixed-length delay: what goes in comes out `len` samples later.
struct FixedDelay {
    buffer: Vec<f32>,
    position: usize,
}

impl FixedDelay {
    fn new(len: usize) -> Self {
        Self {
            buffer: vec![0.0; len],
            position: 0,
        }
    }

    /// The oldest sample, about to be overwritten.
    fn oldest(&self) -> f32 {
        self.buffer[self.position]
    }

    fn push(&mut self, sample: f32) {
        self.buffer[self.position] = sample;
        self.position = (self.position + 1) % self.buffer.len();
    }

    /// An all-pass stage: every frequency passes at the same volume, but a
    /// single click comes out as a string of fading echoes. Chaining several
    /// of these, with different lengths, smears a sound into a wash.
    fn all_pass(&mut self, input: f32, amount: f32) -> f32 {
        let delayed = self.oldest();
        let into_delay = input + amount * delayed;
        self.push(into_delay);
        delayed - amount * into_delay
    }
}

pub struct Reverb {
    diffusers: [FixedDelay; 4],
    loop_a: [FixedDelay; 3],
    loop_b: [FixedDelay; 3],
    damping_a: OnePole,
    damping_b: OnePole,
}

impl Default for Reverb {
    fn default() -> Self {
        let delay = FixedDelay::new;
        Self {
            diffusers: [delay(150), delay(214), delay(319), delay(527)],
            loop_a: [delay(2182), delay(2690), delay(4460)],
            loop_b: [delay(2525), delay(2197), delay(6261)],
            damping_a: OnePole::default(),
            damping_b: OnePole::default(),
        }
    }
}

impl Reverb {
    /// `amount` is the reverb knob, 0 to 1. One knob sets both how much
    /// signal is sent into the reverb and how long the tail lasts.
    pub fn process(&mut self, left: f32, right: f32, amount: f32) -> (f32, f32) {
        const SMEAR: f32 = 0.625;
        const DAMPING: f32 = 0.6;
        let mix = amount * amount * 0.9;
        let decay = 0.3 + 0.6 * amount * amount * amount;

        let input_gain = 0.2 * (1.0 - 0.333 * decay);
        let send = {
            let s = mix * (2.0 - mix);
            s * (2.0 - s) * input_gain
        };
        let wet_gain = 0.4 / input_gain;
        let dry_gain = (1.0 - mix) * (1.0 + mix);

        // 1. Smear the input through four all-pass stages.
        let mut smeared = (left + right) * send;
        for diffuser in &mut self.diffusers {
            smeared = diffuser.all_pass(smeared, SMEAR);
        }

        // 2. Two loops feed each other. Each trip round a loop makes the
        //    sound quieter (decay) and duller (damping), like a real room.
        let [ap1, ap2, long_delay_a] = &mut self.loop_a;
        let [ap3, ap4, long_delay_b] = &mut self.loop_b;

        let mut a = smeared + long_delay_b.oldest() * decay;
        a = self.damping_a.process(a, DAMPING);
        a = ap1.all_pass(a, -SMEAR);
        a = ap2.all_pass(a, SMEAR);

        let mut b = smeared + long_delay_a.oldest() * decay;
        b = self.damping_b.process(b, DAMPING);
        b = ap3.all_pass(b, SMEAR);
        b = ap4.all_pass(b, -SMEAR);

        long_delay_a.push(a);
        long_delay_b.push(b);

        (
            left * dry_gain + a * wet_gain,
            right * dry_gain + b * wet_gain,
        )
    }
}
