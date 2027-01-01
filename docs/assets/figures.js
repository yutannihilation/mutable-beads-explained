// Beads, explained: interactive figures.
// Each figure is a <div data-fig="name"> that this script fills with a canvas,
// sliders and a line of text. Plain script, no dependencies.
(function () {
  "use strict";

  // ------------------------------------------------------------------------
  // Shared maths (the same formulas as the Mimium model)
  // ------------------------------------------------------------------------
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const smoothstep = (x) => {
    x = clamp(x, 0, 1);
    return x * x * (3 - 2 * x);
  };
  const semitonesToRatio = (st) => Math.pow(2, st / 12);
  const softClip = (x) => (x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x));
  const hermite = (xm1, x0, x1, x2, t) => {
    const c = (x1 - xm1) * 0.5;
    const v = x0 - x1;
    const w = c + v;
    const a = w + v + (x2 - x0) * 0.5;
    const bNeg = w + a;
    return ((a * t - bNeg) * t + c) * t + x0;
  };
  const muLawRoundTrip = (x) => {
    const mu = 255;
    const sign = x < 0 ? -1 : 1;
    const code = Math.round((sign * Math.log(1 + mu * Math.abs(x))) / Math.log(1 + mu) * 127);
    const y = code / 127;
    return ((Math.pow(1 + mu, Math.abs(y)) - 1) / mu) * Math.sign(y);
  };
  const grainSeconds = (size) => {
    let shortness;
    if (size < 1 / 3) {
      const u = size * 3;
      shortness = u * (2 - u);
    } else {
      shortness = 1 - 1.5 * (size - 1 / 3);
    }
    shortness = Math.min(1.025 * shortness, 1);
    return 4 * semitonesToRatio(-108 * shortness);
  };
  const grainEnvelope = (duration, shape, sampleRate) => {
    const sustain = Math.max(1 - 3 * shape, 0);
    let attack = Math.max((shape - 1 / 3) * 1.5, 0);
    if (attack < 0.5) attack = attack * attack * attack * 4;
    const release = (1 - attack) * (1 - sustain);
    const attackLen = Math.max(duration * attack, 0.0005 * sampleRate * (1 + 3 * sustain));
    const sustainLen = Math.max(duration * sustain, 2);
    const releaseLen = Math.max(duration * release, 0.01 * sampleRate);
    const smoothness = attack < 0.5 ? 2 * attack : 2 - 2 * attack;
    const total = attackLen + sustainLen + releaseLen;
    const value = (n) => {
      if (n < 0 || n >= total) return 0;
      if (n < attackLen) {
        const t = n / attackLen;
        return t + (smoothstep(t) - t) * smoothness;
      }
      if (n < attackLen + sustainLen) return 1;
      const t = 1 - (n - attackLen - sustainLen) / releaseLen;
      const steep = t * t * t * t;
      return steep + (smoothstep(t) - steep) * smoothness;
    };
    return { attackLen, sustainLen, releaseLen, total, value };
  };
  const MAX_SEED_HZ = 130.81278;
  const seedRate = (density) => {
    if (density < 0.48) return { hz: MAX_SEED_HZ * semitonesToRatio(-density * 192), random: false };
    if (density > 0.52) {
      return { hz: 0.5 * MAX_SEED_HZ * semitonesToRatio(-(1 - density) * 192), random: true };
    }
    return null;
  };
  // A small repeatable random number generator, so figures do not flicker.
  const makeRng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // ------------------------------------------------------------------------
  // Drawing helpers
  // ------------------------------------------------------------------------
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const readPalette = () => ({
    ink: cssVar("--ink"),
    ink2: cssVar("--ink-2"),
    rule: cssVar("--rule"),
    surface: cssVar("--surface"),
    s1: cssVar("--s1"),
    s2: cssVar("--s2"),
    s3: cssVar("--s3"),
    s4: cssVar("--s4"),
    s5: cssVar("--s5"),
  });
  const FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const fmt = (value, digits) => {
    const text = value.toFixed(digits);
    return text === "-" + (0).toFixed(digits) ? (0).toFixed(digits) : text;
  };

  // A plot area with axes. `x` and `y` are [min, max] in data units.
  function makePlot(g, box, x, y, options) {
    const { ctx, c } = g;
    const opts = options || {};
    const logY = !!opts.logY;
    const sx = (v) => box.left + ((v - x[0]) / (x[1] - x[0])) * box.width;
    const sy = (v) => {
      const t = logY
        ? (Math.log(v) - Math.log(y[0])) / (Math.log(y[1]) - Math.log(y[0]))
        : (v - y[0]) / (y[1] - y[0]);
      return box.top + box.height - t * box.height;
    };
    const ix = (px) => x[0] + ((px - box.left) / box.width) * (x[1] - x[0]);
    const series = [];

    const plot = {
      sx,
      sy,
      box,
      // Grid lines and tick labels. Ticks are [value, label] pairs.
      frame({ xTicks, yTicks, xLabel, yLabel }) {
        ctx.save();
        ctx.font = FONT;
        ctx.lineWidth = 1;
        ctx.strokeStyle = c.rule;
        ctx.fillStyle = c.ink2;
        ctx.textBaseline = "middle";
        ctx.textAlign = "right";
        for (const [value, label] of yTicks || []) {
          const py = Math.round(sy(value)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(box.left, py);
          ctx.lineTo(box.left + box.width, py);
          ctx.stroke();
          ctx.fillText(label, box.left - 6, py);
        }
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        for (const [value, label] of xTicks || []) {
          const px = Math.round(sx(value)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(px, box.top + box.height);
          ctx.lineTo(px, box.top + box.height + 4);
          ctx.stroke();
          // A label at the right-hand end is right-aligned so it is not cut off.
          ctx.textAlign = px > box.left + box.width - 14 ? "right" : "center";
          ctx.fillText(label, Math.min(px, g.w - 2), box.top + box.height + 6);
        }
        if (xLabel) {
          ctx.textAlign = "right";
          ctx.fillText(xLabel, box.left + box.width, box.top + box.height + 22);
        }
        if (yLabel) {
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom";
          ctx.fillText(yLabel, box.left - 34, box.top - 8);
        }
        ctx.restore();
      },
      // Draw y = fn(x). With a name, the curve also answers hover.
      curve(fn, color, style) {
        const s = style || {};
        const steps = s.steps || Math.max(60, Math.floor(box.width));
        ctx.save();
        ctx.beginPath();
        ctx.rect(box.left, box.top - 2, box.width, box.height + 4);
        ctx.clip();
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const vx = x[0] + ((x[1] - x[0]) * i) / steps;
          const vy = fn(vx);
          if (i === 0) ctx.moveTo(sx(vx), sy(vy));
          else ctx.lineTo(sx(vx), sy(vy));
        }
        if (s.fill) {
          ctx.lineTo(sx(x[1]), sy(logY ? y[0] : 0));
          ctx.lineTo(sx(x[0]), sy(logY ? y[0] : 0));
          ctx.closePath();
          ctx.globalAlpha = s.fill;
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          ctx.lineWidth = s.width || 2;
          ctx.lineJoin = "round";
          ctx.strokeStyle = color;
          ctx.setLineDash(s.dash || []);
          ctx.stroke();
        }
        ctx.restore();
        if (s.name) series.push({ name: s.name, color, fn, format: s.format });
      },
      dot(vx, vy, color, radius) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx(vx), sy(vy), radius || 4.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = c.surface;
        ctx.stroke();
        ctx.restore();
      },
      vline(vx, color, dash) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(sx(vx), box.top);
        ctx.lineTo(sx(vx), box.top + box.height);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = color;
        ctx.setLineDash(dash || []);
        ctx.stroke();
        ctx.restore();
      },
      label(text, vx, vy, align, color) {
        ctx.save();
        ctx.font = FONT;
        ctx.fillStyle = color || c.ink2;
        ctx.textAlign = align || "left";
        ctx.textBaseline = "middle";
        ctx.fillText(text, sx(vx), sy(vy));
        ctx.restore();
      },
      // Crosshair and value box under the pointer. Call last.
      hover(formatX) {
        const h = g.hover;
        if (!h || !series.length) return;
        if (h.x < box.left || h.x > box.left + box.width) return;
        if (h.y < box.top - 10 || h.y > box.top + box.height + 10) return;
        const vx = ix(h.x);
        const lines = [formatX ? formatX(vx) : fmt(vx, 2)];
        ctx.save();
        ctx.strokeStyle = c.ink2;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(h.x) + 0.5, box.top);
        ctx.lineTo(Math.round(h.x) + 0.5, box.top + box.height);
        ctx.stroke();
        for (const s of series) {
          const vy = s.fn(vx);
          plot.dot(vx, vy, s.color, 4);
          lines.push(s.name + ": " + (s.format ? s.format(vy) : fmt(vy, 2)));
        }
        drawTooltip(g, h.x, box.top + 6, lines, series.map((s) => s.color));
        ctx.restore();
      },
    };
    return plot;
  }

  // A small box of text. The first line is a heading; the others get a dot
  // in their series colour.
  function drawTooltip(g, x, y, lines, colors) {
    const { ctx, c } = g;
    ctx.save();
    ctx.font = FONT;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width)) + 30;
    const height = lines.length * 17 + 10;
    let left = x + 12;
    if (left + width > g.w - 4) left = x - 12 - width;
    left = Math.max(4, left);
    ctx.fillStyle = c.surface;
    ctx.strokeStyle = c.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left, y, width, height, 6);
    ctx.fill();
    ctx.stroke();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    lines.forEach((line, i) => {
      const ly = y + 13 + i * 17;
      if (i > 0 && colors && colors[i - 1]) {
        ctx.fillStyle = colors[i - 1];
        ctx.beginPath();
        ctx.arc(left + 11, ly, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = i === 0 ? c.ink2 : c.ink;
      ctx.fillText(line, left + (i === 0 ? 8 : 21), ly);
    });
    ctx.restore();
  }

  function text(g, string, x, y, options) {
    const o = options || {};
    g.ctx.save();
    g.ctx.font = o.bold ? FONT.replace("12px", "600 12px") : FONT;
    g.ctx.fillStyle = o.color || g.c.ink2;
    g.ctx.textAlign = o.align || "left";
    g.ctx.textBaseline = o.baseline || "middle";
    g.ctx.fillText(string, x, y);
    g.ctx.restore();
  }

  // ------------------------------------------------------------------------
  // Mounting a figure
  // ------------------------------------------------------------------------
  function mount(host, spec) {
    host.textContent = "";
    if (spec.legend) {
      const legend = document.createElement("div");
      legend.className = "legend";
      for (const [label, colorVar] of spec.legend) {
        const item = document.createElement("span");
        item.style.setProperty("--c", `var(--${colorVar})`);
        item.textContent = label;
        legend.append(item);
      }
      host.append(legend);
    }
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", spec.label);
    host.append(canvas);

    const state = { time: 0, paused: false };
    const redraw = () => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(draw);
      }
    };
    let scheduled = false;

    const controls = document.createElement("div");
    controls.className = "controls";
    for (const control of spec.controls || []) {
      if (control.type === "button") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = control.label;
        button.addEventListener("click", () => {
          control.onClick(state);
          redraw();
        });
        controls.append(button);
        continue;
      }
      const label = document.createElement("label");
      const input = document.createElement("input");
      state[control.id] = control.value;
      if (control.type === "check") {
        label.className = "check";
        input.type = "checkbox";
        input.checked = control.value;
        input.addEventListener("change", () => {
          state[control.id] = input.checked;
          redraw();
        });
        label.append(input, control.label);
      } else {
        const name = document.createElement("span");
        name.textContent = control.label;
        const value = document.createElement("span");
        value.className = "value";
        input.type = "range";
        input.min = control.min;
        input.max = control.max;
        input.step = control.step;
        input.value = control.value;
        const show = () => {
          value.textContent = control.format ? control.format(state[control.id]) : state[control.id];
        };
        input.addEventListener("input", () => {
          state[control.id] = Number(input.value);
          show();
          redraw();
        });
        show();
        label.append(name, value, input);
      }
      controls.append(label);
    }
    if (spec.animate) {
      state.paused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const button = document.createElement("button");
      button.type = "button";
      const show = () => {
        button.textContent = state.paused ? "Play" : "Pause";
      };
      button.addEventListener("click", () => {
        state.paused = !state.paused;
        show();
        redraw();
      });
      show();
      controls.append(button);
    }
    if (controls.children.length) host.append(controls);

    const readout = document.createElement("div");
    readout.className = "readout";
    // Announce changes, except where the text changes by itself all the time.
    if (!spec.animate) readout.setAttribute("aria-live", "polite");
    host.append(readout);

    const ctx = canvas.getContext("2d");
    let hover = null;
    let visible = true;
    let lastFrame = 0;

    function draw(now) {
      scheduled = false;
      const width = host.clientWidth;
      const height = typeof spec.height === "function" ? spec.height(width) : spec.height;
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        canvas.style.height = height + "px";
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (spec.animate && !state.paused && visible) {
        const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
        state.time += dt;
      }
      lastFrame = now || 0;
      const g = { ctx, w: width, h: height, c: readPalette(), hover };
      const message = spec.draw(g, state);
      if (typeof message === "string" && readout.textContent !== message) readout.textContent = message;
      if (spec.animate && !state.paused && visible) redraw();
    }

    canvas.addEventListener("pointermove", (event) => {
      const rect = canvas.getBoundingClientRect();
      hover = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      redraw();
    });
    canvas.addEventListener("pointerleave", () => {
      hover = null;
      redraw();
    });
    new ResizeObserver(redraw).observe(host);
    document.addEventListener("themechange", redraw);
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
    if (spec.animate && "IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        lastFrame = 0;
        if (visible) redraw();
      }).observe(canvas);
    }
    redraw();
  }

  const figures = {};

  // ------------------------------------------------------------------------
  // Chapter 1: sampling
  // ------------------------------------------------------------------------
  figures.sampling = {
    label: "A smooth wave and the samples a computer keeps of it",
    height: 250,
    legend: [["The sound in the air", "ink-2"], ["The numbers the computer keeps", "s1"]],
    controls: [
      { id: "freq", label: "Pitch of the sound", min: 100, max: 3000, step: 10, value: 440, format: (v) => v + " Hz" },
      { id: "rate", label: "Sample rate", min: 1000, max: 48000, step: 500, value: 8000, format: (v) => v.toLocaleString("en") + " per second" },
      { id: "bits", label: "Bit depth", min: 2, max: 16, step: 1, value: 16, format: (v) => v + " bits" },
    ],
    draw(g, s) {
      const windowMs = 10;
      const box = { left: 40, top: 14, width: g.w - 54, height: g.h - 54 };
      const plot = makePlot(g, box, [0, windowMs], [-1.15, 1.15]);
      plot.frame({
        xTicks: [0, 2, 4, 6, 8, 10].map((v) => [v, v + " ms"]),
        yTicks: [[-1, "-1"], [0, "0"], [1, "+1"]],
      });
      const wave = (ms) => Math.sin((2 * Math.PI * s.freq * ms) / 1000);
      const levels = Math.pow(2, s.bits - 1);
      const quantize = (v) => clamp(Math.round(v * levels), -levels, levels - 1) / levels;
      const stepMs = 1000 / s.rate;
      const sampled = (ms) => {
        const i = Math.floor(ms / stepMs);
        const a = quantize(wave(i * stepMs));
        const b = quantize(wave((i + 1) * stepMs));
        return a + (b - a) * (ms / stepMs - i);
      };
      plot.curve(wave, g.c.ink2, { width: 1.5, name: "in the air" });
      plot.curve(sampled, g.c.s1, { name: "kept" });
      const count = Math.floor(windowMs / stepMs) + 1;
      if (count <= 120) {
        for (let i = 0; i < count; i++) plot.dot(i * stepMs, quantize(wave(i * stepMs)), g.c.s1, 3.5);
      }
      plot.hover((ms) => fmt(ms, 2) + " ms");
      let message = `${count} numbers describe these 10 ms. Each one can take ${Math.pow(2, s.bits).toLocaleString("en")} different values.`;
      if (s.rate < 2 * s.freq) {
        message += " Too few samples for this pitch: the dots now trace a slower wave that was never there. This is aliasing.";
      } else if (s.bits <= 5) {
        message += " With so few values to choose from, the wave turns into a staircase: that roughness is quantization noise.";
      }
      return message;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 2: the delay line
  // ------------------------------------------------------------------------
  const ringSignal = (n) => {
    const k = ((n % 16) + 16) % 16;
    return Math.exp(-k / 5) * Math.cos(k * 1.3);
  };
  figures.ring = {
    label: "A circular buffer with a write head and a read head a fixed distance behind it",
    height: (w) => (w < 520 ? 300 : 270),
    animate: true,
    legend: [["Write head: records the newest sample", "ink"], ["Read head: plays the sample from a while ago", "s2"]],
    controls: [{ id: "delay", label: "Delay", min: 1, max: 40, step: 1, value: 12, format: (v) => v + " samples" }],
    draw(g, s) {
      const { ctx, c } = g;
      const cells = 48;
      const position = s.time * 6;
      const write = Math.floor(position);
      const wide = g.w >= 520;
      const radius = Math.min(wide ? 100 : 104, (g.h - 76) / 2);
      const cx = wide ? radius + 66 : g.w / 2;
      const cy = g.h / 2;
      const inner = radius * 0.55;
      for (let i = 0; i < cells; i++) {
        // The sample in cell i is the most recent one written there.
        const age = (((write - i) % cells) + cells) % cells;
        const value = ringSignal(write - age);
        const a0 = (i / cells) * 2 * Math.PI - Math.PI / 2;
        const a1 = ((i + 1) / cells) * 2 * Math.PI - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, a0 + 0.012, a1 - 0.012);
        ctx.arc(cx, cy, inner, a1 - 0.012, a0 + 0.012, true);
        ctx.closePath();
        ctx.fillStyle = c.rule;
        ctx.fill();
        const length = (radius - inner) * Math.abs(value);
        ctx.beginPath();
        ctx.arc(cx, cy, inner + length, a0 + 0.012, a1 - 0.012);
        ctx.arc(cx, cy, inner, a1 - 0.012, a0 + 0.012, true);
        ctx.closePath();
        ctx.fillStyle = age === 0 ? c.ink : age === s.delay ? c.s2 : c.s1;
        ctx.globalAlpha = age === 0 || age === s.delay ? 1 : 0.55;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const marker = (cell, color, label) => {
        const angle = ((cell + 0.5) / cells) * 2 * Math.PI - Math.PI / 2;
        const r = radius + 9;
        ctx.beginPath();
        ctx.arc(cx + r * Math.cos(angle), cy + r * Math.sin(angle), 5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        text(g, label, cx + (r + 12) * Math.cos(angle), cy + (r + 12) * Math.sin(angle), {
          color: c.ink,
          bold: true,
          align: Math.cos(angle) > 0.3 ? "left" : Math.cos(angle) < -0.3 ? "right" : "center",
        });
      };
      marker(write % cells, c.ink, "write");
      marker((((write - s.delay) % cells) + cells) % cells, c.s2, "read");
      text(g, "the buffer", cx, cy - 8, { align: "center", color: c.ink, bold: true });
      text(g, cells + " samples long", cx, cy + 9, { align: "center" });

      if (wide) {
        // Two little strip charts: what goes in, what comes out.
        const left = cx + radius + 70;
        const width = g.w - left - 12;
        const strip = (top, label, shift, color) => {
          text(g, label, left, top - 10, { color: c.ink, bold: true });
          ctx.strokeStyle = c.rule;
          ctx.beginPath();
          ctx.moveTo(left, top + 30.5);
          ctx.lineTo(left + width, top + 30.5);
          ctx.stroke();
          const shown = 40;
          for (let k = 0; k < shown; k++) {
            const value = ringSignal(write - shift - k);
            const x = left + width - ((k + 0.5) / shown) * width;
            ctx.beginPath();
            ctx.moveTo(x, top + 30);
            ctx.lineTo(x, top + 30 - value * 26);
            ctx.lineWidth = Math.max(2, width / shown - 3);
            ctx.strokeStyle = k === 0 ? color : c.s1;
            ctx.globalAlpha = k === 0 ? 1 : 0.55;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          ctx.lineWidth = 1;
          text(g, "now", left + width, top + 66, { align: "right" });
          text(g, "earlier", left, top + 66);
        };
        strip(48, "Going in", 0, c.ink);
        strip(g.h / 2 + 34, "Coming out, " + s.delay + " samples late", s.delay, c.s2);
      }
      return `The read head is ${s.delay} cells behind the write head, so it plays what was recorded ${s.delay} samples ago. At 48,000 samples per second that is ${fmt((s.delay / 48000) * 1000, 2)} ms.`;
    },
  };

  figures.echo = {
    label: "The repeats of an echo, each quieter than the last",
    height: 220,
    legend: [["The original sound", "ink"], ["Its repeats", "s1"]],
    controls: [
      { id: "delay", label: "Delay time", min: 50, max: 600, step: 10, value: 300, format: (v) => v + " ms" },
      { id: "feedback", label: "Feedback", min: 0, max: 0.95, step: 0.01, value: 0.5, format: (v) => Math.round(v * 100) + "%" },
    ],
    draw(g, s) {
      const { ctx, c } = g;
      const box = { left: 44, top: 28, width: g.w - 58, height: g.h - 68 };
      const plot = makePlot(g, box, [0, 3000], [0, 1.08]);
      plot.frame({
        xTicks: [0, 500, 1000, 1500, 2000, 2500, 3000].map((v) => [v, v / 1000 + " s"]),
        yTicks: [[0, "0%"], [0.5, "50%"], [1, "100%"]],
        yLabel: "volume",
      });
      let nearest = null;
      for (let k = 0; k * s.delay <= 3000; k++) {
        // The first repeat comes straight out of the delay line at full
        // volume. Each later one has been round the feedback loop once more.
        const level = k === 0 ? 1 : Math.pow(s.feedback, k - 1);
        const x = plot.sx(k * s.delay);
        ctx.beginPath();
        ctx.moveTo(x, plot.sy(0));
        ctx.lineTo(x, plot.sy(level));
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        ctx.strokeStyle = k === 0 ? c.ink : c.s1;
        ctx.stroke();
        if (g.hover && (!nearest || Math.abs(x - g.hover.x) < Math.abs(nearest.x - g.hover.x))) {
          nearest = { x, k, level };
        }
      }
      if (nearest && Math.abs(nearest.x - g.hover.x) < 24) {
        const title = nearest.k === 0 ? "the original" : "repeat " + nearest.k;
        drawTooltip(g, nearest.x, box.top + 6, [title, fmt(nearest.k * s.delay, 0) + " ms", "volume " + fmt(nearest.level * 100, 1) + "%"], []);
      }
      if (s.feedback === 0) return "With no feedback you hear the original and one repeat. Nothing goes round the loop, so nothing else comes back.";
      // The first repeat quieter than 1% of the original.
      const needed = Math.floor(Math.log(0.01) / Math.log(s.feedback)) + 2;
      const beyond = needed * s.delay > 3000 ? ", well beyond the right edge of this picture" : "";
      return `The first repeat is as loud as the original. Each one after it is ${Math.round(s.feedback * 100)}% as loud as the one before. Repeat ${needed}, ${fmt((needed * s.delay) / 1000, 1)} s after the original, is the first to fall below 1% of it${beyond}.`;
    },
  };

  figures.interp = {
    label: "Three ways to guess the value between two samples",
    height: 260,
    legend: [["The real sound", "ink-2"], ["Previous sample, held", "s3"], ["Straight line", "s2"], ["Smooth curve (Hermite)", "s1"]],
    controls: [{ id: "pos", label: "Read position", min: 2, max: 5, step: 0.01, value: 3.4, format: (v) => "sample " + fmt(v, 2) }],
    draw(g, s) {
      const truth = (x) => 0.62 * Math.sin(1.25 * x + 0.4) + 0.3 * Math.sin(2.6 * x + 1.1);
      const sample = (i) => truth(i);
      const nearest = (x) => sample(Math.floor(x));
      const linear = (x) => {
        const i = Math.floor(x);
        return sample(i) + (sample(i + 1) - sample(i)) * (x - i);
      };
      const smooth = (x) => {
        const i = Math.floor(x);
        return hermite(sample(i - 1), sample(i), sample(i + 1), sample(i + 2), x - i);
      };
      const box = { left: 40, top: 14, width: g.w - 54, height: g.h - 50 };
      const plot = makePlot(g, box, [1, 6], [-1.1, 1.1]);
      plot.frame({
        xTicks: [1, 2, 3, 4, 5, 6].map((v) => [v, "sample " + v]),
        yTicks: [[-1, "-1"], [0, "0"], [1, "+1"]],
      });
      const two = (v) => fmt(v, 3);
      plot.curve(truth, g.c.ink2, { width: 1.5, dash: [5, 4], name: "real", format: two });
      plot.curve(nearest, g.c.s3, { steps: 1200, name: "held", format: two });
      plot.curve(linear, g.c.s2, { name: "line", format: two });
      plot.curve(smooth, g.c.s1, { name: "curve", format: two });
      for (let i = 1; i <= 6; i++) plot.dot(i, sample(i), g.c.ink, 5);
      plot.vline(s.pos, g.c.ink, [3, 3]);
      plot.dot(s.pos, nearest(s.pos), g.c.s3);
      plot.dot(s.pos, linear(s.pos), g.c.s2);
      plot.dot(s.pos, smooth(s.pos), g.c.s1);
      plot.hover((x) => "sample " + fmt(x, 2));
      const t = truth(s.pos);
      const off = (v) => fmt(Math.abs(v - t), 3);
      return `At sample ${fmt(s.pos, 2)} the real value is ${fmt(t, 3)}. Holding the previous sample is off by ${off(nearest(s.pos))}, the straight line by ${off(linear(s.pos))}, the smooth curve by ${off(smooth(s.pos))}.`;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 3: building blocks
  // ------------------------------------------------------------------------
  figures.onepole = {
    label: "A jumpy input and the smoothed output of a one-pole low-pass filter",
    height: 240,
    legend: [["Input", "ink-2"], ["Output", "s1"]],
    controls: [{ id: "k", label: "Coefficient", min: 0.005, max: 1, step: 0.005, value: 0.05, format: (v) => fmt(v, 3) }],
    draw(g, s) {
      const length = 400;
      const random = makeRng(11);
      const input = [];
      const output = [];
      let state = 0;
      for (let n = 0; n < length; n++) {
        const base = n >= 50 && n < 240 ? 1 : 0;
        input.push(base + (random() - 0.5) * 0.3);
        state += s.k * (input[n] - state);
        output.push(state);
      }
      const at = (list) => (x) => list[clamp(Math.round(x), 0, length - 1)];
      const box = { left: 40, top: 14, width: g.w - 54, height: g.h - 50 };
      const plot = makePlot(g, box, [0, length - 1], [-0.3, 1.3]);
      plot.frame({
        xTicks: [0, 100, 200, 300, 399].map((v) => [v, String(v)]),
        yTicks: [[0, "0"], [1, "1"]],
        xLabel: "samples",
      });
      plot.curve(at(input), g.c.ink2, { width: 1.25, steps: length, name: "input" });
      plot.curve(at(output), g.c.s1, { steps: length, name: "output" });
      plot.hover((x) => "sample " + Math.round(x));
      if (s.k >= 1) return "With a coefficient of 1 the output jumps all the way to the input every sample: nothing is filtered.";
      return `Every sample, the output moves ${fmt(s.k * 100, 1)}% of the way towards the input. It needs about ${Math.round(1 / s.k)} samples to cover two thirds of a jump, so anything faster than that is smoothed away.`;
    },
  };

  figures.softclip = {
    label: "Hard clipping and soft clipping compared",
    height: 250,
    legend: [["Hard clip: cut off flat", "ink-2"], ["Soft clip: bend gently", "s1"]],
    controls: [{ id: "drive", label: "How loud the input is", min: 0.5, max: 6, step: 0.1, value: 2, format: (v) => fmt(v, 1) + " x full scale" }],
    draw(g, s) {
      const gap = 46;
      const width = (g.w - 54 - gap) / 2;
      const hard = (x) => clamp(x, -1, 1);
      const curveBox = { left: 40, top: 26, width, height: g.h - 62 };
      const curve = makePlot(g, curveBox, [-6, 6], [-1.2, 1.2]);
      curve.frame({
        xTicks: [-6, -3, 0, 3, 6].map((v) => [v, String(v)]),
        yTicks: [[-1, "-1"], [0, "0"], [1, "+1"]],
        xLabel: "what goes in",
      });
      text(g, "The rule", curveBox.left, 12, { color: g.c.ink, bold: true });
      curve.curve(hard, g.c.ink2, { width: 1.5, dash: [5, 4], name: "hard" });
      curve.curve(softClip, g.c.s1, { name: "soft" });
      curve.vline(-s.drive, g.c.ink, [3, 3]);
      curve.vline(s.drive, g.c.ink, [3, 3]);
      curve.hover((x) => "in " + fmt(x, 2));

      const waveBox = { left: 40 + width + gap, top: 26, width, height: g.h - 62 };
      const wave = makePlot(g, waveBox, [0, 2], [-1.2, 1.2]);
      wave.frame({ xTicks: [[0, "0"], [1, "1"], [2, "2 cycles"]], yTicks: [[-1, ""], [0, ""], [1, ""]] });
      text(g, "What it does to a wave", waveBox.left, 12, { color: g.c.ink, bold: true });
      const sine = (x) => s.drive * Math.sin(2 * Math.PI * x);
      wave.curve((x) => hard(sine(x)), g.c.ink2, { width: 1.5, dash: [5, 4], name: "hard" });
      wave.curve((x) => softClip(sine(x)), g.c.s1, { name: "soft" });
      wave.hover((x) => fmt(x, 2) + " cycles");
      if (s.drive <= 1) return "The input stays inside -1..+1, so hard clipping leaves it alone. Soft clipping already rounds the peaks a little.";
      return `The input reaches ${fmt(s.drive, 1)}. Hard clipping chops everything beyond 1 flat, which adds harsh buzz. Soft clipping rounds the tops instead, which sounds warmer.`;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 4: grains on a tape
  // ------------------------------------------------------------------------
  const tapeLevel = (seconds) => {
    // A made-up recording: a pluck every 0.3 s, each one fading away.
    const since = ((seconds % 0.3) + 0.3) % 0.3;
    const note = Math.floor(seconds / 0.3);
    const loud = 0.55 + 0.45 * Math.abs(Math.sin(note * 1.7));
    return loud * Math.exp(-since * 9) * (0.75 + 0.25 * Math.sin(seconds * 190 + note));
  };
  figures.grains = (function () {
    let grains = [];
    let lastSeed = -1;
    let lastTime = 0;
    const random = makeRng(5);
    const span = 4; // seconds of tape shown
    return {
      label: "A tape scrolling past a write head, with several replay heads each playing a short grain",
      height: 330,
      animate: true,
      legend: [["Recorded sound on the tape", "ink-2"], ["Replay heads (grains)", "s1"]],
      controls: [
        { id: "density", label: "DENSITY", min: 1, max: 40, step: 1, value: 6, format: (v) => v + " grains per second" },
        { id: "size", label: "SIZE", min: 30, max: 1200, step: 10, value: 350, format: (v) => v + " ms" },
        // `time` is the animation clock, so the TIME knob is `timeKnob`.
        { id: "timeKnob", label: "TIME", min: 0.1, max: 3, step: 0.05, value: 0.8, format: (v) => fmt(v, 2) + " s back" },
        { id: "pitch", label: "PITCH", min: -12, max: 12, step: 1, value: 0, format: (v) => (v > 0 ? "+" : "") + v + " semitones" },
        { id: "spread", label: "TIME randomization", min: 0, max: 1, step: 0.05, value: 0, format: (v) => Math.round(v * 100) + "%" },
      ],
      draw(g, s) {
        const { ctx, c } = g;
        const now = s.time;
        if (now < lastTime) {
          grains = [];
          lastSeed = -1;
        }
        lastTime = now;
        // Seed new grains at a steady rate.
        const interval = 1 / s.density;
        if (lastSeed < 0 || now - lastSeed > interval * 3) lastSeed = now - interval;
        while (now - lastSeed >= interval) {
          lastSeed += interval;
          const offset = (random() - 0.5) * s.spread * 3;
          grains.push({
            born: lastSeed,
            delay: clamp(s.timeKnob + offset, 0.05, span - 0.1),
            speed: semitonesToRatio(s.pitch),
            length: s.size / 1000,
          });
        }
        grains = grains.filter((grain) => now - grain.born < span + grain.length);
        const bell = (t) => (t <= 0 || t >= 1 ? 0 : smoothstep(t < 0.5 ? 2 * t : 2 - 2 * t));

        const left = 12;
        const right = g.w - 12;
        const width = right - left;
        const xAt = (secondsAgo) => right - (secondsAgo / span) * width;

        // --- The tape -----------------------------------------------------
        const tapeTop = 30;
        const tapeHeight = 110;
        const tapeMid = tapeTop + tapeHeight / 2;
        text(g, "The tape (recording buffer)", left, 14, { color: c.ink, bold: true });
        text(g, span + " s ago", left, tapeTop + tapeHeight + 12);
        text(g, "write head (now)", right, tapeTop + tapeHeight + 12, { align: "right" });
        ctx.fillStyle = c.rule;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(left, tapeTop, width, tapeHeight);
        ctx.globalAlpha = 1;
        ctx.beginPath();
        for (let px = 0; px <= width; px += 2) {
          const level = tapeLevel(now - ((width - px) / width) * span);
          ctx.moveTo(left + px, tapeMid - level * 44);
          ctx.lineTo(left + px, tapeMid + level * 44);
        }
        ctx.strokeStyle = c.ink2;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(right - 1, tapeTop - 6);
        ctx.lineTo(right - 1, tapeTop + tapeHeight + 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = c.ink;
        ctx.stroke();

        let sounding = 0;
        for (const grain of grains) {
          const age = now - grain.born;
          const volume = bell(age / grain.length);
          if (volume <= 0) continue;
          // Distance behind the write head. At speed 1 it does not change.
          const behind = grain.delay - (grain.speed - 1) * age;
          if (behind <= 0.02 || behind >= span) continue;
          sounding++;
          const x = xAt(behind);
          ctx.beginPath();
          ctx.moveTo(x, tapeTop - 4);
          ctx.lineTo(x, tapeTop + tapeHeight);
          ctx.lineWidth = 2;
          ctx.strokeStyle = c.s1;
          ctx.globalAlpha = 0.25 + 0.75 * volume;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, tapeTop - 6, 3 + 4 * volume, 0, Math.PI * 2);
          ctx.fillStyle = c.s1;
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // --- The output ---------------------------------------------------
        const outTop = tapeTop + tapeHeight + 52;
        const outHeight = g.h - outTop - 24;
        text(g, "What you hear: one hump per grain", left, outTop - 14, { color: c.ink, bold: true });
        ctx.strokeStyle = c.rule;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, outTop + outHeight + 0.5);
        ctx.lineTo(right, outTop + outHeight + 0.5);
        ctx.stroke();
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, outTop - 2, width, outHeight + 4);
        ctx.clip();
        for (const grain of grains) {
          ctx.beginPath();
          const steps = 24;
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const x = xAt(now - (grain.born + t * grain.length));
            const y = outTop + outHeight - bell(t) * outHeight * 0.92;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fillStyle = c.s1;
          ctx.globalAlpha = 0.22;
          ctx.fill();
          ctx.globalAlpha = 0.9;
          ctx.strokeStyle = c.s1;
          ctx.lineWidth = 1.25;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.restore();
        text(g, span + " s ago", left, outTop + outHeight + 13);
        text(g, "now", right, outTop + outHeight + 13, { align: "right" });

        const speed = semitonesToRatio(s.pitch);
        const drift =
          s.pitch === 0
            ? "At normal pitch a head keeps its distance from the write head, so it stays put while the tape slides under it."
            : s.pitch > 0
              ? `At ${fmt(speed, 2)}x speed the heads read faster than the tape arrives, so they creep towards the write head.`
              : `At ${fmt(speed, 2)}x speed the heads read slower than the tape arrives, so they drift away from the write head.`;
        return `${sounding} grain${sounding === 1 ? "" : "s"} sounding. ${drift}`;
      },
    };
  })();
  // ------------------------------------------------------------------------
  // Chapter 5: storing samples in few bits
  // ------------------------------------------------------------------------
  figures.mulaw = {
    label: "A sine wave stored in 8 bits, with evenly spaced steps and with mu-law steps",
    height: 250,
    legend: [["The real wave", "ink-2"], ["8 bits, even steps", "s2"], ["8 bits, mu-law steps", "s1"]],
    controls: [{ id: "db", label: "How loud the sound is", min: -48, max: 0, step: 1, value: -34, format: (v) => v + " dB" }],
    draw(g, s) {
      const amplitude = Math.pow(10, s.db / 20);
      const wave = (x) => amplitude * Math.sin(2 * Math.PI * x);
      const even = (x) => clamp(Math.round(wave(x) * 128), -128, 127) / 128;
      const mu = (x) => muLawRoundTrip(wave(x));
      const box = { left: 58, top: 14, width: g.w - 72, height: g.h - 50 };
      const plot = makePlot(g, box, [0, 1.5], [-amplitude * 1.25, amplitude * 1.25]);
      const tick = (v) => [v, fmt(v, amplitude < 0.05 ? 4 : 3)];
      plot.frame({
        xTicks: [[0, "0"], [0.5, "0.5"], [1, "1"], [1.5, "1.5 cycles"]],
        yTicks: [tick(-amplitude), [0, "0"], tick(amplitude)],
      });
      const four = (v) => fmt(v, 4);
      plot.curve(wave, g.c.ink2, { width: 1.5, dash: [5, 4], name: "real", format: four });
      plot.curve(even, g.c.s2, { steps: 1500, name: "even steps", format: four });
      plot.curve(mu, g.c.s1, { steps: 1500, name: "mu-law", format: four });
      plot.hover((x) => fmt(x, 2) + " cycles");
      const distinct = (fn) => {
        const seen = new Set();
        for (let i = 0; i < 4000; i++) seen.add(fn(i / 4000).toFixed(7));
        return seen.size;
      };
      return `At ${s.db} dB the wave ${amplitude < 0.5 ? "only " : ""}reaches ${fmt(amplitude, 3)} of full scale. Even steps give it ${distinct(even)} different values to work with; mu-law gives it ${distinct(mu)}. Both use exactly 8 bits per sample.`;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 6: one grain
  // ------------------------------------------------------------------------
  const lengthText = (seconds) => (seconds < 1 ? Math.round(seconds * 1000) + " ms" : fmt(seconds, 2) + " s");
  figures.sizecurve = {
    label: "How the SIZE knob maps to grain length",
    height: 250,
    controls: [{ id: "size", label: "SIZE", min: 0, max: 0.99, step: 0.005, value: 0.6, format: (v) => fmt(v, 2) }],
    draw(g, s) {
      const { ctx, c } = g;
      const box = { left: 52, top: 22, width: g.w - 66, height: g.h - 60 };
      const plot = makePlot(g, box, [0, 1], [0.006, 5], { logY: true });
      ctx.fillStyle = c.s2;
      ctx.globalAlpha = 0.1;
      ctx.fillRect(plot.sx(0), box.top, plot.sx(1 / 3) - plot.sx(0), box.height);
      ctx.globalAlpha = 1;
      plot.frame({
        xTicks: [[0, "0"], [1 / 3, "1/3"], [2 / 3, "2/3"], [1, "1"]],
        yTicks: [[0.01, "10 ms"], [0.1, "100 ms"], [1, "1 s"], [4, "4 s"]],
        xLabel: "SIZE knob",
      });
      text(g, "plays backwards", plot.sx(1 / 6), box.top + 12, { align: "center", color: c.ink });
      text(g, "plays forwards", plot.sx(2 / 3), box.top + 12, { align: "center", color: c.ink });
      plot.curve(grainSeconds, c.s1, { name: "grain length", format: lengthText, steps: 600 });
      plot.dot(s.size, grainSeconds(s.size), c.s1, 6);
      plot.hover((x) => "SIZE " + fmt(x, 2));
      const seconds = grainSeconds(s.size);
      return `SIZE ${fmt(s.size, 2)} gives a nominal grain length of ${lengthText(seconds)}, played ${s.size < 1 / 3 ? "backwards" : "forwards"}. Each ninth of the forward range doubles or halves the length. Past 0.99 the grain never ends: that is delay mode (chapter 10).`;
    },
  };

  figures.envelope = {
    label: "The volume curve of a grain for the chosen SHAPE",
    height: 280,
    controls: [
      { id: "shape", label: "SHAPE", min: 0, max: 1, step: 0.01, value: 0.66, format: (v) => fmt(v, 2) },
      { id: "ms", label: "Grain length", min: 20, max: 2000, step: 10, value: 300, format: (v) => v + " ms" },
    ],
    draw(g, s) {
      const { ctx, c } = g;
      const sampleRate = 48000;
      const env = grainEnvelope((s.ms / 1000) * sampleRate, s.shape, sampleRate);
      const totalMs = (env.total / sampleRate) * 1000;
      const box = { left: 44, top: 28, width: g.w - 58, height: g.h - 110 };
      const plot = makePlot(g, box, [0, totalMs], [0, 1.08]);
      const step = totalMs / 4;
      plot.frame({
        xTicks: [0, 1, 2, 3, 4].map((i) => [i * step, Math.round(i * step) + " ms"]),
        yTicks: [[0, "0%"], [0.5, "50%"], [1, "100%"]],
        yLabel: "volume",
      });
      const value = (ms) => env.value((ms / 1000) * sampleRate);
      plot.curve(value, c.s1, { fill: 0.16, steps: 800 });
      plot.curve(value, c.s1, { steps: 800, name: "volume", format: (v) => Math.round(v * 100) + "%" });

      // A bar showing how the grain's time is divided up.
      const barTop = box.top + box.height + 34;
      const parts = [
        ["fade in", env.attackLen, c.s3],
        ["hold", env.sustainLen, c.s4],
        ["fade out", env.releaseLen, c.s2],
      ];
      let x = box.left;
      for (const [name, length, color] of parts) {
        const width = (length / env.total) * box.width;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x + 1, barTop, Math.max(width - 2, 1), 12, 3);
        ctx.fill();
        if (width > 62) text(g, name, x + width / 2, barTop + 24, { align: "center", color: c.ink });
        x += width;
      }
      plot.hover((ms) => fmt(ms, 0) + " ms");
      const names = [[0, "a hard-edged slice"], [1 / 3, "a pluck that decays"], [2 / 3, "a smooth bell"], [1, "a reversed swell"]];
      const name = names.reduce((best, entry) => (Math.abs(entry[0] - s.shape) < Math.abs(best[0] - s.shape) ? entry : best))[1];
      const ms = (length) => Math.round((length / sampleRate) * 1000) + " ms";
      return `Closest named shape: ${name}. Fade in ${ms(env.attackLen)}, hold ${ms(env.sustainLen)}, fade out ${ms(env.releaseLen)}.`;
    },
  };

  figures.trajectory = {
    label: "How far a grain's replay head is behind the write head over the grain's life",
    height: 280,
    legend: [["Where you asked the grain to start", "ink-2"], ["Where Beads actually plays it", "s1"]],
    controls: [
      { id: "pitch", label: "PITCH", min: -24, max: 24, step: 1, value: 12, format: (v) => (v > 0 ? "+" : "") + v + " semitones" },
      { id: "length", label: "Grain length", min: 0.05, max: 2, step: 0.05, value: 0.6, format: (v) => fmt(v, 2) + " s" },
      { id: "start", label: "TIME (starting distance)", min: 0.02, max: 3, step: 0.02, value: 0.2, format: (v) => fmt(v, 2) + " s back" },
      { id: "reverse", label: "Play backwards", type: "check", value: false },
      { id: "frozen", label: "FREEZE on (write head stopped)", type: "check", value: false },
    ],
    draw(g, s) {
      const { ctx, c } = g;
      const speed = (s.reverse ? -1 : 1) * semitonesToRatio(s.pitch);
      const closing = speed - (s.frozen ? 0 : 1);
      const capacity = 8;
      let start = s.start;
      let length = s.length;
      if (closing !== 0) length = Math.min(length, capacity / Math.abs(closing));
      if (closing > 0) start = Math.max(start, length * closing);
      else if (closing < 0) start = Math.min(start, capacity + length * closing);
      const asked = (t) => s.start - closing * t;
      const actual = (t) => start - closing * t;
      const top = Math.max(1, asked(0), asked(s.length), actual(0), actual(length)) * 1.15;
      const bottom = Math.min(0, asked(s.length)) * 1.15 - 0.08;
      const box = { left: 52, top: 28, width: g.w - 66, height: g.h - 68 };
      const plot = makePlot(g, box, [0, s.length], [bottom, top]);
      const stepY = top > 5 ? 2 : top > 2 ? 1 : 0.5;
      const yTicks = [];
      for (let v = 0; v <= top; v += stepY) yTicks.push([v, fmt(v, 1) + " s"]);
      plot.frame({
        xTicks: [0, 0.25, 0.5, 0.75, 1].map((f) => [f * s.length, fmt(f * s.length, 2) + " s"]),
        yTicks,
        xLabel: "time since the grain started",
        yLabel: "distance behind the write head",
      });
      // The write head sits at distance zero. Below it there is no sound yet.
      ctx.fillStyle = c.s2;
      ctx.globalAlpha = 0.14;
      ctx.fillRect(box.left, plot.sy(0), box.width, box.top + box.height - plot.sy(0));
      ctx.globalAlpha = 1;
      plot.label("write head: nothing is recorded beyond this line", s.length * 0.02, bottom / 2, "left", c.ink);
      const seconds = (v) => fmt(v, 2) + " s back";
      plot.curve(asked, c.ink2, { width: 1.5, dash: [5, 4], name: "asked", format: seconds });
      plot.curve(actual, c.s1, { name: "played", format: seconds });
      plot.dot(0, start, c.s1);
      plot.hover((t) => fmt(t, 2) + " s in");

      const speedText = `Playback speed ${fmt(speed, 2)}x.`;
      if (closing === 0) return `${speedText} The head moves exactly as fast as the write head, so the distance never changes and any starting point is safe.`;
      if (closing > 0) {
        const need = length * closing;
        const moved = start > s.start + 1e-9 ? ` You asked for ${fmt(s.start, 2)} s, so Beads moves the start back to ${fmt(start, 2)} s.` : " Your starting point already allows for that.";
        return `${speedText} The gap shrinks by ${fmt(closing, 2)} s every second, so a ${fmt(length, 2)} s grain needs a head start of ${fmt(need, 2)} s.${moved}`;
      }
      return `${speedText} The gap grows by ${fmt(-closing, 2)} s every second: the head falls further behind, which is always safe until it reaches the far end of the ${capacity} s buffer.`;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 7: when grains are seeded
  // ------------------------------------------------------------------------
  figures.seeds = (function () {
    let draw = 1;
    const logOneMinusX = (x) => -x * (1 + x * (0.5 + x * (0.3333 + x * 0.25)));
    const simulate = (density, seed) => {
      const rate = seedRate(density);
      if (!rate) return [];
      const random = makeRng(seed);
      const sampleRate = 48000;
      const times = [];
      let phase = 0;
      let stretch = 1;
      for (let n = 0; n < sampleRate * 4; n++) {
        const step = clamp((rate.hz / sampleRate) * stretch, 0.000001, 0.25);
        phase += step;
        if (phase >= 1) {
          phase -= 1;
          times.push((n - phase / step) / sampleRate);
          if (rate.random) stretch = -1 / logOneMinusX(0.1 + 0.9 * random());
        }
      }
      return times;
    };
    return {
      label: "A timeline of grain seeds for the chosen DENSITY",
      height: 230,
      controls: [
        { id: "density", label: "DENSITY", min: 0, max: 1, step: 0.005, value: 0.3, format: (v) => fmt(v, 3) },
        { id: "redraw", label: "Roll the dice again", type: "button", onClick: () => { draw++; } },
      ],
      draw(g, s) {
        const { ctx, c } = g;
        const times = simulate(s.density, draw);
        const left = 12;
        const width = g.w - 24;
        let nearest = null;
        const lane = (top, title, from, to) => {
          text(g, title, left, top - 12, { color: c.ink, bold: true });
          ctx.fillStyle = c.rule;
          ctx.globalAlpha = 0.45;
          ctx.fillRect(left, top, width, 56);
          ctx.globalAlpha = 1;
          const shown = times.filter((t) => t >= from && t <= to);
          ctx.strokeStyle = c.s1;
          ctx.lineWidth = shown.length > width / 3 ? 1 : 2;
          ctx.globalAlpha = shown.length > width / 3 ? 0.6 : 1;
          ctx.beginPath();
          shown.forEach((t) => {
            const x = left + ((t - from) / (to - from)) * width;
            ctx.moveTo(x, top + 4);
            ctx.lineTo(x, top + 52);
            const h = g.hover;
            if (h && h.y >= top && h.y <= top + 56 && (!nearest || Math.abs(x - h.x) < Math.abs(nearest.x - h.x))) {
              nearest = { x, t, top };
            }
          });
          ctx.stroke();
          ctx.globalAlpha = 1;
          text(g, fmt(from, 0) + " s", left, top + 68);
          text(g, to < 1 ? Math.round(to * 1000) + " ms" : fmt(to, 0) + " s", left + width, top + 68, { align: "right" });
        };
        lane(28, "Four seconds", 0, 4);
        lane(138, "The first quarter of a second, zoomed in", 0, 0.25);
        if (nearest && Math.abs(nearest.x - g.hover.x) < 20) {
          const i = times.indexOf(nearest.t);
          const lines = ["seed at " + fmt(nearest.t, 3) + " s"];
          if (i > 0) lines.push(fmt((nearest.t - times[i - 1]) * 1000, 1) + " ms after the one before");
          drawTooltip(g, nearest.x, nearest.top + 4, lines, []);
        }
        const rate = seedRate(s.density);
        if (!rate) return "Around 12 o'clock is a dead zone: no grains are seeded at all.";
        const perSecond = times.length / 4;
        if (!rate.random) {
          const tone = rate.hz > 30 ? " That is fast enough to hear as a pitch rather than a rhythm." : "";
          return `Steady: one grain every ${fmt(1000 / rate.hz, rate.hz > 20 ? 2 : 0)} ms (${fmt(rate.hz, rate.hz < 10 ? 2 : 1)} per second).${tone}`;
        }
        return `Random: ${fmt(perSecond, 1)} grains per second in this draw, with gaps between about a tenth and twice the usual spacing.`;
      },
    };
  })();

  // ------------------------------------------------------------------------
  // Chapter 8: attenurandomizers
  // ------------------------------------------------------------------------
  figures.spread = {
    label: "Where grains land for a knob position and an attenurandomizer setting",
    height: 270,
    controls: [
      { id: "base", label: "Main knob (TIME, SIZE or SHAPE)", min: 0, max: 1, step: 0.01, value: 0.4, format: (v) => fmt(v, 2) },
      { id: "amount", label: "Attenurandomizer", min: -1, max: 1, step: 0.02, value: 0.6, format: (v) => (v === 0 ? "12 o'clock" : (v > 0 ? "clockwise " : "counter-clockwise ") + Math.round(Math.abs(v) * 100) + "%") },
    ],
    draw(g, s) {
      const { ctx, c } = g;
      const random = makeRng(21);
      const draws = [];
      for (let i = 0; i < 20000; i++) {
        const blend = s.amount > 0 ? s.amount : Math.min(1, -3 * s.amount * random());
        const target = random();
        draws.push(clamp(s.base + (target - s.base) * blend, 0, 1));
      }
      const bins = 50;
      const counts = new Array(bins).fill(0);
      for (const v of draws) counts[Math.min(bins - 1, Math.floor(v * bins))]++;
      const peak = Math.max(...counts);
      const box = { left: 14, top: 26, width: g.w - 28, height: g.h - 120 };
      text(g, "How often each value comes up, over 20,000 grains", box.left, 12, { color: c.ink, bold: true });
      const barWidth = box.width / bins;
      // Tall bars would hide everything else, so the scale is square-rooted.
      const scale = (count) => Math.sqrt(count / peak);
      let hovered = -1;
      counts.forEach((count, i) => {
        const height = scale(count) * box.height;
        const x = box.left + i * barWidth;
        ctx.fillStyle = c.s1;
        ctx.beginPath();
        ctx.roundRect(x + 1, box.top + box.height - height, Math.max(barWidth - 2, 1), height, [2, 2, 0, 0]);
        ctx.fill();
        if (g.hover && g.hover.x >= x && g.hover.x < x + barWidth && g.hover.y <= box.top + box.height + 6) hovered = i;
      });
      ctx.strokeStyle = c.rule;
      ctx.beginPath();
      ctx.moveTo(box.left, box.top + box.height + 0.5);
      ctx.lineTo(box.left + box.width, box.top + box.height + 0.5);
      ctx.stroke();

      const stripTop = box.top + box.height + 34;
      text(g, "The first 150 grains, one dot each", box.left, stripTop - 14, { color: c.ink, bold: true });
      for (let i = 0; i < 150; i++) {
        ctx.beginPath();
        ctx.arc(box.left + draws[i] * box.width, stripTop + 6 + (i % 5) * 5, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = c.s1;
        ctx.globalAlpha = 0.75;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const knobX = box.left + s.base * box.width;
      ctx.beginPath();
      ctx.moveTo(knobX, box.top - 4);
      ctx.lineTo(knobX, stripTop + 32);
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      text(g, "0", box.left, stripTop + 46);
      text(g, "knob", knobX, stripTop + 46, { align: "center", color: c.ink });
      text(g, "1", box.left + box.width, stripTop + 46, { align: "right" });
      if (hovered >= 0) {
        const share = (counts[hovered] / draws.length) * 100;
        drawTooltip(g, box.left + (hovered + 0.5) * barWidth, box.top, [`values ${fmt(hovered / bins, 2)} to ${fmt((hovered + 1) / bins, 2)}`, fmt(share, 1) + "% of grains"], []);
      }
      if (s.amount === 0) return "At 12 o'clock nothing is random: every grain uses exactly the knob's value.";
      if (s.amount > 0) return "Clockwise: each grain moves part of the way from the knob to a completely random spot. Every value in that range is equally likely.";
      return "Counter-clockwise: most grains stay close to the knob and only a few stray far. The amount of randomness is itself random.";
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 9: dry/wet
  // ------------------------------------------------------------------------
  figures.drywet = {
    label: "The volume of the dry and wet signals as the dry/wet knob turns",
    height: 240,
    legend: [["Dry: the untouched input", "s1"], ["Wet: the grains", "s2"]],
    controls: [{ id: "mix", label: "Dry/wet knob", min: 0, max: 1, step: 0.01, value: 0.5, format: (v) => Math.round(v * 100) + "%" }],
    draw(g, s) {
      const dry = (x) => (1 - x) * (1 + x) * 0.75;
      const wet = (x) => x * (2 - x) * 1.5;
      const box = { left: 40, top: 28, width: g.w - 54, height: g.h - 64 };
      const plot = makePlot(g, box, [0, 1], [0, 1.6]);
      plot.frame({
        xTicks: [[0, "all dry"], [0.5, "half"], [1, "all wet"]],
        yTicks: [[0, "0"], [0.75, "0.75"], [1.5, "1.5"]],
        yLabel: "gain",
      });
      plot.curve(dry, g.c.s1, { name: "dry" });
      plot.curve(wet, g.c.s2, { name: "wet" });
      plot.vline(s.mix, g.c.ink, [3, 3]);
      plot.dot(s.mix, dry(s.mix), g.c.s1);
      plot.dot(s.mix, wet(s.mix), g.c.s2);
      plot.hover((x) => "knob at " + Math.round(x * 100) + "%");
      return `At ${Math.round(s.mix * 100)}% the dry signal is multiplied by ${fmt(dry(s.mix), 2)} and the wet signal by ${fmt(wet(s.mix), 2)}. Neither curve is a straight line: both stay high through the middle, so the mix does not dip in volume half-way.`;
    },
  };

  // ------------------------------------------------------------------------
  // Chapter 10: delay mode
  // ------------------------------------------------------------------------
  figures.rotary = {
    label: "The two heads of the rotary pitch shifter: where they read and how loud each is",
    height: 320,
    legend: [["Head 1", "s1"], ["Head 2", "s2"]],
    controls: [{ id: "pitch", label: "PITCH", min: -12, max: 12, step: 1, value: 7, format: (v) => (v > 0 ? "+" : "") + v + " semitones" }],
    draw(g, s) {
      const windowSamples = 2048;
      const sampleRate = 48000;
      const windowMs = (windowSamples / sampleRate) * 1000;
      const rate = semitonesToRatio(s.pitch) - 1; // samples of drift per sample
      const spanMs = 250;
      const sweep = (ms, offset) => {
        const samples = (ms / 1000) * sampleRate * rate + offset;
        return ((samples % windowSamples) + windowSamples) % windowSamples;
      };
      const gain = (value) => {
        const t = value / windowSamples;
        return t < 0.5 ? 2 * t : 2 - 2 * t;
      };
      const xTicks = [0, 50, 100, 150, 200, 250].map((v) => [v, v + " ms"]);
      const top = { left: 52, top: 30, width: g.w - 66, height: (g.h - 110) / 2 };
      text(g, "How far each head has crept along the tape", top.left, 12, { color: g.c.ink, bold: true });
      const position = makePlot(g, top, [0, spanMs], [0, windowMs * 1.05]);
      position.frame({ xTicks: [], yTicks: [[0, "0"], [windowMs / 2, fmt(windowMs / 2, 0) + " ms"], [windowMs, fmt(windowMs, 0) + " ms"]] });
      const ms = (v) => fmt(v, 1) + " ms";
      const toMs = (samples) => (samples / sampleRate) * 1000;
      position.curve((t) => toMs(sweep(t, 0)), g.c.s1, { steps: 1400, name: "head 1", format: ms });
      position.curve((t) => toMs(sweep(t, windowSamples / 2)), g.c.s2, { steps: 1400, name: "head 2", format: ms });
      position.hover((t) => fmt(t, 0) + " ms");

      const bottom = { left: 52, top: top.top + top.height + 44, width: top.width, height: top.height };
      text(g, "How loud each head is", bottom.left, bottom.top - 16, { color: g.c.ink, bold: true });
      const loudness = makePlot(g, bottom, [0, spanMs], [0, 1.08]);
      loudness.frame({ xTicks, yTicks: [[0, "0%"], [1, "100%"]] });
      const percent = (v) => Math.round(v * 100) + "%";
      loudness.curve((t) => gain(sweep(t, 0)), g.c.s1, { steps: 1400, name: "head 1", format: percent });
      loudness.curve((t) => 1 - gain(sweep(t, 0)), g.c.s2, { steps: 1400, name: "head 2", format: percent });
      loudness.hover((t) => fmt(t, 0) + " ms");
      if (rate === 0) return "At the original pitch the heads do not move at all, and Beads switches to a plain delay tap instead.";
      const period = (windowSamples / Math.abs(rate) / sampleRate) * 1000;
      return `Each head sweeps ${fmt(windowMs, 0)} ms of tape every ${fmt(period, 0)} ms, then jumps back. Look at the moment of a jump: that head's volume is exactly zero, so the jump is silent.`;
    },
  };

  figures.taps = {
    label: "Which multiples of the base delay time are heard as the TIME knob turns",
    height: 230,
    legend: [["Odd multiples", "s1"], ["Even multiples", "s2"]],
    controls: [{ id: "time", label: "TIME", min: 0, max: 1, step: 0.002, value: 0.31, format: (v) => fmt(v, 3) }],
    draw(g, s) {
      const split = (knob) => {
        const multiplier = clamp(knob * 15 + 1, 1, 16);
        const whole = Math.floor(multiplier);
        const fade = clamp(0.5 + 8 * (multiplier - whole - 0.5), 0, 1);
        return { whole, fade };
      };
      const gainOf = (multiple) => (knob) => {
        const { whole, fade } = split(knob);
        if (multiple === whole) return 1 - fade;
        if (multiple === whole + 1) return fade;
        return 0;
      };
      const box = { left: 44, top: 30, width: g.w - 58, height: g.h - 68 };
      const plot = makePlot(g, box, [0, 1], [0, 1.15]);
      plot.frame({
        xTicks: [[0, "0"], [0.25, "0.25"], [0.5, "0.5"], [0.75, "0.75"], [1, "1"]],
        yTicks: [[0, "0%"], [1, "100%"]],
        xLabel: "TIME knob",
        yLabel: "volume of each tap",
      });
      for (let multiple = 1; multiple <= 16; multiple++) {
        const color = multiple % 2 ? g.c.s1 : g.c.s2;
        plot.curve(gainOf(multiple), color, { steps: 1600 });
        if (g.w > 520 || multiple % 2) plot.label(multiple + "x", (multiple - 1) / 15, 1.08, "center", g.c.ink);
      }
      plot.vline(s.time, g.c.ink, [3, 3]);
      const { whole, fade } = split(s.time);
      if (g.hover && g.hover.x >= box.left && g.hover.x <= box.left + box.width) {
        const knob = (g.hover.x - box.left) / box.width;
        const at = split(knob);
        const lines = ["TIME " + fmt(knob, 2), `${at.whole}x: ${Math.round((1 - at.fade) * 100)}%`];
        if (at.fade > 0 && at.whole < 16) lines.push(`${at.whole + 1}x: ${Math.round(at.fade * 100)}%`);
        drawTooltip(g, g.hover.x, box.top + 6, lines, [at.whole % 2 ? g.c.s1 : g.c.s2, at.whole % 2 ? g.c.s2 : g.c.s1]);
      }
      if (fade === 0 || whole >= 16) return `The delay is exactly ${whole} times the base delay time.`;
      if (fade === 1) return `The delay is exactly ${whole + 1} times the base delay time.`;
      return `In between: the ${whole}x tap is at ${Math.round((1 - fade) * 100)}% and the ${whole + 1}x tap at ${Math.round(fade * 100)}%. The delay time never slides, so there is no pitch swoop: one tap fades out while the next fades in.`;
    },
  };

  for (const host of document.querySelectorAll("[data-fig]")) {
    const spec = figures[host.dataset.fig];
    if (spec) mount(host, spec);
  }
})();
