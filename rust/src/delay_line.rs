//! The recording buffer: a delay line (chapters 2 and 5).
//!
//! Firmware counterpart: `beads/dsp/delay_line.h`.

use crate::basics::smoothstep;

/// How many samples we keep recording after FREEZE is pressed, to hide the
/// seam when recording resumes.
const FREEZE_TAIL: usize = 256;

/// A circular buffer that remembers the last `len` samples.
///
/// Think of it as a loop of tape. The write head moves forward one step per
/// sample and overwrites the oldest sound. Read heads look back from the
/// write head by some distance, the *delay*, measured in samples.
pub struct DelayLine {
    buffer: Vec<f32>,
    /// Where the next sample will be written.
    write_pos: usize,
    frozen: bool,
    tail: [f32; FREEZE_TAIL],
    tail_len: usize,
    tail_fade_len: usize,
}

impl DelayLine {
    pub fn new(len: usize) -> Self {
        Self {
            buffer: vec![0.0; len],
            write_pos: 0,
            frozen: false,
            tail: [0.0; FREEZE_TAIL],
            tail_len: 0,
            tail_fade_len: 0,
        }
    }

    pub fn len(&self) -> usize {
        self.buffer.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buffer.is_empty()
    }

    pub fn is_frozen(&self) -> bool {
        self.frozen
    }

    /// Record one sample and move the write head forward.
    pub fn write(&mut self, sample: f32) {
        self.buffer[self.write_pos] = sample;
        self.write_pos = (self.write_pos + 1) % self.buffer.len();
    }

    /// Record one sample, unless `freeze` is on.
    ///
    /// While frozen, the buffer is left untouched. The first few samples
    /// that arrive are set aside in `tail`: they are what *would* have been
    /// recorded next. When recording resumes, we start from that tail and
    /// cross-fade into the live input, so the buffer has no sudden jump at
    /// the place where recording stopped.
    pub fn write_or_freeze(&mut self, mut sample: f32, freeze: bool) {
        if freeze {
            if !self.frozen {
                self.tail_len = 0;
            }
            if self.tail_len < FREEZE_TAIL {
                self.tail[self.tail_len] = sample;
                self.tail_len += 1;
            }
        } else {
            if self.frozen && self.tail_len > 0 {
                self.tail_fade_len = self.tail_len;
            }
            if self.tail_len > 0 {
                let position = self.tail_fade_len - self.tail_len;
                let t = self.tail_len as f32 / self.tail_fade_len as f32;
                sample += (self.tail[position] - sample) * smoothstep(t);
                self.tail_len -= 1;
            }
            self.write(sample);
        }
        self.frozen = freeze;
    }

    /// The sample at a whole-number position counted from the start of the
    /// buffer, wrapping around at both ends.
    fn at(&self, index: i64) -> f32 {
        self.buffer[index.rem_euclid(self.buffer.len() as i64) as usize]
    }

    /// Split "delay samples behind the write head" into a whole-number
    /// buffer position and the fraction left over.
    fn locate(&self, delay: f64) -> (i64, f32) {
        let position = self.write_pos as f64 - delay;
        let index = position.floor();
        (index as i64, (position - index) as f32)
    }

    /// Read `delay` samples behind the write head by taking the recorded
    /// sample just before that point, with no interpolation at all. Cheap
    /// and rough.
    pub fn read_previous(&self, delay: f64) -> f32 {
        let (index, _) = self.locate(delay);
        self.at(index)
    }

    /// Read between two samples by drawing a straight line between them.
    pub fn read_linear(&self, delay: f64) -> f32 {
        let (index, t) = self.locate(delay);
        let a = self.at(index);
        let b = self.at(index + 1);
        a + (b - a) * t
    }

    /// Read between samples by drawing a smooth curve through four of them.
    /// This is what Beads uses for grains. `delay` should be at least 3.
    pub fn read(&self, delay: f64) -> f32 {
        let (index, t) = self.locate(delay);
        hermite(
            self.at(index - 1),
            self.at(index),
            self.at(index + 1),
            self.at(index + 2),
            t,
        )
    }
}

/// Hermite interpolation: the value at fraction `t` of the way from `x0` to
/// `x1`, on a smooth curve that also takes the neighbours on each side into
/// account.
pub fn hermite(xm1: f32, x0: f32, x1: f32, x2: f32, t: f32) -> f32 {
    let c = (x1 - xm1) * 0.5;
    let v = x0 - x1;
    let w = c + v;
    let a = w + v + (x2 - x0) * 0.5;
    let b_neg = w + a;
    (((a * t) - b_neg) * t + c) * t + x0
}
