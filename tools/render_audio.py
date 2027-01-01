#!/usr/bin/env python3
"""Render the sound examples of the site with Mimium.

Each demo in examples/ becomes an MP3 file of the same name in docs/audio/.

    python3 tools/render_audio.py                  # all of them
    python3 tools/render_audio.py freeze reverb    # only these

Needs mimium-cli 4.2.0 or later, and ffmpeg, on the PATH. Uses about 300 MB of memory per
demo, and renders up to four at a time.
"""
import array
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXAMPLES = ROOT / "examples"
AUDIO = ROOT / "docs" / "audio"

# Demo: length in seconds, and the sample rate if it is not 48 kHz.
DEMOS = {
    # Chapter 2
    "source": (6,),
    "echo": (6,),
    "comb": (6,),
    "moving-head": (8,),
    # Chapter 4
    "grains-sparse": (6,),
    "grains-dense": (6,),
    "time-stretch": (10,),
    # Chapter 5
    "quality-bright-digital": (7,),
    "quality-cold-digital": (7, 32000),
    "quality-sunny-tape": (7, 24000),
    "quality-scorched-cassette": (7, 24000),
    "freeze": (9,),
    # Chapter 6
    "pitch-up": (6,),
    "pitch-down": (6,),
    "reverse": (6,),
    "shape-square": (5,),
    "shape-decay": (5,),
    "shape-bell": (5,),
    "shape-swell": (5,),
    # Chapter 7
    "density-steady": (10,),
    "density-random": (10,),
    # Chapter 8
    "spread-pitch": (6,),
    "spread-pitch-peaky": (6,),
    "spread-time": (8,),
    # Chapter 9
    "feedback-bright-digital": (9,),
    "feedback-scorched-cassette": (9, 24000),
    "feedback-pitch": (9,),
    "reverb": (8,),
    # Chapter 10
    "delay-pitch-shift": (8,),
}


def render(name: str) -> str:
    """Render one demo and return a line describing the result."""
    seconds, rate = (*DEMOS[name], 48000)[:2]
    with tempfile.TemporaryDirectory() as folder:
        csv = Path(folder) / "out.csv"
        command = ["mimium-cli", str(EXAMPLES / f"{name}.mmm"), "--no-gui"]
        # Always name the settings file: the reader's own may say 44.1 kHz.
        command += ["--config", str(EXAMPLES / f"rate{rate}.toml")]
        command += ["--output", str(csv), "--times", str(seconds * rate)]
        result = subprocess.run(command, capture_output=True, text=True)
        # mimium-cli can report an error and still exit with 0.
        if result.returncode or not csv.exists() or csv.stat().st_size == 0:
            raise RuntimeError(f"{name}: mimium-cli failed\n{result.stdout}{result.stderr}")
        lines = csv.read_text().split()[1:]

    if len(lines) != seconds * rate:
        raise RuntimeError(f"{name}: expected {seconds * rate} samples, got {len(lines)}")
    values = [float(value) for line in lines for value in line.split(",")]
    if len(values) != 2 * len(lines):
        raise RuntimeError(f"{name}: dsp() must return a pair, left and right")
    if not all(-10 < value < 10 for value in values):  # also catches NaN
        raise RuntimeError(f"{name}: the sound contains invalid samples")

    peak = max(map(abs, values))
    samples = array.array("h", (round(max(-1.0, min(1.0, v)) * 32767) for v in values))
    if sys.byteorder == "big":
        samples.byteswap()
    with tempfile.TemporaryDirectory() as folder:
        wav = Path(folder) / "out.wav"
        with wave.open(str(wav), "wb") as out:
            out.setnchannels(2)
            out.setsampwidth(2)
            out.setframerate(rate)
            out.writeframes(samples.tobytes())
        # The best variable-bitrate quality: a tenth of the size of the WAV.
        command = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(wav)]
        mp3 = Path(folder) / "out.mp3"
        command += ["-c:a", "libmp3lame", "-q:a", "0", str(mp3)]
        result = subprocess.run(command, capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(f"{name}: ffmpeg failed\n{result.stderr}")
        # Only a finished file replaces the one that is there.
        shutil.copyfile(mp3, AUDIO / f"{name}.mp3")
    return f"{name:<28} {seconds:>3} s  {rate:>5} Hz  peak {peak:.2f}"


def main() -> int:
    names = sys.argv[1:] or list(DEMOS)
    unknown = [name for name in names if name not in DEMOS]
    if unknown:
        sys.exit(f"unknown demo: {', '.join(unknown)}\nknown: {', '.join(DEMOS)}")
    if not shutil.which("mimium-cli"):
        sys.exit("mimium-cli was not found. See https://mimium.org/en/docs/getting_started/install/")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg was not found. See https://ffmpeg.org/download.html")
    AUDIO.mkdir(parents=True, exist_ok=True)

    failed = 0
    with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as pool:
        for job in [pool.submit(render, name) for name in names]:
            try:
                print(job.result(), flush=True)
            except RuntimeError as error:
                failed += 1
                print(f"error: {error}", file=sys.stderr)
    print(f"{len(names) - failed} of {len(names)} sounds are in {AUDIO}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
