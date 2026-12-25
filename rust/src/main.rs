//! Renders the sound examples used by the explainer site, or runs your own
//! WAV file through the model.
//!
//! ```text
//! cargo run --release                          # write every demo
//! cargo run --release -- demos some/folder     # ... somewhere else
//! cargo run --release -- process in.wav out.wav density=0.8 pitch=7
//! ```

use std::env;
use std::f32::consts::TAU;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use tiny_beads::beads::{Beads, Knobs};
use tiny_beads::delay_line::DelayLine;
use tiny_beads::pitch_shifter::RotaryPitchShifter;
use tiny_beads::quality::Quality;
use tiny_beads::seed::MAX_SEED_HZ;
use tiny_beads::source::plucked_phrase;
use tiny_beads::wav;

type Stereo = Vec<(f32, f32)>;

// SHAPE knob positions with names.
const SQUARE: f32 = 0.0;
const DECAY: f32 = 1.0 / 3.0;
const BELL: f32 = 2.0 / 3.0;
const SWELL: f32 = 1.0;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        None | Some("demos") => {
            let default_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
                .with_file_name("docs")
                .join("audio");
            render_demos(&args.get(1).map(PathBuf::from).unwrap_or(default_dir))
        }
        Some("process") if args.len() >= 3 => process_file(&args[1], &args[2], &args[3..]),
        _ => {
            eprintln!("usage: tiny-beads [demos [folder]]");
            eprintln!("       tiny-beads process in.wav out.wav [knob=value ...]");
            eprintln!("knobs: time size shape pitch density feedback mix reverb");
            eprintln!("       time_spread size_spread shape_spread pitch_spread");
            eprintln!("       quality=bright|cold|sunny|cassette  tail=seconds");
            return ExitCode::FAILURE;
        }
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

// ---------------------------------------------------------------------------
// Knob positions for the values we actually think in
// ---------------------------------------------------------------------------

/// The DENSITY position that seeds `hz` grains per second, steadily.
fn steady(hz: f32) -> f32 {
    (MAX_SEED_HZ / hz).log2() / 16.0
}

/// The DENSITY position that seeds about `hz` grains per second, randomly.
fn random(hz: f32) -> f32 {
    1.0 - (0.5 * MAX_SEED_HZ / hz).log2() / 16.0
}

/// The TIME position that reaches `seconds` back into the recording.
fn time(quality: Quality, seconds: f32) -> f32 {
    seconds * quality.sample_rate() / quality.buffer_len() as f32
}

/// How far the SIZE mapping must be pushed towards "short" for a grain of
/// `seconds` (the inverse of `cloud::grain_seconds`).
fn shortness(seconds: f32) -> f32 {
    (4.0 / seconds).log2() / 9.0 / 1.025
}

/// The SIZE position for a forward grain lasting `seconds`.
fn size(seconds: f32) -> f32 {
    1.0 / 3.0 + (1.0 - shortness(seconds)) / 1.5
}

/// The SIZE position for a reversed grain lasting `seconds`.
fn reversed_size(seconds: f32) -> f32 {
    (1.0 - (1.0 - shortness(seconds)).sqrt()) / 3.0
}

// ---------------------------------------------------------------------------
// Demos
// ---------------------------------------------------------------------------

/// A dry/wet position that glides from all dry to all wet during the 50 ms
/// before `at` seconds. Jumping there in one sample would cut the dry sound
/// off mid-wave, which clicks.
fn fade_to_wet(t: f32, at: f32) -> f32 {
    (1.0 - (at - t) / 0.05).clamp(0.0, 1.0)
}

/// Play the plucked phrase through Beads for `seconds`. The input goes
/// silent after `input_seconds`. `automate` is called for every sample with
/// the current time in seconds, and may move the knobs.
fn run(
    quality: Quality,
    seconds: f32,
    input_seconds: f32,
    mut automate: impl FnMut(f32, &mut Knobs),
) -> (u32, Stereo) {
    let mut beads = Beads::new(quality);
    let sample_rate = beads.sample_rate();
    let input = plucked_phrase(sample_rate, input_seconds);
    let mut knobs = Knobs::default();
    let output = (0..(seconds * sample_rate) as usize)
        .map(|n| {
            automate(n as f32 / sample_rate, &mut knobs);
            beads.process(input.get(n).copied().unwrap_or(0.0), &knobs)
        })
        .collect();
    (sample_rate as u32, output)
}

