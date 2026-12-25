//! Everything wired together (chapter 9 shows the whole signal path).
//!
//! Firmware counterparts: `beads/dsp/processor.cc` and
//! `beads/dsp/granular_processor.h`.

use crate::basics::{DcBlocker, Limiter, OnePole, Rng, soft_clip};
use crate::cloud::{Cloud, GrainKnobs};
use crate::delay_line::DelayLine;
use crate::quality::{Quality, WowAndFlutter};
use crate::reverb::Reverb;
use crate::seed::Seeder;

/// The front panel.
#[derive(Clone, Copy)]
pub struct Knobs {
    pub grain: GrainKnobs,
    /// DENSITY: left of centre seeds steadily, right of centre randomly.
    pub density: f32,
    pub feedback: f32,
    pub dry_wet: f32,
    pub reverb: f32,
    pub freeze: bool,
}

impl Default for Knobs {
    fn default() -> Self {
        Self {
            grain: GrainKnobs {
                time: 0.0,
                size: 0.6,
                shape: 0.66,
                pitch: 0.0,
                time_spread: 0.0,
                size_spread: 0.0,
                shape_spread: 0.0,
                pitch_spread: 0.0,
            },
            density: 0.3,
            feedback: 0.0,
            dry_wet: 1.0,
            reverb: 0.0,
            freeze: false,
        }
    }
}

pub struct Beads {
    quality: Quality,
    buffer: DelayLine,
    seeder: Seeder,
    cloud: Cloud,
    rng: Rng,
    /// The wet output of the previous sample, filtered, ready to be mixed
    /// back into the input.
    feedback_sample: f32,
    feedback_dc_blocker: DcBlocker,
    feedback_low_pass: OnePole,
    input_limiter: Limiter,
    pre_reverb_limiter: Limiter,
    output_limiter: Limiter,
    wow_and_flutter: WowAndFlutter,
    reverb: Reverb,
}

impl Beads {
    pub fn new(quality: Quality) -> Self {
        let sample_rate = quality.sample_rate();
        Self {
            quality,
            buffer: DelayLine::new(quality.buffer_len()),
            seeder: Seeder::new(sample_rate),
            cloud: Cloud::new(sample_rate),
            rng: Rng::new(0x5eed),
            feedback_sample: 0.0,
            feedback_dc_blocker: DcBlocker::new(40.0, sample_rate),
            feedback_low_pass: OnePole::default(),
            input_limiter: Limiter::new(1.0 / sample_rate, 0.95),
            pre_reverb_limiter: Limiter::new(1.0 / (sample_rate * 4.0), 0.9),
            output_limiter: Limiter::new(1.0 / (sample_rate * 6.0), 0.9),
            wow_and_flutter: WowAndFlutter::new(sample_rate),
            reverb: Reverb::default(),
        }
    }

    pub fn sample_rate(&self) -> f32 {
        self.quality.sample_rate()
    }

    /// Process one sample of input into one stereo sample of output.
    pub fn process(&mut self, input: f32, knobs: &Knobs) -> (f32, f32) {
        // 1. Mix the previous output back into the input, and keep the sum
        //    under control. How that is done is what gives each quality
        //    setting its character.
        let to_record = self.mix_in_feedback(input, knobs.feedback);

        // 2. Record.
        self.buffer
            .write_or_freeze(self.quality.store(to_record), knobs.freeze);

        // 3. Maybe start a new grain, then let every grain play.
        if let Some(seed) = self.seeder.tick(knobs.density, &mut self.rng) {
            self.cloud
                .seed(&self.buffer, &knobs.grain, seed, &mut self.rng);
        }
        let (wet_left, wet_right) = self.cloud.render(&self.buffer);

        // 4. Remember the grains' output for next time round the loop:
        //    without its constant offset, and with some treble removed.
        let centred = self
            .feedback_dc_blocker
            .process(0.5 * (wet_left + wet_right));
        self.feedback_sample = self
            .feedback_low_pass
            .process(centred, self.quality.feedback_brightness());

        // 5. Blend the untouched input with the grains.
        let x = knobs.dry_wet;
        let dry_gain = (1.0 - x) * (1.0 + x) * 0.75;
        let wet_gain = x * (2.0 - x) * 1.5;
        let dry = self.quality.colour_dry(input) * dry_gain;
        let mut left = dry + wet_left * wet_gain;
        let mut right = dry + wet_right * wet_gain;

        // 6. Tape wobble, on the cassette setting only.
        if self.quality == Quality::ScorchedCassette {
            (left, right) = self.wow_and_flutter.process(left, right);
        }

        // 7. Reverb, with a limiter on each side of it.
        let gain = self.pre_reverb_limiter.gain(left.abs().max(right.abs()));
        (left, right) = self.reverb.process(left * gain, right * gain, knobs.reverb);
        let gain = self.output_limiter.gain(left.abs().max(right.abs()));
        (left * gain, right * gain)
    }

    fn mix_in_feedback(&mut self, input: f32, feedback: f32) -> f32 {
        const MAX_FEEDBACK_GAIN: f32 = 3.0;
        match self.quality.feedback_drive() {
            // Bright digital: add the feedback, then let a limiter turn the
            // volume down if the sum grows too large. Clean.
            None => {
                let sum = input + self.feedback_sample * feedback * feedback * MAX_FEEDBACK_GAIN;
                sum * self.input_limiter.gain(sum)
            }
            // The other settings: also push the sum through a soft clipper,
            // the harder the more feedback there is. Warm, then grungy.
            Some(drive) => {
                let sum = input + self.feedback_sample * feedback * (MAX_FEEDBACK_GAIN / drive);
                let limited = sum * self.input_limiter.gain(sum);
                let saturated = soft_clip(limited * drive);
                input + feedback * (saturated - input)
            }
        }
    }
}
