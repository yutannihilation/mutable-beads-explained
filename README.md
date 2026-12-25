# Beads, explained

A step-by-step explanation of how [Mutable Instruments Beads](https://pichenettes.github.io/mutable-instruments-documentation/modules/beads/manual/)
works, for readers with no signal-processing background, plus a small Rust
model of the same ideas that you can run and listen to.

## Reading the site

Open `docs/index.html` in a browser. There is no build step and nothing to
install; the pages work straight from disk.

The chapters go from "what is a digital sound" through delay lines and
granular synthesis to the specific techniques in the Beads firmware. Figures
with sliders are interactive.

## Hearing the examples

The sound examples are rendered by the Rust program and are not stored in the
repository. To make them:

```bash
cd rust
```

```bash
cargo run --release
```

This writes about 30 WAV files to `docs/audio/`. Reload the page afterwards.

To run your own 16-bit WAV file through the model:

```bash
cargo run --release -- process in.wav out.wav density=0.8 pitch=7 feedback=0.5
```

Chapter 13 of the site lists every setting.

## Layout

| Path | What |
|---|---|
| `docs/` | The site: one HTML file per chapter, `assets/` for the shared style sheet and scripts |
| `docs/audio/` | Rendered sound examples (git-ignored) |
| `rust/` | `tiny-beads`, the Rust model. No dependencies |
| `tools/sync_code.py` | Copies Rust excerpts from `rust/src` into the pages |

After changing the Rust code, refresh the excerpts shown on the site:

```bash
python3 tools/sync_code.py
```

## What the Rust model is

A teaching model, not a port. It keeps the ideas (circular buffer, grains with
envelopes, sub-sample seeding, slot reuse, feedback colouring, reverb) and
drops what gets in the way of reading (stereo input, control voltages, block
processing, fixed-point arithmetic, the delay engine). Chapter 13 has the full
list of differences.

## Sources and credit

Everything said about Beads' behaviour comes from its
[firmware source](https://github.com/pichenettes/eurorack/tree/f4cfa76/beads)
(pinned to commit `f4cfa76`) and its official manual.

Parts of the Rust model follow the firmware closely: the grain envelope, the
grain start-up logic, the seeder, the limiter and the reverb structure. The
firmware is by Émilie Gillet and is distributed under the MIT license, whose
notice is reproduced here as that license requires:

> Copyright 2017 Emilie Gillet.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
> THE SOFTWARE.

"Mutable Instruments" and "Beads" are names of their respective owner. This
is an independent explanation and is not affiliated with Mutable Instruments.