/// A plain echo: no grains, just one replay head a fixed distance behind.
fn echo(delay_seconds: f32, feedback: f32, volume: f32) -> (u32, Stereo) {
    let sample_rate = 48_000.0;
    let mut line = DelayLine::new(48_000);
    let output = plucked_phrase(sample_rate, 4.0)
        .into_iter()
        .chain(std::iter::repeat_n(0.0, 2 * 48_000))
        .map(|input| {
            let delayed = line.read((delay_seconds * sample_rate) as f64);
            line.write(input + feedback * delayed);
            let out = (input + delayed) * volume;
            (out, out)
        })
        .collect();
    (48_000, output)
}

/// One replay head that drifts closer to and further from the write head.
/// While it closes in, the pitch rises; while it backs off, the pitch falls.
fn moving_head() -> (u32, Stereo) {
    let sample_rate = 48_000.0;
    let mut line = DelayLine::new(48_000);
    let output = plucked_phrase(sample_rate, 8.0)
        .into_iter()
        .enumerate()
        .map(|(n, input)| {
            line.write(input);
            let t = n as f32 / sample_rate;
            let delay_seconds = 0.25 + 0.2 * (TAU * 0.25 * t).sin();
            let out = line.read((delay_seconds * sample_rate) as f64);
            (out, out)
        })
        .collect();
    (48_000, output)
}

/// A delay whose repeats are pitch-shifted: because the shifted sound is
/// fed back, every repeat is shifted once more than the one before.
fn pitch_shifted_delay(ratio: f64) -> (u32, Stereo) {
    let sample_rate = 48_000.0;
    let mut line = DelayLine::new(48_000);
    let mut shifter = RotaryPitchShifter::new(2048);
    let output = plucked_phrase(sample_rate, 3.0)
        .into_iter()
        .chain(std::iter::repeat_n(0.0, 5 * 48_000))
        .map(|input| {
            let shifted = shifter.process(&line, 0.35 * sample_rate as f64, ratio);
            line.write(input + 0.6 * shifted);
            let out = 0.7 * (input + shifted);
            (out, out)
        })
        .collect();
    (48_000, output)
}

