//! The volume curve of one grain (chapter 6).
//!
//! Firmware counterpart: `beads/dsp/grain_envelope.h`.

use crate::basics::smoothstep;

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Attack,
    Sustain,
    Release,
    Done,
}

/// A grain fades in (attack), may hold (sustain), and fades out (release).
/// The single SHAPE knob chooses how the grain's duration is divided among
/// those three stages:
///
/// | SHAPE | attack | sustain | release | sounds like          |
/// |-------|--------|---------|---------|----------------------|
/// | 0     | 0      | 1       | 0       | a hard-edged slice   |
/// | 1/3   | 0      | 0       | 1       | a pluck that decays  |
/// | 2/3   | 1/2    | 0       | 1/2     | a smooth bell        |
/// | 1     | 1      | 0       | 0       | a reversed swell     |
pub struct GrainEnvelope {
    stage: Stage,
    /// Progress through the current stage, from 0 to 1.
    phase: f32,
    /// How much `phase` advances per sample in each stage.
    increments: [f32; 3],
    /// 0 = straight lines, 1 = S-curves.
    smoothness: f32,
}

impl Default for GrainEnvelope {
    fn default() -> Self {
        Self {
            stage: Stage::Done,
            phase: 0.0,
            increments: [0.5; 3],
            smoothness: 0.0,
        }
    }
}

impl GrainEnvelope {
    /// `duration` is in samples. `fractional_sample` is how long ago the
    /// grain really started, as a fraction of one sample (see chapter 7).
    pub fn start(&mut self, duration: f32, shape: f32, fractional_sample: f32, sample_rate: f32) {
        let sustain = (1.0 - 3.0 * shape).max(0.0);
        let mut attack = ((shape - 1.0 / 3.0) * 1.5).max(0.0);
        if attack < 0.5 {
            attack = attack * attack * attack * 4.0;
        }
        let release = (1.0 - attack) * (1.0 - sustain);

        // Even a "square" grain gets a very short fade at each end, so that
        // it does not click.
        let min_attack = 0.0005 * sample_rate * (1.0 + 3.0 * sustain);
        let min_release = 0.010 * sample_rate;
        let attack_len = (duration * attack).max(min_attack);
        let sustain_len = (duration * sustain).max(2.0);
        let release_len = (duration * release).max(min_release);

        self.increments = [1.0 / attack_len, 1.0 / sustain_len, 1.0 / release_len];
        self.smoothness = if attack < 0.5 {
            2.0 * attack
        } else {
            2.0 - 2.0 * attack
        };
        self.stage = Stage::Attack;
        self.phase = self.increments[0] * fractional_sample;
        self.advance_stage();
    }

    pub fn is_done(&self) -> bool {
        self.stage == Stage::Done
    }

    /// How many more samples the envelope will take to finish: the rest of
    /// the current stage, plus the stages still to come.
    pub fn remaining(&self) -> f32 {
        let stage = self.stage as usize;
        if stage >= self.increments.len() {
            return 0.0;
        }
        let this_stage = (1.0 - self.phase) / self.increments[stage];
        let later_stages: f32 = self.increments[stage + 1..]
            .iter()
            .map(|step| 1.0 / step)
            .sum();
        this_stage + later_stages
    }

    /// The grain's volume for this sample, from 0 to 1.
    pub fn next_value(&mut self) -> f32 {
        let value = match self.stage {
            Stage::Done => return 0.0,
            Stage::Sustain => 1.0,
            Stage::Attack => {
                let t = self.phase;
                t + (smoothstep(t) - t) * self.smoothness
            }
            Stage::Release => {
                let t = 1.0 - self.phase;
                let steep = (t * t) * (t * t);
                steep + (smoothstep(t) - steep) * self.smoothness
            }
        };
        self.phase += self.increments[self.stage as usize];
        self.advance_stage();
        value
    }

    /// When a stage is complete, carry the leftover time into the next one.
    fn advance_stage(&mut self) {
        if self.phase >= 1.0 {
            let leftover = (self.phase - 1.0) / self.increments[self.stage as usize];
            self.stage = match self.stage {
                Stage::Attack => Stage::Sustain,
                Stage::Sustain => Stage::Release,
                _ => Stage::Done,
            };
            self.phase = match self.stage {
                Stage::Done => 0.0,
                stage => leftover * self.increments[stage as usize],
            };
        }
    }
}
