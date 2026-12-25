//! Just enough WAV reading and writing to hear the results.

use std::fs;
use std::io::{self, Error, ErrorKind};
use std::path::Path;

/// Write stereo samples as a 16-bit WAV file.
pub fn write_stereo(path: &Path, sample_rate: u32, samples: &[(f32, f32)]) -> io::Result<()> {
    let data_len = (samples.len() * 4) as u32;
    let mut bytes = Vec::with_capacity(44 + data_len as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes()); // PCM
    bytes.extend_from_slice(&2_u16.to_le_bytes()); // channels
    bytes.extend_from_slice(&sample_rate.to_le_bytes());
    bytes.extend_from_slice(&(sample_rate * 4).to_le_bytes()); // bytes per second
    bytes.extend_from_slice(&4_u16.to_le_bytes()); // bytes per frame
    bytes.extend_from_slice(&16_u16.to_le_bytes()); // bits per sample
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    for &(left, right) in samples {
        for sample in [left, right] {
            let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            bytes.extend_from_slice(&value.to_le_bytes());
        }
    }
    fs::write(path, bytes)
}

/// Read a 16-bit PCM WAV file and mix it down to mono.
/// Returns the sample rate and the samples.
pub fn read_mono(path: &Path) -> io::Result<(u32, Vec<f32>)> {
    let invalid = |message: &str| Error::new(ErrorKind::InvalidData, message.to_string());
    let bytes = fs::read(path)?;
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(invalid("not a WAV file"));
    }

    let u16_at = |i: usize| u16::from_le_bytes([bytes[i], bytes[i + 1]]);
    let u32_at =
        |i: usize| u32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);

    let mut format = None;
    let mut position = 12;
    while position + 8 <= bytes.len() {
        let id = &bytes[position..position + 4];
        let len = u32_at(position + 4) as usize;
        let body = position + 8;
        let end = (body + len).min(bytes.len());
        if id == b"fmt " && len >= 16 && body + 16 <= bytes.len() {
            format = Some((
                u16_at(body),
                u16_at(body + 2),
                u32_at(body + 4),
                u16_at(body + 14),
            ));
        } else if id == b"data" {
            let (kind, channels, sample_rate, bits) =
                format.ok_or_else(|| invalid("WAV data came before its format"))?;
            if kind != 1 || bits != 16 || channels == 0 {
                return Err(invalid("only 16-bit PCM WAV files are supported"));
            }
            if !(8_000..=192_000).contains(&sample_rate) {
                return Err(invalid("WAV sample rate must be between 8 and 192 kHz"));
            }
            let channels = channels as usize;
            let samples = bytes[body..end]
                .chunks_exact(2 * channels)
                .map(|frame| {
                    let sum: f32 = frame
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|&bytes| i16::from_le_bytes(bytes) as f32 / 32768.0)
                        .sum();
                    sum / channels as f32
                })
                .collect();
            return Ok((sample_rate, samples));
        }
        position = body + len + (len & 1);
    }
    Err(invalid("WAV file has no audio data"))
}