fn render_demos(folder: &Path) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let save = |name: &str, (sample_rate, samples): (u32, Stereo)| -> io::Result<()> {
        let path = folder.join(format!("{name}.wav"));
        wav::write_stereo(&path, sample_rate, &samples)?;
        let peak = samples
            .iter()
            .fold(0.0_f32, |peak, (l, r)| peak.max(l.abs()).max(r.abs()));
        let seconds = samples.len() as f32 / sample_rate as f32;
        println!("{name:<28} {seconds:>5.1} s  {sample_rate:>5} Hz  peak {peak:.2}");
        Ok(())
    };
    let bright = Quality::BrightDigital;

    // Chapter 2: the delay line
    let phrase = plucked_phrase(48_000.0, 6.0);
    save(
        "source",
        (48_000, phrase.into_iter().map(|s| (s, s)).collect()),
    )?;
    save("echo", echo(0.3, 0.5, 0.7))?;
    save("comb", echo(0.004, 0.9, 0.2))?;
    save("moving-head", moving_head())?;

    // Chapter 4: granular synthesis
    let sparse = |_, k: &mut Knobs| {
        k.density = steady(4.0);
        k.grain.size = size(0.12);
    };
    save("grains-sparse", run(bright, 6.0, 6.0, sparse))?;
    let dense = |_, k: &mut Knobs| {
        k.density = steady(40.0);
        k.grain.size = size(0.15);
    };
    save("grains-dense", run(bright, 6.0, 6.0, dense))?;
    let stretch = |t, k: &mut Knobs| {
        k.dry_wet = fade_to_wet(t, 2.4);
        if t < 2.4 {
            k.density = 0.5; // no grains yet: just listen and record
        } else {
            k.freeze = true;
            k.density = random(40.0);
            k.grain.size = size(0.12);
            // Walk from the start of the recording to its end, slowly.
            k.grain.time = time(bright, 2.4 * (1.0 - (t - 2.4) / 7.6));
        }
    };
    save("time-stretch", run(bright, 10.0, 4.0, stretch))?;

    // Chapter 5: the recording buffer
    let qualities = [
        ("quality-bright-digital", Quality::BrightDigital),
        ("quality-cold-digital", Quality::ColdDigital),
        ("quality-sunny-tape", Quality::SunnyTape),
        ("quality-scorched-cassette", Quality::ScorchedCassette),
    ];
    for (name, quality) in qualities {
        let knobs = |_, k: &mut Knobs| {
            k.density = steady(10.0);
            k.grain.size = size(0.25);
            k.grain.time = time(quality, 0.25);
            k.feedback = 0.6;
            k.dry_wet = 0.7;
        };
        save(name, run(quality, 7.0, 4.6, knobs))?;
    }
    let freeze = |t, k: &mut Knobs| {
        k.freeze = t > 3.0;
        k.dry_wet = fade_to_wet(t, 3.0);
        k.density = if t > 3.0 { steady(12.0) } else { 0.5 };
        k.grain.size = size(0.2);
        // Anywhere between about 1.3 and 2.5 seconds back.
        k.grain.time = time(bright, 1.5);
        k.grain.time_spread = 0.15;
    };
    save("freeze", run(bright, 9.0, 9.0, freeze))?;

    // Chapter 6: anatomy of a grain
    for (name, pitch) in [("pitch-up", 12.0), ("pitch-down", -12.0)] {
        let knobs = |_, k: &mut Knobs| {
            k.density = steady(8.0);
            k.grain.size = size(0.2);
            k.grain.pitch = pitch;
        };
        save(name, run(bright, 6.0, 6.0, knobs))?;
    }
    let reverse = |_, k: &mut Knobs| {
        k.density = steady(4.0);
        k.grain.size = reversed_size(0.4);
    };
    save("reverse", run(bright, 6.0, 6.0, reverse))?;
    let shapes = [
        ("shape-square", SQUARE),
        ("shape-decay", DECAY),
        ("shape-bell", BELL),
        ("shape-swell", SWELL),
    ];
    for (name, shape) in shapes {
        let knobs = |_, k: &mut Knobs| {
            k.density = steady(3.0);
            k.grain.size = size(0.25);
            k.grain.shape = shape;
        };
        save(name, run(bright, 5.0, 5.0, knobs))?;
    }

    // Chapter 7: seeding
    let speeding_up = |t: f32, k: &mut Knobs| {
        k.density = steady(1.0) * (1.0 - t / 7.0).max(0.0); // 1 Hz up to C3
        k.grain.size = size(0.03);
    };
    save("density-steady", run(bright, 10.0, 10.0, speeding_up))?;
    let speeding_up_randomly = |t: f32, k: &mut Knobs| {
        let start = random(1.0);
        k.density = start + (1.0 - start) * (t / 7.0).min(1.0);
        k.grain.size = size(0.03);
    };
    save(
        "density-random",
        run(bright, 10.0, 10.0, speeding_up_randomly),
    )?;

    // Chapter 8: randomization
    for (name, pitch_spread) in [("spread-pitch", 0.5), ("spread-pitch-peaky", -0.5)] {
        let knobs = |_, k: &mut Knobs| {
            k.density = steady(12.0);
            k.grain.size = size(0.3);
            k.grain.pitch_spread = pitch_spread;
        };
        save(name, run(bright, 6.0, 6.0, knobs))?;
    }
    let scattered = |_, k: &mut Knobs| {
        k.density = steady(12.0);
        k.grain.size = size(0.3);
        k.grain.time = time(bright, 0.8);
        k.grain.time_spread = 0.25;
    };
    save("spread-time", run(bright, 8.0, 8.0, scattered))?;

    // Chapter 9: feedback and character
    for (name, quality) in [
        ("feedback-bright-digital", Quality::BrightDigital),
        ("feedback-scorched-cassette", Quality::ScorchedCassette),
    ] {
        let knobs = |_, k: &mut Knobs| {
            k.density = steady(6.0);
            k.grain.size = size(0.3);
            k.grain.time = time(quality, 0.4);
            k.feedback = 0.78;
            k.dry_wet = 0.5;
        };
        save(name, run(quality, 9.0, 3.0, knobs))?;
    }
    let climbing = |_, k: &mut Knobs| {
        k.density = steady(6.0);
        k.grain.size = size(0.3);
        k.grain.pitch = 7.0;
        k.feedback = 0.95;
        k.dry_wet = 0.5;
    };
    save("feedback-pitch", run(bright, 9.0, 3.0, climbing))?;
    let wash = |_, k: &mut Knobs| {
        k.density = steady(2.0);
        k.grain.size = size(0.3);
        k.grain.shape = DECAY;
        k.reverb = 0.75;
    };
    save("reverb", run(bright, 8.0, 5.0, wash))?;

    // Chapter 10: delay mode
    save("delay-pitch-shift", pitch_shifted_delay(2.0))?;

    println!("wrote demos to {}", folder.display());
    Ok(())
}

