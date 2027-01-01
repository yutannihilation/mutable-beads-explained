# Beads, explained

A step-by-step explanation of how [Mutable Instruments Beads](https://pichenettes.github.io/mutable-instruments-documentation/modules/beads/manual/)
works, for readers with no signal-processing background, plus a small model of
the same ideas that you can play and change. The model is written in
[Mimium](https://mimium.org/en/), a language for sound.

## Reading the site

Open `docs/index.html` in a browser. There is no build step and nothing to
install; the pages work straight from disk.

The chapters go from "what is a digital sound" through delay lines and
granular synthesis to the specific techniques in the Beads firmware. Figures
with sliders are interactive.

## Hearing the examples

You need [Mimium](https://mimium.org/en/docs/getting_started/install/) 4.2.0 or
later. Every sound on the site has a program of the same name. To play one:

```bash
mimium-cli examples/grains-dense.mmm
```

It plays for as long as its window is open. Change a number in the file and
save to hear the difference. To put your own recording through the model, see
`examples/your-sound.mmm` (a mono file at 48 kHz).

The players on the site use MP3 files made from the same programs. After
changing a program, make them again (about half a minute, needs Python 3 and
[ffmpeg](https://ffmpeg.org/)):

```bash
python3 tools/render_audio.py
```

Then reload the page. Chapter 13 of the site lists every knob.

## Layout

| Path | What |
|---|---|
| `docs/` | The site: one HTML file per chapter, `assets/` for the shared style sheet and scripts |
| `docs/audio/` | The sound examples as MP3 files, rendered from `examples/` |
| `examples/` | The Mimium model (ten modules, from `basics.mmm` to `beads.mmm`) and one short program per sound |
| `tools/render_audio.py` | Renders the programs in `examples/` to MP3 files |
| `tools/sync_code.py` | Copies code excerpts from `examples/` into the pages |

After changing the code, refresh the excerpts shown on the site:

```bash
python3 tools/sync_code.py
```

## What the model is

A teaching model, not a port. It keeps the ideas (circular buffer, grains with
envelopes, sub-sample seeding, slot reuse, feedback colouring, reverb) and
drops what gets in the way of reading (stereo input, control voltages, block
processing, fixed-point arithmetic, the delay engine). Chapter 13 has the full
list of differences, and the pitfalls of Mimium 4.2.0 that came up.

It runs on Mimium's default backend and uses about 260 MB of memory. It does
not run with `--backend vm`.

## Sources and credit

Everything said about Beads' behaviour comes from its
[firmware source](https://github.com/pichenettes/eurorack/tree/f4cfa76/beads)
(pinned to commit `f4cfa76`) and its official manual.

Parts of the Mimium model follow the firmware closely: the grain envelope, the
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