// ---------------------------------------------------------------------------
// Your own sound
// ---------------------------------------------------------------------------

fn process_file(input_path: &str, output_path: &str, settings: &[String]) -> io::Result<()> {
    let invalid = |message: String| io::Error::new(io::ErrorKind::InvalidInput, message);

    let mut knobs = Knobs::default();
    let mut quality = Quality::BrightDigital;
    let mut tail_seconds = 3.0;
    for setting in settings {
        let (name, value) = setting
            .split_once('=')
            .ok_or_else(|| invalid(format!("expected knob=value, got '{setting}'")))?;
        if name == "quality" {
            quality = match value {
                "bright" => Quality::BrightDigital,
                "cold" => Quality::ColdDigital,
                "sunny" => Quality::SunnyTape,
                "cassette" => Quality::ScorchedCassette,
                _ => return Err(invalid(format!("unknown quality '{value}'"))),
            };
            continue;
        }
        let number: f32 = value
            .parse()
            .map_err(|_| invalid(format!("'{value}' is not a number")))?;
        let (knob, min, max) = match name {
            "time" => (&mut knobs.grain.time, 0.0, 1.0),
            "size" => (&mut knobs.grain.size, 0.0, 1.0),
            "shape" => (&mut knobs.grain.shape, 0.0, 1.0),
            "pitch" => (&mut knobs.grain.pitch, -24.0, 24.0),
            "time_spread" => (&mut knobs.grain.time_spread, -1.0, 1.0),
            "size_spread" => (&mut knobs.grain.size_spread, -1.0, 1.0),
            "shape_spread" => (&mut knobs.grain.shape_spread, -1.0, 1.0),
            "pitch_spread" => (&mut knobs.grain.pitch_spread, -1.0, 1.0),
            "density" => (&mut knobs.density, 0.0, 1.0),
            "feedback" => (&mut knobs.feedback, 0.0, 1.0),
            "mix" => (&mut knobs.dry_wet, 0.0, 1.0),
            "reverb" => (&mut knobs.reverb, 0.0, 1.0),
            "tail" => (&mut tail_seconds, 0.0, 60.0),
            _ => return Err(invalid(format!("unknown knob '{name}'"))),
        };
        if !(min..=max).contains(&number) {
            return Err(invalid(format!("{name} must be between {min} and {max}")));
        }
        *knob = number;
    }

    let (file_rate, samples) = wav::read_mono(Path::new(input_path))?;
    let mut beads = Beads::new(quality);
    let engine_rate = beads.sample_rate();

    // The engine runs at the rate its quality setting dictates, so bring the
    // file to that rate first (by drawing straight lines between samples).
    // (Positions are 64-bit: a 32-bit float cannot tell neighbouring samples
    // apart once a file is more than a few minutes long.)
    let step = file_rate as f64 / engine_rate as f64;
    let resampled_len = (samples.len() as f64 / step) as usize;
    let tail_len = (tail_seconds * engine_rate) as usize;
    let output: Stereo = (0..resampled_len + tail_len)
        .map(|n| {
            let position = n as f64 * step;
            let index = position as usize;
            let a = samples.get(index).copied().unwrap_or(0.0);
            let b = samples.get(index + 1).copied().unwrap_or(0.0);
            beads.process(a + (b - a) * position.fract() as f32, &knobs)
        })
        .collect();

    wav::write_stereo(Path::new(output_path), engine_rate as u32, &output)?;
    println!("wrote {output_path}");
    Ok(())
}
