/* ESP32 Classic (ESP-WROOM-32, 3.3V) Interactive Teaching Workbench — v3 Edition
 * Zero external dependencies; 100% standalone & file:// compatible.
 * Implements:
 * - Full-app Light/Dark theme sync (localStorage 'esp32-v3-theme' + prefers-color-scheme)
 * - Demand-driven requestAnimationFrame (0 idle CPU / 0 idle DOM writes)
 * - In-place left-dock control sync (never drops document.activeElement focus)
 * - Dedicated non-overlapping subplot title + horizontal legend header band strictly above ax.y
 * - Fig 1: 3.3V CMOS thresholds, crowbar shoot-through current, GPIO 34 INPUT_PULLUP trap, 5V overvoltage
 * - Fig 2: LEDC 80 MHz / 2^N (up to 40 MHz), honest DSO envelope + 2T zoom, LED CIE gamma, RC DAC, 50 Hz Servo
 * - Fig 3: Uniform floor SAR math, 4 attenuations, ±4 LSB magnifier, phantom alias sine, SAR binary-search & ADC2+Wi-Fi fault
 */
(function () {
  "use strict";

  const VDD = 3.3;
  const ATTEN_TABLE = {
    "0db": { label: "ADC_0db (0 – 0.95 V)", vFs: 0.95, deadV: 0.04, satV: 0.91, codeConst: "ADC_0db" },
    "2_5db": { label: "ADC_2_5db (0 – 1.25 V)", vFs: 1.25, deadV: 0.05, satV: 1.19, codeConst: "ADC_2_5db" },
    "6db": { label: "ADC_6db (0 – 1.75 V)", vFs: 1.75, deadV: 0.07, satV: 1.66, codeConst: "ADC_6db" },
    "11db": { label: "ADC_11db (0 – 3.30 V)", vFs: 3.30, deadV: 0.13, satV: 3.12, codeConst: "ADC_11db" }
  };

  // =========================================================================
  // 1. GLOBAL TEACHING STATE
  // =========================================================================
  function resolveInitialTab() {
    const valid = ["logic", "pwm", "adc"];
    try {
      const param = new URLSearchParams(window.location.search).get("tab");
      if (param && valid.includes(param.toLowerCase())) return param.toLowerCase();
    } catch (e) {}
    return valid.includes(window.ESP32_DEFAULT_TAB) ? window.ESP32_DEFAULT_TAB : "logic";
  }

  const state = {
    activeTab: resolveInitialTab(), // 'logic' | 'pwm' | 'adc'
    running: false,
    simTime: 0,
    ledSimTime: 0,
    lastFrameTs: 0,
    showGrid: true,
    scopeDark: document.documentElement.getAttribute("data-theme") === "dark",
    cursorPos: null,
    labelOffsets: {},
    hoveredLabelId: null,
    draggingLabel: null,

    // Fig 1: Analog vs. Digital & 3.3V CMOS Logic
    logic: {
      fault: "normal",        // 'normal' | 'floating' | 'overvoltage'
      waveform: "sine",       // 'dc' | 'sine' | 'ramp'
      dcOffset: 1.65,         // V (0..3.3)
      noiseSigma: 0.04,       // V (0..0.30)
      hysteresis: false,      // Schmitt Trigger (1.15V / 2.15V)
      internalPullup: true,   // pinMode(pin, INPUT_PULLUP) in floating fault
      extPullup10k: false,    // External 10 kOhm pull-up on GPIO 34
      dividerFix: false       // 10k + 20k voltage divider for 5.0V -> 3.33V
    },

    // Fig 2: ESP32 LEDC PWM, Honest DSO & Physical Loads
    pwm: {
      loadMode: "led",        // 'led' | 'rc' | 'servo'
      ledColor: "red",        // 'red' (Vf=2.0V) | 'blue' (Vf=3.0V)
      rcR_kOhm: 10.0,         // kOhm (1..100)
      rcC_uF: 1.0,            // uF (0.01..10)
      servoBrownout: false,   // Power servo from ESP32 3.3V pin fault vs External 5V
      resolution: 8,          // 1..16 bits
      freq: 120,              // Hz (1 .. 40,000,000)
      dutyPct: 50.0,          // %
      dutyTicks: 128          // 0 .. 2^N
    },

    // Fig 3: ESP32 SAR ADC
    adc: {
      waveform: "dc",         // 'dc' | 'sine'
      vinDc: 1.650,           // V (0..3.300, 1 mV step)
      atten: "11db",          // '0db' | '2_5db' | '6db' | '11db'
      resolution: 12,         // 3, 9, 10, 11, 12
      sampleRate: 120,        // Hz (10..500)
      realSilicon: false,     // <0.13V dead-zone & >3.12V clip (at 11dB)
      calOverlay: false,      // analogReadMilliVolts() eFuse calibrated curve
      sarStep: 12,            // 1..N successive-approximation bit trial step
      adc2WifiFault: false    // GPIO 4 (ADC2) + Wi-Fi active -> ESP_ERR_TIMEOUT
    }
  };

  let renderedTab = null;
  let rafId = 0;

  // =========================================================================
  // 2. MATH & HARDWARE PHYSICS HELPERS
  // =========================================================================
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianNoise(rng) {
    let u = 0;
    let v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  function fmtEng(num) {
    if (!Number.isFinite(num)) return "0 ";
    const abs = Math.abs(num);
    if (abs >= 1e6) return (num / 1e6).toFixed(2).replace(/\.00$/, "") + " M";
    if (abs >= 1e3) return (num / 1e3).toFixed(2).replace(/\.00$/, "") + " k";
    if (abs >= 100) return num.toFixed(1).replace(/\.0$/, "") + " ";
    return num.toFixed(2).replace(/\.?0+$/, "") + " ";
  }

  function evalCrowbarMa(v) {
    // Complementary CMOS input shoot-through current peaks at ~0.85 mA near V_DD/2 = 1.65V
    if (v <= 0.65 || v >= 2.65) return 0;
    const u = (v - 1.65) / 1.0;
    const c = Math.cos(u * (Math.PI / 2));
    return 0.85 * c * c;
  }

  function solveSteadyStateRc(vHigh, dutyFrac, T, tau) {
    if (dutyFrac <= 0) return { vMin: 0, vMax: 0 };
    if (dutyFrac >= 1) return { vMin: vHigh, vMax: vHigh };
    const tOn = dutyFrac * T;
    const tOff = (1 - dutyFrac) * T;
    if (T / tau < 1e-5) {
      const avg = vHigh * dutyFrac;
      const ripple = vHigh * dutyFrac * (1 - dutyFrac) * (T / tau);
      return { vMin: avg - ripple / 2, vMax: avg + ripple / 2 };
    }
    const expOn = Math.exp(-tOn / tau);
    const expOff = Math.exp(-tOff / tau);
    const denom = 1 - expOn * expOff;
    const vMax = denom > 1e-12 ? vHigh * ((1 - expOn) / denom) : vHigh * dutyFrac;
    const vMin = vMax * expOff;
    return { vMin, vMax };
  }

  function evalRcWaveformPoint(phaseFrac, vHigh, dutyFrac, T, tau, vMin, vMax) {
    if (dutyFrac <= 0) return 0;
    if (dutyFrac >= 1) return vHigh;
    const t = phaseFrac * T;
    const tOn = dutyFrac * T;
    if (t <= tOn) {
      return vHigh - (vHigh - vMin) * Math.exp(-t / tau);
    }
    return vMax * Math.exp(-(t - tOn) / tau);
  }

  function computeLedcMetrics() {
    const p = state.pwm;
    const fClk = 80000000; // Classic ESP32 80 MHz APB_CLK
    const maxTicks = Math.pow(2, p.resolution);
    const fMax = fClk / maxTicks;
    const overLimit = p.freq > fMax;
    const fActual = overLimit ? fMax : Math.max(1, p.freq);

    const dutyTicks = clamp(Math.round(p.dutyTicks), 0, maxTicks);
    const dutyFrac = clamp(dutyTicks / maxTicks, 0, 1);
    const periodSec = 1.0 / fActual;
    const tOnSec = dutyFrac * periodSec;
    const vAvg = VDD * dutyFrac;
    const vStepMv = (VDD / maxTicks) * 1000;

    // LED load metrics
    const vf = p.ledColor === "blue" ? 3.0 : 2.0;
    const iPeakMa = Math.max(0, ((VDD - vf) / 220.0) * 1000);
    const iAvgMa = iPeakMa * dutyFrac;
    const ciePerceived = dutyFrac <= 0 ? 0 : Math.pow(dutyFrac, 1 / 2.2);

    // External RC Low-Pass DAC metrics
    const rOhm = Math.max(100, p.rcR_kOhm * 1000);
    const cFarad = Math.max(1e-9, p.rcC_uF * 1e-6);
    const tauRc = rOhm * cFarad;
    const fcHz = 1.0 / (2 * Math.PI * tauRc);
    const rc = solveSteadyStateRc(VDD, dutyFrac, periodSec, tauRc);
    const rcRippleVpp = rc.vMax - rc.vMin;

    // Hobby Servo metrics (50 Hz standard: 1.0 ms -> 0 deg, 1.5 ms -> 90 deg, 2.0 ms -> 180 deg)
    const tOnMs = tOnSec * 1000;
    const servoAngleDeg = clamp(((tOnMs - 1.0) / 1.0) * 180, 0, 180);
    const servoPulseValid = tOnMs >= 0.5 && tOnMs <= 2.5 && Math.abs(fActual - 50) <= 5;

    return {
      fClk,
      maxTicks,
      fMax,
      overLimit,
      fActual,
      dutyTicks,
      dutyFrac,
      periodSec,
      tOnSec,
      tOnMs,
      vAvg,
      vStepMv,
      vf,
      iPeakMa,
      iAvgMa,
      ciePerceived,
      tauRc,
      fcHz,
      rcMin: rc.vMin,
      rcMax: rc.vMax,
      rcRippleVpp,
      servoAngleDeg,
      servoPulseValid
    };
  }

  function evalEsp32Adc(vIn, bits, attenKey, realSilicon) {
    const att = ATTEN_TABLE[attenKey] || ATTEN_TABLE["11db"];
    const vFs = att.vFs;
    const levels = 1 << bits;
    const maxCode = levels - 1;
    const lsbV = vFs / levels;
    const stepMv = lsbV * 1000;
    const vClip = clamp(vIn, 0, vFs);
    const idealCode = Math.min(maxCode, Math.floor((vClip / vFs) * levels));

    let code = idealCode;
    if (realSilicon) {
      if (vIn <= att.deadV) {
        code = 0;
      } else if (vIn >= att.satV) {
        code = maxCode;
      } else {
        const u = (vIn - att.deadV) / (att.satV - att.deadV);
        const sCurve = clamp(u + 0.038 * Math.sin(Math.PI * u), 0, 1);
        code = Math.min(maxCode, Math.floor(sCurve * levels));
      }
    }

    const vQuant = code * lsbV;

    // eFuse calibrated analogReadMilliVolts() model (2-point + LUT curvature correction)
    let calMv;
    if (!realSilicon) {
      calMv = Math.round(vQuant * 1000);
    } else if (code === 0) {
      calMv = 0; // Dead-zone cannot be recovered once raw code = 0
    } else if (code === maxCode) {
      calMv = Math.round(att.satV * 1000);
    } else {
      const sEst = (code + 0.5) / levels;
      // Invert sCurve ~= u + 0.038*sin(pi*u) via 2 Newton steps
      let uEst = sEst;
      for (let k = 0; k < 2; k++) {
        const f = uEst + 0.038 * Math.sin(Math.PI * uEst) - sEst;
        const df = 1 + 0.038 * Math.PI * Math.cos(Math.PI * uEst);
        uEst = clamp(uEst - f / df, 0, 1);
      }
      const vCal = att.deadV + uEst * (att.satV - att.deadV);
      calMv = Math.round(vCal * 1000);
    }

    return {
      vFs,
      levels,
      maxCode,
      lsbV,
      stepMv,
      idealCode,
      code,
      vQuant,
      calMv,
      saturated: vIn > vFs + 1e-6 || (realSilicon && vIn >= att.satV)
    };
  }

  function runSarBinarySearch(vIn, bits, vFs, maxSteps) {
    const levels = 1 << bits;
    const stepsToRun = clamp(maxSteps, 1, bits);
    let confirmedCode = 0;
    const history = [];
    for (let s = 1; s <= stepsToRun; s++) {
      const bitIdx = bits - s;
      const trialCode = confirmedCode | (1 << bitIdx);
      const vDac = (trialCode / levels) * vFs;
      const compHigh = vIn >= vDac - 1e-12;
      if (compHigh) {
        confirmedCode = trialCode;
      }
      history.push({
        step: s,
        bitIdx,
        trialCode,
        confirmedCode,
        vDac,
        compHigh
      });
    }
    const finalVDac = (confirmedCode / levels) * vFs;
    return { confirmedCode, finalVDac, history };
  }

  // =========================================================================
  // 3. CLASSIC MATLAB FIGURE CANVAS RENDERER (NON-OVERLAPPING HEADER BAND)
  // =========================================================================
  const PAL_LIGHT = {
    surround: "#FFFFFF",
    headerStrip: "#FFFFFF",
    axesBg: "#FFFFFF",
    border: "#3A3A3A",
    grid: "#E5E7EB",
    text: "#1A1A1A",
    muted: "#555555",
    c1: "#2B6CB0", // Classic Signal Blue
    c2: "#C2410C", // Classic Signal Orange
    c3: "#1E7A44", // Classic Signal Green
    c4: "#9A6700", // Classic Signal Ochre
    alias: "#B91C1C", // Crimson Alias / Fault
    badgeBg: "rgba(255,255,255,0.95)",
    cursorTipBg: "#FFFFFF",
    cursorTipFg: "#1A1A1A"
  };

  const PAL_DARK = {
    surround: "#0F141E",
    headerStrip: "#151B26",
    axesBg: "#0B0F17",
    border: "#525D70",
    grid: "#1E2634",
    text: "#F0F2F5",
    muted: "#98A2B3",
    c1: "#5B9CE6", // Calm Signal Blue
    c2: "#E8845A", // Signal Orange
    c3: "#4ADE80", // Signal Green
    c4: "#EAB308", // Signal Gold
    alias: "#F87171", // Signal Red / Alias
    badgeBg: "rgba(15,20,30,0.93)",
    cursorTipBg: "#1C2331",
    cursorTipFg: "#F0F2F5"
  };

  function getPal() {
    return state.scopeDark ? PAL_DARK : PAL_LIGHT;
  }

  let activeSubplots = [];
  let activeDraggableLabels = [];
  let figureBounds = { w: 800, h: 500 };

  function hitTestLabel(mx, my) {
    for (let i = activeDraggableLabels.length - 1; i >= 0; i--) {
      const lbl = activeDraggableLabels[i];
      if (mx >= lbl.x && mx <= lbl.x + lbl.w && my >= lbl.y && my <= lbl.y + lbl.h) {
        return lbl;
      }
    }
    return null;
  }

  function drawMovableBox(ctx, id, defX, defY, w, h, drawInner) {
    const off = state.labelOffsets[id] || { dx: 0, dy: 0 };
    const x = clamp(defX + off.dx, 3, Math.max(4, figureBounds.w - w - 3));
    const y = clamp(defY + off.dy, 3, Math.max(4, figureBounds.h - h - 3));
    const isActive = state.hoveredLabelId === id || (state.draggingLabel && state.draggingLabel.id === id);

    ctx.save();
    drawInner(x, y, w, h, isActive);
    if (isActive) {
      ctx.strokeStyle = getPal().c1;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }
    ctx.restore();

    activeDraggableLabels.push({ id, x, y, w, h });
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    if (!text) return [];
    const words = text.split(/\s+/);
    const lines = [];
    let cur = "";
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const test = cur ? cur + " " + w : w;
      if (ctx.measureText(test).width <= maxWidth || !cur) {
        cur = test;
      } else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function layoutLegendRows(ctx, items, maxWidth) {
    if (!items || !items.length) return [];
    const rows = [];
    let curRow = [];
    let curW = 0;
    const swatchW = 20;
    const itemGap = 12;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const iw = swatchW + ctx.measureText(item.label).width;
      const needed = curRow.length === 0 ? iw : curW + itemGap + iw;
      if (needed <= maxWidth || curRow.length === 0) {
        curRow.push({ item, iw });
        curW = needed;
      } else {
        rows.push({ items: curRow, totalW: curW });
        curRow = [{ item, iw }];
        curW = iw;
      }
    }
    if (curRow.length) rows.push({ items: curRow, totalW: curW });
    return rows;
  }

  function niceTicks(minVal, maxVal, approxCount) {
    if (maxVal <= minVal) return [minVal];
    const range = maxVal - minVal;
    const rawStep = range / Math.max(2, approxCount - 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    let step = 10 * mag;
    if (norm <= 1.2) step = 1 * mag;
    else if (norm <= 2.2) step = 2 * mag;
    else if (norm <= 5.5) step = 5 * mag;

    const start = Math.ceil(minVal / step - 1e-9) * step;
    const ticks = [];
    for (let v = start; v <= maxVal + step * 1e-6; v += step) {
      ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return ticks;
  }

  function fmtTick(val, span) {
    const abs = Math.abs(val);
    if (abs < 1e-12) return "0";
    if (span !== undefined && span < 0.02) return val.toFixed(4);
    if (span !== undefined && span < 0.2) return val.toFixed(3);
    if (Number.isInteger(val)) return String(val);
    if (abs >= 100) return val.toFixed(0);
    if (abs >= 10) return val.toFixed(1);
    if (abs >= 1) return val.toFixed(2).replace(/\.?0+$/, "");
    return val.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  }

  function createSubplot(ctx, box, opts) {
    const pal = getPal();
    const isNarrow = box.w < 480;
    const padLeft = isNarrow ? 50 : 62;
    const padRight = isNarrow ? 12 : 20;
    const padBottom = 38;

    // Measure wrapped title + horizontal legend strictly ABOVE ax.y
    const hdrX = box.x + (box.w < 520 ? 10 : padLeft);
    const hdrW = Math.max(80, box.w - (box.w < 520 ? 20 : padLeft + padRight));

    const titleFont = isNarrow ? "bold 11.5px 'Segoe UI', Tahoma, sans-serif" : "bold 12px 'Segoe UI', Tahoma, sans-serif";
    ctx.font = titleFont;
    const titleLines = wrapCanvasText(ctx, opts.title || "", hdrW);

    const legendItemsInit = opts.legend || [];
    ctx.font = "11px 'Segoe UI', Tahoma, sans-serif";
    let legendRows = layoutLegendRows(ctx, legendItemsInit, hdrW);

    const titleLineH = 15;
    const legendRowH = 16;
    const topPad =
      6 +
      titleLines.length * titleLineH +
      (legendRows.length > 0 ? 4 + legendRows.length * legendRowH + 5 : 6);

    const ax = {
      x: box.x + padLeft,
      y: box.y + topPad,
      w: Math.max(60, box.w - padLeft - padRight),
      h: Math.max(52, box.h - topPad - padBottom)
    };
    const { xmin, xmax, ymin, ymax } = opts;
    const xSpan = xmax - xmin;
    const ySpan = ymax - ymin;

    const mapX = (xv) => ax.x + ((xv - xmin) / xSpan) * ax.w;
    const mapY = (yv) => ax.y + ax.h - ((yv - ymin) / ySpan) * ax.h;
    const unmapX = (px) => xmin + ((px - ax.x) / ax.w) * xSpan;
    const unmapY = (py) => ymin + ((ax.y + ax.h - py) / ax.h) * ySpan;

    ctx.fillStyle = pal.axesBg;
    ctx.fillRect(ax.x, ax.y, ax.w, ax.h);

    const xTicks = opts.xticks || niceTicks(xmin, xmax, isNarrow ? 5 : 7);
    const yTicks = opts.yticks || niceTicks(ymin, ymax, ax.h < 120 ? 4 : 6);
    const idPrefix = opts.idPrefix || "sp";
    const deferredOverlays = [];
    const rightCalloutBoxes = [];

    if (opts.yBands) {
      opts.yBands.forEach((b, idx) => {
        const yTop = clamp(mapY(b.y1), ax.y, ax.y + ax.h);
        const yBot = clamp(mapY(b.y0), ax.y, ax.y + ax.h);
        if (yBot > yTop) {
          ctx.fillStyle = b.color;
          ctx.fillRect(ax.x, yTop, ax.w, yBot - yTop);
          const lblText = isNarrow && b.shortLabel ? b.shortLabel : b.label;
          if (lblText && yBot - yTop >= 15) {
            const bid = b.id || `${idPrefix}_band_${idx}`;
            deferredOverlays.push(() => {
              ctx.font = "11px 'Segoe UI', Tahoma, sans-serif";
              const tw = Math.min(ax.w * 0.56, ctx.measureText(lblText).width + 12);
              const th = 17;
              const defX = ax.x + 6;
              const defY = clamp((yTop + yBot) / 2 - th / 2, ax.y + 2, ax.y + ax.h - th - 2);
              drawMovableBox(ctx, bid, defX, defY, tw, th, (x, y, w, h) => {
                ctx.fillStyle = pal.badgeBg;
                ctx.fillRect(x, y, w, h);
                ctx.strokeStyle = pal.border;
                ctx.lineWidth = 0.7;
                ctx.strokeRect(x + 0.5, y + 0.5, w, h);
                ctx.fillStyle = pal.text;
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.fillText(lblText, x + 6, y + h / 2);
              });
            });
          }
        }
      });
    }

    if (state.showGrid) {
      ctx.save();
      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      for (const xt of xTicks) {
        const px = Math.round(mapX(xt)) + 0.5;
        if (px > ax.x && px < ax.x + ax.w) {
          ctx.beginPath();
          ctx.moveTo(px, ax.y);
          ctx.lineTo(px, ax.y + ax.h);
          ctx.stroke();
        }
      }
      for (const yt of yTicks) {
        const py = Math.round(mapY(yt)) + 0.5;
        if (py > ax.y && py < ax.y + ax.h) {
          ctx.beginPath();
          ctx.moveTo(ax.x, py);
          ctx.lineTo(ax.x + ax.w, py);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    const beginClip = () => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(ax.x, ax.y, ax.w, ax.h);
      ctx.clip();
    };
    const endClip = () => ctx.restore();

    function drawLine(xs, ys, color, width, dash) {
      if (!xs.length) return;
      beginClip();
      ctx.strokeStyle = color;
      ctx.lineWidth = width || 2.0;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      for (let i = 0; i < xs.length; i++) {
        const px = mapX(xs[i]);
        const py = mapY(ys[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      endClip();
    }

    function drawStairs(xs, ys, color, width, dash) {
      if (!xs.length) return;
      beginClip();
      ctx.strokeStyle = color;
      ctx.lineWidth = width || 2.0;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      for (let i = 0; i < xs.length; i++) {
        const px = mapX(xs[i]);
        const py = mapY(ys[i]);
        if (i === 0) ctx.moveTo(px, py);
        else {
          ctx.lineTo(px, mapY(ys[i - 1]));
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
      endClip();
    }

    function drawCarrierEnvelope(x0, x1, yLow, yHigh, color) {
      beginClip();
      const px0 = mapX(x0);
      const px1 = mapX(x1);
      const pyTop = mapY(yHigh);
      const pyBot = mapY(yLow);

      ctx.fillStyle = state.scopeDark ? "rgba(76, 194, 255, 0.22)" : "rgba(0, 114, 189, 0.18)";
      ctx.fillRect(px0, pyTop, px1 - px0, pyBot - pyTop);

      // Crisp vertical DSO persistence striations (honest carrier density representation)
      ctx.strokeStyle = state.scopeDark ? "rgba(76, 194, 255, 0.42)" : "rgba(0, 114, 189, 0.34)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let px = Math.ceil(px0); px <= px1; px += 4) {
        ctx.moveTo(px + 0.5, pyTop);
        ctx.lineTo(px + 0.5, pyBot);
      }
      ctx.stroke();

      // Solid top (3.3V) and bottom (0V) envelope rails
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(px0, pyTop);
      ctx.lineTo(px1, pyTop);
      ctx.moveTo(px0, pyBot);
      ctx.lineTo(px1, pyBot);
      ctx.stroke();
      endClip();
    }

    function drawMarkers(xs, ys, color, fill, radius) {
      beginClip();
      const r = radius || 3.8;
      for (let i = 0; i < xs.length; i++) {
        const px = mapX(xs[i]);
        const py = mapY(ys[i]);
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = fill || pal.axesBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
      endClip();
    }

    function drawHLine(yVal, color, dash, label, labelId) {
      const py = mapY(yVal);
      if (py < ax.y || py > ax.y + ax.h) return;
      beginClip();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(dash || [6, 3]);
      ctx.beginPath();
      ctx.moveTo(ax.x, py);
      ctx.lineTo(ax.x + ax.w, py);
      ctx.stroke();
      ctx.setLineDash([]);
      endClip();
      if (label) {
        const lid = labelId || `${idPrefix}_hline_${Math.round(yVal * 100)}`;
        deferredOverlays.push(() => {
          ctx.font = "bold 11px Consolas, monospace";
          const tw = ctx.measureText(label).width + 12;
          const th = 18;
          const defX = ax.x + ax.w - tw - 6;
          let defY = clamp(py - th - 2, ax.y + 3, ax.y + ax.h - th - 3);
          for (const prev of rightCalloutBoxes) {
            if (Math.abs(defY - prev) < th + 2) {
              defY = clamp(prev + th + 3, ax.y + 3, ax.y + ax.h - th - 3);
            }
          }
          rightCalloutBoxes.push(defY);
          drawMovableBox(ctx, lid, defX, defY, tw, th, (x, y, w, h) => {
            ctx.fillStyle = pal.badgeBg;
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, w, h);
            ctx.fillStyle = color;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(label, x + 6, y + h / 2);
          });
        });
      }
    }

    function drawBadge(text, bgColor, textColor, badgeId, alignRight) {
      const bid = badgeId || `${idPrefix}_badge`;
      deferredOverlays.push(() => {
        ctx.font = "bold 11px Consolas, monospace";
        const tw = Math.min(ax.w - 12, ctx.measureText(text).width + 14);
        const th = 20;
        const defX = alignRight ? ax.x + ax.w - tw - 6 : ax.x + 6;
        const defY = ax.y + 6;
        drawMovableBox(ctx, bid, defX, defY, tw, th, (x, y, w, h) => {
          ctx.fillStyle = bgColor;
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = textColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, w, h);
          ctx.fillStyle = textColor;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(text, x + 7, y + h / 2);
        });
      });
    }

    function finalize(extraLegendItems) {
      // Border & Ticks
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(ax.x) + 0.5, Math.round(ax.y) + 0.5, Math.round(ax.w), Math.round(ax.h));

      const tickLen = 4;
      ctx.fillStyle = pal.text;
      ctx.font = "11px Consolas, 'Courier New', monospace";

      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      let lastLabelRight = -Infinity;
      for (const xt of xTicks) {
        const px = Math.round(mapX(xt)) + 0.5;
        if (px < ax.x - 1 || px > ax.x + ax.w + 1) continue;
        ctx.beginPath();
        ctx.moveTo(px, ax.y + ax.h);
        ctx.lineTo(px, ax.y + ax.h - tickLen);
        ctx.moveTo(px, ax.y);
        ctx.lineTo(px, ax.y + tickLen);
        ctx.stroke();
        const txt = fmtTick(xt, xSpan);
        const halfW = ctx.measureText(txt).width / 2;
        if (px - halfW >= lastLabelRight + 6) {
          ctx.fillText(txt, px, ax.y + ax.h + 4);
          lastLabelRight = px + halfW;
        }
      }

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      let lastYLabel = Infinity;
      for (const yt of yTicks) {
        const py = Math.round(mapY(yt)) + 0.5;
        if (py < ax.y - 1 || py > ax.y + ax.h + 1) continue;
        ctx.beginPath();
        ctx.moveTo(ax.x, py);
        ctx.lineTo(ax.x + tickLen, py);
        ctx.moveTo(ax.x + ax.w, py);
        ctx.lineTo(ax.x + ax.w - tickLen, py);
        ctx.stroke();
        if (Math.abs(py - lastYLabel) >= 12) {
          ctx.fillText(fmtTick(yt, ySpan), ax.x - 5, py);
          lastYLabel = py;
        }
      }

      // Render Dedicated Non-Overlapping Title + Horizontal Legend Strip STRICTLY ABOVE ax.y
      let curHdrY = box.y + 5;
      ctx.font = titleFont;
      ctx.fillStyle = pal.text;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const centerHdrX = hdrX + hdrW / 2;
      for (let i = 0; i < titleLines.length; i++) {
        ctx.fillText(titleLines[i], centerHdrX, curHdrY);
        curHdrY += titleLineH;
      }

      const finalLegend = legendItemsInit.length ? legendItemsInit : (extraLegendItems || []);
      if (finalLegend.length) {
        ctx.font = "11px 'Segoe UI', Tahoma, sans-serif";
        if (!legendItemsInit.length) {
          legendRows = layoutLegendRows(ctx, finalLegend, hdrW);
        }
        curHdrY += 2;
        for (let r = 0; r < legendRows.length; r++) {
          const row = legendRows[r];
          let lx = Math.max(hdrX, centerHdrX - row.totalW / 2);
          const midY = Math.min(ax.y - 7, curHdrY + 7);
          for (let j = 0; j < row.items.length; j++) {
            const { item, iw } = row.items[j];
            ctx.save();
            ctx.strokeStyle = item.color;
            ctx.lineWidth = 2.2;
            ctx.setLineDash(item.dash || []);
            ctx.beginPath();
            ctx.moveTo(lx, midY);
            ctx.lineTo(lx + 15, midY);
            ctx.stroke();
            ctx.setLineDash([]);
            if (item.marker) {
              ctx.beginPath();
              ctx.arc(lx + 7.5, midY, 2.8, 0, Math.PI * 2);
              ctx.fillStyle = item.color;
              ctx.fill();
            }
            ctx.fillStyle = pal.text;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(item.label, lx + 19, midY);
            ctx.restore();
            lx += iw + 12;
          }
          curHdrY += legendRowH;
        }
      }

      if (opts.xlabel) {
        ctx.fillStyle = pal.text;
        ctx.font = "11.5px 'Segoe UI', Tahoma, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(opts.xlabel, ax.x + ax.w / 2, ax.y + ax.h + 19);
      }

      if (opts.ylabel) {
        ctx.save();
        ctx.translate(box.x + 13, ax.y + ax.h / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = pal.text;
        ctx.font = "11.5px 'Segoe UI', Tahoma, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(opts.ylabel, 0, 0);
        ctx.restore();
      }

      for (const fn of deferredOverlays) fn();
    }

    const sp = {
      ax,
      xmin,
      xmax,
      ymin,
      ymax,
      xUnit: opts.xUnit || "",
      yUnit: opts.yUnit || "",
      series: [],
      mapX,
      mapY,
      unmapX,
      unmapY,
      beginClip,
      endClip,
      drawLine,
      drawStairs,
      drawCarrierEnvelope,
      drawMarkers,
      drawHLine,
      drawBadge,
      finalize,
      registerTrace(name, xs, ys, color) {
        sp.series.push({ name, xs, ys, color });
      }
    };
    activeSubplots.push(sp);
    return sp;
  }

  function renderDataCursor(ctx) {
    const readoutEl = document.getElementById("cursorReadout");
    if (state.draggingLabel || state.hoveredLabelId) return;
    if (!state.cursorPos) {
      if (readoutEl) readoutEl.textContent = "Cursor: [Move pointer or focus plot + ←/→]";
      return;
    }
    const { x: mx, y: my } = state.cursorPos;
    const hit = activeSubplots.find(
      (s) => mx >= s.ax.x && mx <= s.ax.x + s.ax.w && my >= s.ax.y && my <= s.ax.y + s.ax.h
    );
    if (!hit) {
      if (readoutEl) readoutEl.textContent = "Cursor: [Move pointer or focus plot + ←/→]";
      return;
    }

    let snapX = hit.unmapX(mx);
    let snapY = hit.unmapY(my);
    let label = "Axes";
    let color = getPal().c1;
    let bestD = Infinity;

    for (const s of hit.series) {
      for (let i = 0; i < s.xs.length; i++) {
        const d = state.cursorPos.xOnly
          ? Math.abs(hit.mapX(s.xs[i]) - mx)
          : Math.hypot(hit.mapX(s.xs[i]) - mx, hit.mapY(s.ys[i]) - my);
        if (d < bestD) {
          bestD = d;
          snapX = s.xs[i];
          snapY = s.ys[i];
          label = s.name;
          color = s.color;
        }
      }
      if (state.cursorPos.xOnly && hit.series.length) break;
    }

    const cx = clamp(hit.mapX(snapX), hit.ax.x, hit.ax.x + hit.ax.w);
    const cy = clamp(hit.mapY(snapY), hit.ax.y, hit.ax.y + hit.ax.h);
    const pal = getPal();
    ctx.save();
    ctx.strokeStyle = pal.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, hit.ax.y);
    ctx.lineTo(cx, hit.ax.y + hit.ax.h);
    ctx.moveTo(hit.ax.x, cy);
    ctx.lineTo(hit.ax.x + hit.ax.w, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = pal.axesBg;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.fillRect(cx - 4, cy - 4, 8, 8);
    ctx.strokeRect(cx - 4, cy - 4, 8, 8);

    const xStr = fmtTick(snapX, hit.xmax - hit.xmin);
    const yStr = fmtTick(snapY, hit.ymax - hit.ymin);
    const t1 = label;
    const t2 = `X: ${xStr} ${hit.xUnit}`;
    const t3 = `Y: ${yStr} ${hit.yUnit}`;
    ctx.font = "11px Consolas, monospace";
    const bw = Math.max(ctx.measureText(t1).width, ctx.measureText(t2).width, ctx.measureText(t3).width) + 14;
    const bh = 46;
    let bx = cx + 10;
    let by = cy - bh - 8;
    if (bx + bw > hit.ax.x + hit.ax.w) bx = Math.max(hit.ax.x + 2, cx - bw - 10);
    if (by < hit.ax.y) by = Math.min(hit.ax.y + hit.ax.h - bh - 2, cy + 10);
    ctx.fillStyle = pal.cursorTipBg;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh);
    ctx.fillStyle = pal.cursorTipFg;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(t1, bx + 6, by + 4);
    ctx.fillText(t2, bx + 6, by + 18);
    ctx.fillText(t3, bx + 6, by + 31);
    ctx.restore();

    if (readoutEl) {
      readoutEl.textContent = `${label} | X: ${xStr} ${hit.xUnit} | Y: ${yStr} ${hit.yUnit}`;
    }
  }

  // =========================================================================
  // 4. FIGURE 1: 3.3V CMOS THRESHOLDS, CROWBAR CURRENT & INPUT FAULTS
  // =========================================================================
  let lastLogicStats = {
    vNow: 1.65,
    vSourceNow: 1.65,
    gpioState: 1,
    transitions: 0,
    gpio4Edges: 0,
    crowbarMa: 0.85,
    esdClampMa: 0,
    zone: "UNCERTAIN ZONE"
  };

  function setAlertBar(kind, msg) {
    const alertBar = document.getElementById("hwAlertBar");
    if (!alertBar) return;
    if (!msg) {
      alertBar.className = "hw-alert-bar";
      alertBar.textContent = "";
      return;
    }
    alertBar.textContent = msg;
    alertBar.className = "hw-alert-bar visible" + (kind ? " " + kind : "");
  }

  function renderLogicFigure(ctx, W, H) {
    const pal = getPal();
    const L = state.logic;
    const N = 360;
    const tMaxMs = 1000;
    const rng = mulberry32(104729);
    const V_IL = 0.825;
    const V_IH = 2.475;
    const V_T_LO = 1.15;
    const V_T_HI = 2.15;
    const shift = state.running ? state.simTime * 0.25 : 0;

    const ts = [];
    const vs = [];
    const vsSecondary = [];
    const dig = [];
    const digSecondary = [];

    if (L.fault === "floating") {
      // Pushbutton to GND pressed [350..650 ms], OPEN otherwise
      // Compare GPIO 4 (has ~45k internal pull-up) vs GPIO 34 (input-only 34..39: NO internal pull-up silicon!)
      let g34 = 0;
      let g4 = 1;
      let edges34 = 0;
      let edges4 = 0;
      for (let i = 0; i <= N; i++) {
        const frac = i / N;
        const tMs = frac * tMaxMs;
        const tSec = frac;
        const pressed = tMs >= 350 && tMs <= 650;
        const hum = 1.62 + 1.18 * Math.sin(2 * Math.PI * 50 * (tSec + shift)) + gaussianNoise(rng) * 0.08;

        const v4 = pressed ? 0.0 : (L.internalPullup ? 3.30 : clamp(hum, 0, VDD));
        const v34 = pressed ? 0.0 : (L.extPullup10k ? 3.30 : clamp(hum, 0, VDD));

        ts.push(tMs);
        vs.push(v34);
        vsSecondary.push(v4);

        const next4 = v4 >= 1.65 ? 1 : 0;
        if (i > 0 && next4 !== g4) { g4 = next4; edges4++; } else if (i === 0) g4 = next4;

        if (i === 0) {
          g34 = v34 >= 1.65 ? 1 : 0;
        } else if (L.hysteresis) {
          if (g34 === 0 && v34 >= V_T_HI) { g34 = 1; edges34++; }
          else if (g34 === 1 && v34 <= V_T_LO) { g34 = 0; edges34++; }
        } else {
          const next34 = v34 >= 1.65 ? 1 : 0;
          if (next34 !== g34) { g34 = next34; edges34++; }
        }
        dig.push(g34 * VDD);
        digSecondary.push(g4 * VDD);
      }

      const vNow = vs[80]; // Released state sample
      lastLogicStats = {
        vNow,
        vSourceNow: vNow,
        gpioState: dig[80] > 1.65 ? 1 : 0,
        transitions: edges34,
        gpio4Edges: edges4,
        crowbarMa: evalCrowbarMa(vNow),
        esdClampMa: 0,
        zone: L.extPullup10k ? "PULLED HIGH (External 10 kΩ)" : "FLOATING Hi-Z (50 Hz Mains Hum!)"
      };

      if (!L.extPullup10k) {
        setAlertBar(
          "error",
          `GPIO 34–39 INPUT_PULLUP TRAP: Input-only pins (GPIO 34, 35, 36, 39) have NO internal pull-up MOSFETs in silicon! Even with pinMode(34, INPUT_PULLUP), GPIO 34 floats Hi-Z with 50 Hz hum (${edges34} false edges vs ${edges4} clean edges on GPIO 4). Add an external 10 kΩ pull-up to 3.3V!`
        );
      } else {
        setAlertBar(
          "ok",
          `FIXED WITH EXTERNAL 10 kΩ PULL-UP: External 10 kΩ resistor holds input-only GPIO 34 cleanly at 3.30 V when the button is open (${edges34} clean edges).`
        );
      }

      const h1 = Math.floor(H * 0.56);
      const sp1 = createSubplot(ctx, { x: 0, y: 0, w: W, h: h1 }, {
        idPrefix: "logic_sp1",
        xmin: 0, xmax: tMaxMs, ymin: -0.25, ymax: 3.6,
        title: "Floating Button [Pressed 350–650 ms]: GPIO 34 (Input-Only) vs. GPIO 4",
        xlabel: "Time (ms)", ylabel: "Pin Voltage (V)", xUnit: "ms", yUnit: "V",
        legend: [
          { label: L.extPullup10k ? "GPIO 34 + Ext 10kΩ (Clean)" : "GPIO 34 (Hi-Z 50Hz Hum!)", color: pal.alias },
          { label: L.internalPullup ? "GPIO 4 (INPUT_PULLUP = 3.3V)" : "GPIO 4 (Floating)", color: pal.c1, dash: [6, 3] }
        ],
        yBands: [
          { id: "lg_low", y0: 0, y1: V_IL, color: state.scopeDark ? "rgba(0,180,90,0.14)" : "rgba(16,124,16,0.12)", label: "VALID LOW (0 – 0.825 V)", shortLabel: "LOW <=0.83V" },
          { id: "lg_mid", y0: V_IL, y1: V_IH, color: state.scopeDark ? "rgba(255,180,0,0.12)" : "rgba(237,177,32,0.15)", label: "UNCERTAIN (0.825 – 2.475 V)", shortLabel: "UNCERTAIN" },
          { id: "lg_hi", y0: V_IH, y1: VDD, color: state.scopeDark ? "rgba(0,140,255,0.14)" : "rgba(0,114,189,0.13)", label: "VALID HIGH (2.475 – 3.30 V)", shortLabel: "HIGH >=2.48V" }
        ]
      });
      sp1.drawLine(ts, vsSecondary, pal.c1, 2.0, [6, 3]);
      sp1.drawLine(ts, vs, pal.alias, 2.0);
      sp1.registerTrace("GPIO 34 Voltage", ts, vs, pal.alias);
      sp1.registerTrace("GPIO 4 Voltage", ts, vsSecondary, pal.c1);
      sp1.finalize();

      const sp2 = createSubplot(ctx, { x: 0, y: h1, w: W, h: H - h1 }, {
        idPrefix: "logic_sp2",
        xmin: 0, xmax: tMaxMs, ymin: -0.35, ymax: 3.7,
        yticks: [0, 3.3],
        title: `digitalRead() Result — GPIO 34 Edges: ${edges34} vs. GPIO 4 Edges: ${edges4}`,
        xlabel: "Time (ms)", ylabel: "Logic Read (V)", xUnit: "ms", yUnit: "V",
        legend: [
          { label: `digitalRead(34) [${edges34} edges]`, color: pal.alias },
          { label: `digitalRead(4) [${edges4} edges]`, color: pal.c1, dash: [6, 3] }
        ]
      });
      sp2.drawStairs(ts, digSecondary, pal.c1, 2.0, [6, 3]);
      sp2.drawStairs(ts, dig, pal.alias, 2.1);
      sp2.registerTrace("digitalRead(34)", ts, dig, pal.alias);
      sp2.finalize();
      return;
    }

    if (L.fault === "overvoltage") {
      // 5.0V Sensor driving 3.3V ESP32 GPIO
      let gpio = 0;
      let transitions = 0;
      for (let i = 0; i <= N; i++) {
        const frac = i / N;
        const tMs = frac * tMaxMs;
        const ph = ((2.0 * (frac + shift)) % 1 + 1) % 1;
        // Trapezoidal 5V sensor pulse
        let u = 0;
        if (ph < 0.08) u = ph / 0.08;
        else if (ph < 0.50) u = 1;
        else if (ph < 0.58) u = 1 - (ph - 0.50) / 0.08;
        const vSrc = 5.0 * u + (L.noiseSigma > 0 ? gaussianNoise(rng) * L.noiseSigma : 0);
        const vSrcClamped = clamp(vSrc, 0, 5.2);

        // Without divider: ESP32 ESD diode to 3.3V clamps pin around ~3.92V with ~14 mA fault current!
        // With 10k + 20k divider: V_pin = V_src * (20 / 30) -> 3.33V max!
        let vPin;
        if (L.dividerFix) {
          vPin = vSrcClamped * (20.0 / 30.0);
        } else {
          vPin = vSrcClamped > 3.55 ? 3.55 + 0.25 * (vSrcClamped - 3.55) : vSrcClamped;
        }

        ts.push(tMs);
        vs.push(vPin);
        vsSecondary.push(vSrcClamped);

        const nextG = vPin >= 1.65 ? 1 : 0;
        if (i > 0 && nextG !== gpio) { gpio = nextG; transitions++; } else if (i === 0) gpio = nextG;
        dig.push(gpio * VDD);
      }

      const vPeakPin = L.dividerFix ? 3.33 : 3.91;
      const esdMa = L.dividerFix ? 0 : 14.2;
      lastLogicStats = {
        vNow: vPeakPin,
        vSourceNow: 5.0,
        gpioState: 1,
        transitions,
        gpio4Edges: transitions,
        crowbarMa: 0,
        esdClampMa: esdMa,
        zone: L.dividerFix ? "SAFE HIGH (3.33V <= 3.60V Max)" : "OVERVOLTAGE DANGER (> 3.60V Abs Max!)"
      };

      if (!L.dividerFix) {
        setAlertBar(
          "error",
          `5.0V OVERVOLTAGE FAULT: Classic ESP32 GPIOs are NOT 5V-tolerant (Abs Max = VDD + 0.3V = 3.60 V)! Direct 5.0V sensor output dumps ~${esdMa.toFixed(1)} mA into the ESD clamp diode, risking latch-up & permanent pad damage. Enable the 10kΩ + 20kΩ divider fix!`
        );
      } else {
        setAlertBar(
          "ok",
          "SAFE 10 kΩ + 20 kΩ VOLTAGE DIVIDER: Scales 5.00 V sensor down to 5.0 × 20/(10+20) = 3.33 V (>= 2.48V Valid HIGH and safely below 3.60V Abs Max)!"
        );
      }

      const h1 = Math.floor(H * 0.58);
      const sp1 = createSubplot(ctx, { x: 0, y: 0, w: W, h: h1 }, {
        idPrefix: "logic_sp1",
        xmin: 0, xmax: tMaxMs, ymin: -0.25, ymax: 5.45,
        title: "5.0V Sensor Output vs. ESP32 3.3V GPIO Pin Voltage (Abs Max = 3.60 V)",
        xlabel: "Time (ms)", ylabel: "Voltage (V)", xUnit: "ms", yUnit: "V",
        legend: [
          { label: "Raw 5.0V Sensor", color: pal.muted, dash: [5, 3] },
          { label: L.dividerFix ? "GPIO w/ 10k+20k Divider (3.33V)" : "GPIO Clamped >3.6V (ESD Fault!)", color: L.dividerFix ? pal.c3 : pal.alias }
        ],
        yBands: [
          { id: "ov_hi", y0: V_IH, y1: 3.60, color: state.scopeDark ? "rgba(0,180,90,0.14)" : "rgba(16,124,16,0.13)", label: "SAFE HIGH (2.48 – 3.60 V)", shortLabel: "SAFE HIGH" },
          { id: "ov_danger", y0: 3.60, y1: 5.45, color: state.scopeDark ? "rgba(255,70,70,0.20)" : "rgba(196,43,28,0.16)", label: "ESD CLAMP DANGER (> 3.60 V Abs Max!)", shortLabel: "DANGER >3.6V" }
        ]
      });
      sp1.drawLine(ts, vsSecondary, pal.muted, 1.6, [5, 3]);
      sp1.drawLine(ts, vs, L.dividerFix ? pal.c3 : pal.alias, 2.3);
      sp1.drawHLine(3.60, pal.alias, [4, 3], "Abs Max 3.60V", "ov_absmax");
      sp1.registerTrace("ESP32 GPIO Pin", ts, vs, L.dividerFix ? pal.c3 : pal.alias);
      sp1.registerTrace("5.0V Sensor", ts, vsSecondary, pal.muted);
      sp1.finalize();

      const sp2 = createSubplot(ctx, { x: 0, y: h1, w: W, h: H - h1 }, {
        idPrefix: "logic_sp2",
        xmin: 0, xmax: tMaxMs, ymin: -0.35, ymax: 3.7,
        yticks: [0, 3.3],
        title: `ESP32 digitalRead() Output (${L.dividerFix ? "Safe 3.33V Level Shift" : "Reading 1 While Damaging ESD Diode!"})`,
        xlabel: "Time (ms)", ylabel: "Logic Out (V)", xUnit: "ms", yUnit: "V",
        legend: [{ label: "ESP32 digitalRead() -> 0V or 3.3V", color: pal.c2 }]
      });
      sp2.drawStairs(ts, dig, pal.c2, 2.2);
      sp2.registerTrace("Digital Output", ts, dig, pal.c2);
      sp2.finalize();
      return;
    }

    // Normal 0..3.3V Signal Mode
    let gpio = 0;
    let transitions = 0;
    let maxCrowbar = 0;
    for (let i = 0; i <= N; i++) {
      const frac = i / N;
      const tSec = frac;
      let base = L.dcOffset;
      if (L.waveform === "sine") {
        base = clamp(L.dcOffset + 1.35 * Math.sin(2 * Math.PI * 1.5 * (tSec + shift)), 0, VDD);
      } else if (L.waveform === "ramp") {
        const p = ((0.8 * (tSec + shift)) % 1 + 1) % 1;
        base = p < 0.5 ? p * 2 * VDD : (1 - p) * 2 * VDD;
      }
      const noise = L.noiseSigma > 0 ? gaussianNoise(rng) * L.noiseSigma : 0;
      const v = clamp(base + noise, 0, VDD);
      ts.push(frac * tMaxMs);
      vs.push(v);
      maxCrowbar = Math.max(maxCrowbar, evalCrowbarMa(v));

      if (i === 0) {
        gpio = v >= 1.65 ? 1 : 0;
      } else if (L.hysteresis) {
        if (gpio === 0 && v >= V_T_HI) { gpio = 1; transitions++; }
        else if (gpio === 1 && v <= V_T_LO) { gpio = 0; transitions++; }
      } else {
        const nextG = v >= 1.65 ? 1 : 0;
        if (nextG !== gpio) { gpio = nextG; transitions++; }
      }
      dig.push(gpio * VDD);
    }

    const sampleIdx = L.waveform === "dc" ? vs.length - 1 : Math.floor(vs.length / 2);
    const vNow = vs[sampleIdx];
    const gpioNow = dig[sampleIdx] > 1.65 ? 1 : 0;
    const crowNow = evalCrowbarMa(vNow);
    let zone = "UNCERTAIN ZONE (0.825 – 2.475 V)";
    if (vNow <= V_IL) zone = "VALID LOW (0.00 – 0.825 V)";
    else if (vNow >= V_IH) zone = "VALID HIGH (2.475 – 3.30 V)";

    lastLogicStats = {
      vNow,
      vSourceNow: vNow,
      gpioState: gpioNow,
      transitions,
      gpio4Edges: transitions,
      crowbarMa: L.waveform === "dc" ? crowNow : Math.max(crowNow, maxCrowbar * 0.8),
      esdClampMa: 0,
      zone
    };

    if (L.waveform === "dc" && vNow > V_IL && vNow < V_IH) {
      setAlertBar(
        "",
        `CMOS UNCERTAIN ZONE (${vNow.toFixed(2)} V): Both PMOS & NMOS partially conduct -> ~${crowNow.toFixed(2)} mA crowbar shoot-through current${L.hysteresis ? " (Schmitt holds logic state, but static crowbar current still flows!)." : " + noise chatter glitches! Enable Schmitt Trigger or drive rail-to-rail."}`
      );
    } else if (!L.hysteresis && transitions > 8) {
      setAlertBar(
        "",
        `NOISE CHATTER (${transitions} digital edges!): Noisy input crossing 1.65 V causes multiple false interrupts & ~0.85 mA crowbar spikes. Enable Schmitt Trigger hysteresis!`
      );
    } else {
      setAlertBar("", "");
    }

    const h1 = Math.floor(H * 0.56);
    const sp1 = createSubplot(ctx, { x: 0, y: 0, w: W, h: h1 }, {
      idPrefix: "logic_sp1",
      xmin: 0, xmax: tMaxMs, ymin: -0.2, ymax: 3.55,
      title: "Continuous Analog Input vs. ESP32 3.3V CMOS Thresholds (0.825V / 2.475V)",
      xlabel: "Time (ms)", ylabel: "Analog In (V)", xUnit: "ms", yUnit: "V",
      legend: [
        { label: "Analog Input v(t)", color: pal.c1 },
        { label: L.hysteresis ? "Schmitt (1.15V / 2.15V)" : "Single Threshold (1.65V)", color: pal.c2, dash: [5, 3] }
      ],
      yBands: [
        { id: "logic_band_low", y0: 0, y1: V_IL, color: state.scopeDark ? "rgba(0,180,90,0.15)" : "rgba(119,172,48,0.16)", label: "LOW (0): 0.00 – 0.825 V", shortLabel: "LOW <=0.83V" },
        { id: "logic_band_mid", y0: V_IL, y1: V_IH, color: state.scopeDark ? "rgba(255,180,0,0.12)" : "rgba(237,177,32,0.16)", label: "UNCERTAIN + CROWBAR: 0.825 – 2.475 V", shortLabel: "UNCERTAIN" },
        { id: "logic_band_hi", y0: V_IH, y1: VDD, color: state.scopeDark ? "rgba(0,140,255,0.15)" : "rgba(0,114,189,0.14)", label: "HIGH (1): 2.475 – 3.30 V", shortLabel: "HIGH >=2.48V" }
      ]
    });
    sp1.drawLine(ts, vs, pal.c1, 2.2);
    sp1.registerTrace("Analog Input", ts, vs, pal.c1);
    if (L.hysteresis) {
      sp1.drawHLine(V_T_HI, pal.c2, [5, 3], "V_T+ 2.15V", "logic_thresh_hi");
      sp1.drawHLine(V_T_LO, pal.c3, [5, 3], "V_T- 1.15V", "logic_thresh_lo");
    } else {
      sp1.drawHLine(1.65, pal.c2, [5, 3], "Mid 1.65V", "logic_thresh_single");
    }
    sp1.finalize();

    const sp2 = createSubplot(ctx, { x: 0, y: h1, w: W, h: H - h1 }, {
      idPrefix: "logic_sp2",
      xmin: 0, xmax: tMaxMs, ymin: -0.35, ymax: 3.7,
      yticks: [0, 1.65, 3.3],
      title: `Digital Output — What ESP32 digitalRead() Sees (Transitions: ${transitions})`,
      xlabel: "Time (ms)", ylabel: "Digital Out (V)", xUnit: "ms", yUnit: "V",
      legend: [{ label: "ESP32 digitalRead() -> 0V (LOW) or 3.3V (HIGH)", color: pal.c2 }]
    });
    sp2.drawStairs(ts, dig, pal.c2, 2.3);
    sp2.registerTrace("Digital Output", ts, dig, pal.c2);
    sp2.finalize();
  }

  // =========================================================================
  // 5. FIGURE 2: ESP32 LEDC PWM (80 MHz / 2^N, HONEST DSO, 3 PHYSICAL LOADS)
  // =========================================================================
  function buildExactPwmPulses(tMaxUnits, periodUnits, dutyFrac, vHigh) {
    const xs = [];
    const ys = [];
    if (dutyFrac <= 0) return { xs: [0, tMaxUnits], ys: [0, 0] };
    if (dutyFrac >= 1) return { xs: [0, tMaxUnits], ys: [vHigh, vHigh] };
    const nCycles = Math.ceil(tMaxUnits / periodUnits);
    for (let k = 0; k < nCycles; k++) {
      const t0 = k * periodUnits;
      if (t0 >= tMaxUnits) break;
      const tFall = t0 + dutyFrac * periodUnits;
      const tEnd = Math.min((k + 1) * periodUnits, tMaxUnits);
      xs.push(t0, t0);
      ys.push(0, vHigh);
      if (tFall <= tMaxUnits) {
        xs.push(tFall, tFall, tEnd);
        ys.push(vHigh, 0, 0);
      } else {
        xs.push(tMaxUnits);
        ys.push(vHigh);
        break;
      }
    }
    return { xs, ys };
  }

  function renderPwmFigure(ctx, W, H) {
    const pal = getPal();
    const p = state.pwm;
    const m = computeLedcMetrics();

    // Hardware Alert Bar priority
    if (m.overLimit) {
      setAlertBar(
        "error",
        `ESP32 80 MHz APB_CLK LIMIT: At ${p.resolution}-bit (${m.maxTicks} ticks), f_max = 80 MHz / 2^${p.resolution} = ${fmtEng(m.fMax)}Hz! Requested ${fmtEng(p.freq)}Hz clamped to ${fmtEng(m.fActual)}Hz.`
      );
    } else if (p.loadMode === "servo" && p.servoBrownout) {
      setAlertBar(
        "error",
        "SERVO 3.3V RAIL BROWNOUT FAULT: Hobby servos draw 500–800 mA surge current! Powering from ESP32 3.3V/GPIO sags VDD below 2.43 V -> BROWNOUT_RST reboot loop! Power servo from External 5V + Shared GND."
      );
    } else if (p.loadMode === "servo" && Math.abs(m.fActual - 50) > 5) {
      setAlertBar(
        "",
        `SERVO FREQUENCY WARNING: Standard hobby servos expect 50 Hz (20 ms period) with 1.0–2.0 ms pulses. Current PWM is ${fmtEng(m.fActual)}Hz.`
      );
    } else {
      setAlertBar("", "");
    }

    // 3-Subplot Layout: stacks 3x1 when W < 560, otherwise 1 top + 2 bottom
    const stacked = W < 560;
    let box1, box2, box3;
    if (stacked) {
      const hSub = Math.floor(H / 3);
      box1 = { x: 0, y: 0, w: W, h: hSub };
      box2 = { x: 0, y: hSub, w: W, h: hSub };
      box3 = { x: 0, y: hSub * 2, w: W, h: H - hSub * 2 };
    } else {
      const hTop = Math.floor(H * 0.50);
      const wLeft = Math.floor(W * 0.52);
      box1 = { x: 0, y: 0, w: W, h: hTop };
      box2 = { x: 0, y: hTop, w: wLeft, h: H - hTop };
      box3 = { x: wLeft, y: hTop, w: W - wLeft, h: H - hTop };
    }

    // --- SUBPLOT 1: Fixed 100 ms Overview (Exact Pulses vs Honest DSO Carrier Envelope) ---
    const winSec = 0.100;
    const xMaxMs = 100;
    const numPeriods = winSec * m.fActual;
    const periodMs = 1000 / m.fActual;

    const leg1 = [{ label: `GPIO Pin (0/3.3V, ${fmtEng(m.fActual)}Hz)`, color: pal.c1 }];
    if (p.loadMode === "rc") {
      leg1.push({ label: `RC DAC V_out (ΔVpp=${(m.rcRippleVpp * 1000).toFixed(0)}mV)`, color: pal.c2 });
    } else if (p.loadMode === "servo" && p.servoBrownout) {
      leg1.push({ label: "3.3V Rail Sag (<2.43V Brownout!)", color: pal.alias });
    }
    leg1.push({ label: `V_avg = ${m.vAvg.toFixed(2)}V`, color: pal.c4, dash: [6, 3] });

    const sp1 = createSubplot(ctx, box1, {
      idPrefix: "pwm_sp1",
      xmin: 0, xmax: xMaxMs, ymin: -0.25, ymax: 3.65,
      title: `100 ms Scope Overview — ${p.loadMode === "led" ? "Raw Digital Pulses (No Fake RC Ramp!)" : p.loadMode === "rc" ? `RC Low-Pass Filter (fc = ${m.fcHz.toFixed(1)} Hz)` : `Servo Frame (${m.tOnMs.toFixed(2)} ms Pulse -> ${m.servoAngleDeg.toFixed(0)}°)`}`,
      xlabel: `Time (ms) — ${numPeriods >= 100 ? fmtEng(numPeriods) + "cycles" : numPeriods.toFixed(1) + " cycles"} in 100 ms`,
      ylabel: "Voltage (V)", xUnit: "ms", yUnit: "V",
      legend: leg1
    });

    const pxPerPeriod = sp1.ax.w / numPeriods;
    if (m.dutyFrac <= 0 || m.dutyFrac >= 1 || pxPerPeriod >= 3.0) {
      const sq = buildExactPwmPulses(xMaxMs, periodMs, m.dutyFrac, VDD);
      sp1.drawLine(sq.xs, sq.ys, pal.c1, pxPerPeriod < 8 ? 1.2 : 1.8);
      sp1.registerTrace("GPIO Pin", sq.xs, sq.ys, pal.c1);
    } else {
      // Honest DSO High-Density Carrier Envelope (NEVER fake subsampled kHz pulses!)
      sp1.drawCarrierEnvelope(0, xMaxMs, 0, VDD, pal.c1);
      sp1.registerTrace("DSO Carrier Avg", [0, xMaxMs], [m.vAvg, m.vAvg], pal.c1);
      sp1.drawBadge(
        `DSO Carrier Envelope (${fmtEng(m.fActual)}Hz -> see 2T Zoom)`,
        pal.badgeBg,
        pal.c1,
        "pwm_dso_badge"
      );
    }

    if (p.loadMode === "rc") {
      const xsRc = [];
      const ysRc = [];
      if (pxPerPeriod >= 2.0) {
        const nPts = Math.min(900, Math.max(300, Math.ceil(numPeriods * 18)));
        for (let i = 0; i <= nPts; i++) {
          const frac = i / nPts;
          const ph = (frac * numPeriods) % 1;
          xsRc.push(frac * xMaxMs);
          ysRc.push(evalRcWaveformPoint(ph, VDD, m.dutyFrac, m.periodSec, m.tauRc, m.rcMin, m.rcMax));
        }
      } else {
        for (let i = 0; i <= 200; i++) {
          const frac = i / 200;
          xsRc.push(frac * xMaxMs);
          ysRc.push(i % 2 === 0 ? m.rcMax : m.rcMin);
        }
      }
      sp1.drawLine(xsRc, ysRc, pal.c2, 2.3);
      sp1.registerTrace("RC V_out(t)", xsRc, ysRc, pal.c2);
    } else if (p.loadMode === "servo" && p.servoBrownout && m.dutyFrac > 0) {
      const xsSag = [];
      const ysSag = [];
      const nPts = 260;
      for (let i = 0; i <= nPts; i++) {
        const frac = i / nPts;
        const ph = (frac * numPeriods) % 1;
        const dip = ph < Math.max(0.18, m.dutyFrac) ? 1.25 * Math.exp(-ph * 9) : 0;
        xsSag.push(frac * xMaxMs);
        ysSag.push(VDD - dip);
      }
      sp1.drawLine(xsSag, ysSag, pal.alias, 2.0);
      sp1.drawHLine(2.43, pal.alias, [4, 3], "Brownout 2.43V", "pwm_bo_line");
      sp1.registerTrace("3.3V VDD Rail", xsSag, ysSag, pal.alias);
    }

    sp1.drawHLine(m.vAvg, pal.c4, [6, 3], `V_avg ${m.vAvg.toFixed(2)}V`, "pwm_vavg_sp1");
    sp1.finalize();

    // --- SUBPLOT 2: 2-Period Hardware Zoom [0 .. 2T] (ms / us / ns auto-scaled) ---
    const twoTSec = 2.0 * m.periodSec;
    let tScale = 1e3;
    let tUnit = "ms";
    if (twoTSec < 1e-6) { tScale = 1e9; tUnit = "ns"; }
    else if (twoTSec < 1e-3) { tScale = 1e6; tUnit = "µs"; }

    const xMaxZoom = twoTSec * tScale;
    const periodZoom = m.periodSec * tScale;
    const tOnZoom = m.tOnSec * tScale;

    const leg2 = [{ label: `Pin Pulse (t_ON = ${fmtTick(tOnZoom, xMaxZoom)} ${tUnit})`, color: pal.c1 }];
    if (p.loadMode === "rc") leg2.push({ label: "Capacitor V_out(t)", color: pal.c2 });
    else if (p.loadMode === "servo") leg2.push({ label: "1.0–2.0 ms Servo Window", color: pal.c3, dash: [4, 3] });
    else leg2.push({ label: `V_avg = ${m.vAvg.toFixed(2)}V`, color: pal.c4, dash: [6, 3] });

    const sp2 = createSubplot(ctx, box2, {
      idPrefix: "pwm_sp2_zoom",
      xmin: 0, xmax: xMaxZoom, ymin: -0.25, ymax: 3.65,
      title: `2-Period Zoom [0..2T] (T = ${fmtTick(periodZoom, xMaxZoom)} ${tUnit})`,
      xlabel: `Time (${tUnit})`, ylabel: "Voltage (V)", xUnit: tUnit, yUnit: "V",
      legend: leg2
    });

    const sqZoom = buildExactPwmPulses(xMaxZoom, periodZoom, m.dutyFrac, VDD);
    sp2.drawLine(sqZoom.xs, sqZoom.ys, pal.c1, 2.2);
    sp2.registerTrace("GPIO Zoom", sqZoom.xs, sqZoom.ys, pal.c1);

    if (p.loadMode === "rc") {
      const xsRz = [];
      const ysRz = [];
      for (let i = 0; i <= 160; i++) {
        const frac = i / 160;
        const ph = (frac * 2) % 1;
        xsRz.push(frac * xMaxZoom);
        ysRz.push(evalRcWaveformPoint(ph, VDD, m.dutyFrac, m.periodSec, m.tauRc, m.rcMin, m.rcMax));
      }
      sp2.drawLine(xsRz, ysRz, pal.c2, 2.2);
      sp2.registerTrace("RC V_out(t)", xsRz, ysRz, pal.c2);
    } else if (p.loadMode === "servo" && tUnit === "ms") {
      // Highlight 1.0..2.0 ms servo control pulse zone in first period
      sp2.beginClip();
      const x1 = sp2.mapX(1.0);
      const x2 = sp2.mapX(2.0);
      ctx.fillStyle = state.scopeDark ? "rgba(74,222,128,0.16)" : "rgba(16,124,16,0.14)";
      ctx.fillRect(x1, sp2.ax.y, x2 - x1, sp2.ax.h);
      ctx.strokeStyle = pal.c3;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, sp2.ax.y); ctx.lineTo(x1, sp2.ax.y + sp2.ax.h);
      ctx.moveTo(x2, sp2.ax.y); ctx.lineTo(x2, sp2.ax.y + sp2.ax.h);
      ctx.stroke();
      ctx.setLineDash([]);
      sp2.endClip();
    }

    sp2.drawHLine(m.vAvg, pal.c4, [6, 3], "", "pwm_vavg_sp2");
    sp2.finalize();

    // --- SUBPLOT 3: 2^N Discrete Duty / Brightness Staircase ---
    const leg3 = [
      { label: `${p.resolution}-bit V_avg (${m.maxTicks} ticks)`, color: pal.c1 }
    ];
    if (p.loadMode === "led") {
      leg3.push({ label: "Eye Gamma D^(1/2.2)", color: pal.c2, dash: [5, 3] });
    } else {
      leg3.push({ label: "Ideal Linear", color: pal.muted, dash: [4, 3] });
    }

    const sp3 = createSubplot(ctx, box3, {
      idPrefix: "pwm_sp3_stairs",
      xmin: 0, xmax: 100, ymin: 0, ymax: 3.55,
      title: `${p.resolution}-Bit Quantization (${m.dutyTicks}/${m.maxTicks} = ${(m.dutyFrac * 100).toFixed(2)}%)`,
      xlabel: "Duty Cycle (%)", ylabel: "V_avg / Brightness", xUnit: "%", yUnit: "V",
      legend: leg3
    });

    const dGrid = [];
    const vQuant = [];
    const vRef = [];
    for (let i = 0; i <= 200; i++) {
      const d = i * 0.5;
      dGrid.push(d);
      const tick = clamp(Math.round((d / 100) * m.maxTicks), 0, m.maxTicks);
      vQuant.push(VDD * (tick / m.maxTicks));
      vRef.push(p.loadMode === "led" ? VDD * Math.pow(d / 100, 1 / 2.2) : VDD * (d / 100));
    }

    sp3.drawLine(dGrid, vRef, p.loadMode === "led" ? pal.c2 : pal.muted, 1.5, [4, 3]);
    sp3.drawStairs(dGrid, vQuant, pal.c1, 2.0);
    sp3.registerTrace(`${p.resolution}-bit V_avg`, dGrid, vQuant, pal.c1);
    sp3.drawMarkers([m.dutyFrac * 100], [m.vAvg], pal.c2, pal.c2, 4.8);
    sp3.drawBadge(
      `f_max = ${fmtEng(m.fMax)}Hz`,
      m.overLimit ? (state.scopeDark ? "#3f181c" : "#fde7e9") : pal.badgeBg,
      m.overLimit ? pal.alias : pal.c1,
      "pwm_fmax_badge"
    );
    sp3.finalize();
  }

  // =========================================================================
  // 6. FIGURE 3: ESP32 SAR ADC (ATTENUATIONS, ±4 LSB MAGNIFIER, PHANTOM ALIAS)
  // =========================================================================
  let lastAdcStats = {
    vNow: 1.65,
    vFs: 3.30,
    code: 2048,
    idealCode: 2048,
    levels: 4096,
    maxCode: 4095,
    lsbV: 0.00080566,
    stepMv: 0.806,
    vQuant: 1.65,
    calMv: 1650,
    aliased: false,
    fAliasAbs: 0
  };

  function renderAdcFigure(ctx, W, H) {
    const pal = getPal();
    const A = state.adc;
    const att = ATTEN_TABLE[A.atten] || ATTEN_TABLE["11db"];
    const cur = evalEsp32Adc(A.vinDc, A.resolution, A.atten, A.realSilicon);

    const fSig = 20; // 20 Hz test sine
    const aliased = A.waveform === "sine" && A.sampleRate <= 40;
    const kFold = Math.round(fSig / A.sampleRate);
    const fSigned = fSig - kFold * A.sampleRate;
    const fAliasAbs = Math.abs(fSigned);

    lastAdcStats = {
      vNow: A.vinDc,
      vFs: cur.vFs,
      code: cur.code,
      idealCode: cur.idealCode,
      levels: cur.levels,
      maxCode: cur.maxCode,
      lsbV: cur.lsbV,
      stepMv: cur.stepMv,
      vQuant: cur.vQuant,
      calMv: cur.calMv,
      aliased,
      fAliasAbs
    };

    // Hardware Alert Bar priority
    if (A.adc2WifiFault) {
      setAlertBar(
        "error",
        "ADC2 + WI-FI HARDWARE CONFLICT (GPIO 4): Classic ESP32 Wi-Fi radio locks the shared ADC2 peripheral! analogRead(4) fails with ESP_ERR_TIMEOUT while Wi-Fi is active. Move sensor to ADC1 (GPIO 32–39)!"
      );
    } else if (A.vinDc > cur.vFs + 1e-6) {
      setAlertBar(
        "error",
        `ADC ATTENUATION SATURATION: Input ${A.vinDc.toFixed(3)} V exceeds ${att.label} full-scale (${cur.vFs.toFixed(2)} V) -> clipped at max code ${cur.maxCode}! Select ADC_11db or attenuate input.`
      );
    } else if (A.realSilicon && A.vinDc <= att.deadV) {
      setAlertBar(
        "",
        `REAL ESP32 SILICON DEAD-ZONE: Inputs <= ${att.deadV.toFixed(2)} V output raw code 0! Even analogReadMilliVolts() cannot recover signals buried in the bottom dead-zone.`
      );
    } else if (A.realSilicon && A.vinDc >= att.satV) {
      setAlertBar(
        "",
        `REAL ESP32 EARLY SATURATION: Classic ESP32 silicon compresses & saturates at code ${cur.maxCode} above ~${att.satV.toFixed(2)} V!`
      );
    } else if (aliased) {
      setAlertBar(
        "error",
        `NYQUIST ALIASING (f_s = ${A.sampleRate} Hz <= 40 Hz): Sampling a 20 Hz sine at ${A.sampleRate} Hz folds into a ${fAliasAbs.toFixed(1)} Hz Phantom Alias wave! Sample strictly > 40 Hz.`
      );
    } else {
      setAlertBar("", "");
    }

    // 3-Subplot Layout: stacks 3x1 when W < 560, otherwise 2 top + 1 bottom
    const stacked = W < 560;
    let box1, box2, box3;
    if (stacked) {
      const hSub = Math.floor(H / 3);
      box1 = { x: 0, y: 0, w: W, h: hSub };
      box2 = { x: 0, y: hSub, w: W, h: hSub };
      box3 = { x: 0, y: hSub * 2, w: W, h: H - hSub * 2 };
    } else {
      const hTop = Math.floor(H * 0.50);
      const wHalf = Math.floor(W * 0.50);
      box1 = { x: 0, y: 0, w: wHalf, h: hTop };
      box2 = { x: wHalf, y: 0, w: W - wHalf, h: hTop };
      box3 = { x: 0, y: hTop, w: W, h: H - hTop };
    }

    // --- SUBPLOT 1: Full-Range Transfer (0 .. 3.3V -> 0 .. 2^N - 1) ---
    const leg1 = [];
    if (A.realSilicon) leg1.push({ label: "Ideal Floor", color: pal.muted, dash: [4, 3] });
    leg1.push({ label: A.realSilicon ? "ESP32 Raw SAR" : `${A.resolution}-bit (${att.codeConst})`, color: pal.c1 });
    if (A.calOverlay) leg1.push({ label: "eFuse Calibrated mV", color: pal.c3, dash: [5, 2] });

    const sp1 = createSubplot(ctx, box1, {
      idPrefix: "adc_sp1",
      xmin: 0, xmax: VDD, ymin: 0, ymax: Math.max(1, cur.maxCode * 1.07),
      title: `Full-Range Transfer (0–3.3V, FS=${cur.vFs.toFixed(2)}V)`,
      xlabel: "Input V_in (V)", ylabel: `Code (0..${cur.maxCode})`, xUnit: "V", yUnit: "",
      legend: leg1
    });

    const vSweep = [];
    const cIdeal = [];
    const cActive = [];
    const cCalEquiv = [];
    const M = 220;
    for (let i = 0; i <= M; i++) {
      const v = (i / M) * VDD;
      vSweep.push(v);
      const rIdeal = evalEsp32Adc(v, A.resolution, A.atten, false);
      const rAct = evalEsp32Adc(v, A.resolution, A.atten, A.realSilicon);
      cIdeal.push(rIdeal.code);
      cActive.push(rAct.code);
      cCalEquiv.push(clamp(((rAct.calMv / 1000) / cur.vFs) * cur.levels, 0, cur.maxCode));
    }

    if (A.realSilicon) {
      sp1.drawLine(vSweep, cIdeal, pal.muted, 1.3, [4, 3]);
    }
    sp1.drawStairs(vSweep, cActive, pal.c1, 2.0);
    if (A.calOverlay) {
      sp1.drawLine(vSweep, cCalEquiv, pal.c3, 2.0, [5, 2]);
      sp1.registerTrace("Calibrated Equiv", vSweep, cCalEquiv, pal.c3);
    }
    sp1.registerTrace("ADC Raw Code", vSweep, cActive, pal.c1);
    sp1.drawMarkers([A.vinDc], [cur.code], pal.c2, pal.c2, 4.8);
    sp1.finalize();

    // --- SUBPLOT 2: Analytical ±4 LSB Staircase Magnifier ---
    const halfSteps = 4.2;
    const spanV = halfSteps * 2 * cur.lsbV;
    let zVmin = clamp(A.vinDc - halfSteps * cur.lsbV, 0, Math.max(0.001, VDD - spanV));
    let zVmax = zVmin + spanV;
    if (zVmax > VDD) { zVmax = VDD; zVmin = Math.max(0, VDD - spanV); }

    const cMinEst = evalEsp32Adc(zVmin, A.resolution, A.atten, A.realSilicon).code;
    const cMaxEst = evalEsp32Adc(zVmax, A.resolution, A.atten, A.realSilicon).code;
    const zCmin = Math.max(-0.5, Math.min(cur.code - 4.5, cMinEst - 0.8));
    const zCmax = Math.min(cur.maxCode + 0.8, Math.max(cur.code + 4.5, cMaxEst + 0.8, zCmin + 3));

    const sp2 = createSubplot(ctx, box2, {
      idPrefix: "adc_sp2_mag",
      xmin: zVmin, xmax: zVmax, ymin: zCmin, ymax: zCmax,
      title: `Zoomed ±4 LSB Magnifier (1 LSB = ${cur.stepMv.toFixed(2)} mV)`,
      xlabel: "Zoomed V_in (V)", ylabel: "ADC Code", xUnit: "V", yUnit: "",
      legend: [
        { label: "Exact LSB Steps", color: pal.c1 },
        { label: `V_in -> Code ${cur.code}`, color: pal.c2, marker: true }
      ]
    });

    // Analytical high-precision staircase across zoomed ±4 LSB window
    const zXs = [];
    const zYs = [];
    const zPts = 240;
    for (let i = 0; i <= zPts; i++) {
      const zv = zVmin + (i / zPts) * (zVmax - zVmin);
      zXs.push(zv);
      zYs.push(evalEsp32Adc(zv, A.resolution, A.atten, A.realSilicon).code);
    }
    sp2.drawStairs(zXs, zYs, pal.c1, 2.2);
    sp2.registerTrace("Zoomed Staircase", zXs, zYs, pal.c1);
    // Highlight quantization error segment from V_quant to V_in at current code
    if (A.vinDc <= cur.vFs) {
      sp2.drawLine([cur.vQuant, A.vinDc], [cur.code, cur.code], pal.c2, 2.6, [3, 2]);
    }
    sp2.drawMarkers([A.vinDc], [cur.code], pal.c2, pal.c2, 5.0);
    sp2.finalize();

    // --- SUBPLOT 3: Time-Domain Sampling & Phase-Accurate Phantom Alias ---
    const tWinSec = A.waveform === "sine" ? 0.15 : 0.10;
    const tWinMs = tWinSec * 1000;
    const shift = state.running && A.waveform === "sine" ? state.simTime * 0.18 : 0;

    // 20 Hz sine spans [0.30V .. 3.00V] so at 11dB it stays strictly inside linear range
    const evalWave = (tSec) =>
      A.waveform === "dc"
        ? A.vinDc
        : 1.65 + 1.35 * Math.sin(2 * Math.PI * fSig * (tSec + shift));

    const ts = [];
    const vsCont = [];
    const vsAlias = [];
    for (let i = 0; i <= 320; i++) {
      const tSec = (i / 320) * tWinSec;
      ts.push(tSec * 1000);
      vsCont.push(evalWave(tSec));
      if (aliased) {
        // Exact phase-locked folded alias passing directly through every sample dot at t_n = n / f_s
        const vAl = 1.65 + 1.35 * Math.sin(2 * Math.PI * fSigned * tSec + 2 * Math.PI * fSig * shift);
        vsAlias.push(clamp(vAl, 0, cur.vFs));
      }
    }

    const dt = 1.0 / Math.max(10, A.sampleRate);
    const sTs = [];
    const sVs = [];
    for (let n = 0; ; n++) {
      const tSec = n * dt;
      if (tSec > tWinSec + 1e-9) break;
      sTs.push(tSec * 1000);
      const rawSample = evalEsp32Adc(evalWave(tSec), A.resolution, A.atten, A.realSilicon);
      sVs.push(A.adc2WifiFault ? 0 : rawSample.vQuant);
    }
    const dotCount = sTs.length;
    const stairTs = sTs.slice();
    const stairVs = sVs.slice();
    if (stairTs.length && stairTs[stairTs.length - 1] < tWinMs) {
      stairTs.push(tWinMs);
      stairVs.push(stairVs[stairVs.length - 1]);
    }

    const qErrMv = (A.vinDc - cur.vQuant) * 1000;
    const leg3 = [
      { label: A.waveform === "sine" ? "True 20 Hz Sine" : "Analog Input V_in", color: pal.c1 },
      { label: A.adc2WifiFault ? "ADC2 Timeout (Failed!)" : `Samples (f_s=${A.sampleRate} Hz)`, color: pal.c2, marker: true }
    ];
    if (aliased) {
      leg3.push({ label: `Phantom Alias (${fAliasAbs.toFixed(1)} Hz!)`, color: pal.alias, dash: [6, 4] });
    }

    const sp3 = createSubplot(ctx, box3, {
      idPrefix: "adc_sp3_time",
      xmin: 0, xmax: tWinMs, ymin: -0.15, ymax: 3.55,
      title: A.waveform === "sine"
        ? `Time-Domain Sampling (20 Hz Signal @ f_s = ${A.sampleRate} Hz${aliased ? ` -> ALIASED AS ${fAliasAbs.toFixed(1)} Hz!` : " -> Nyquist OK"})`
        : `Continuous Input vs. Quantized Output (Floor Error e_q = +${Math.max(0, qErrMv).toFixed(2)} mV)`,
      xlabel: "Time (ms)", ylabel: "Voltage (V)", xUnit: "ms", yUnit: "V",
      legend: leg3
    });

    sp3.drawLine(ts, vsCont, pal.c1, 1.7);
    sp3.registerTrace("True Analog", ts, vsCont, pal.c1);
    if (!aliased) {
      sp3.drawStairs(stairTs, stairVs, pal.c2, 1.8);
    } else {
      sp3.drawLine(ts, vsAlias, pal.alias, 2.3, [6, 4]);
      sp3.registerTrace("Phantom Alias", ts, vsAlias, pal.alias);
    }
    sp3.drawMarkers(sTs.slice(0, dotCount), sVs.slice(0, dotCount), pal.c2, pal.axesBg, 3.6);
    sp3.registerTrace("Sampled Dots", sTs.slice(0, dotCount), sVs.slice(0, dotCount), pal.c2);
    if (cur.vFs < VDD) {
      sp3.drawHLine(cur.vFs, pal.alias, [4, 3], `FS ${cur.vFs.toFixed(2)}V`, "adc_vfs_line");
    }
    sp3.finalize();
  }

  // =========================================================================
  // 7. MAIN FIGURE DISPATCH & LIVE HARDWARE SCHEMATIC CANVAS
  // =========================================================================
  function renderMainFigure() {
    const canvas = document.getElementById("mainFigureCanvas");
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const tw = Math.round(rect.width * dpr);
    const th = Math.round(rect.height * dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width;
    const H = rect.height;
    figureBounds = { w: W, h: H };
    ctx.fillStyle = getPal().surround;
    ctx.fillRect(0, 0, W, H);
    activeSubplots = [];
    activeDraggableLabels = [];

    if (state.activeTab === "logic") renderLogicFigure(ctx, W, H);
    else if (state.activeTab === "pwm") renderPwmFigure(ctx, W, H);
    else renderAdcFigure(ctx, W, H);

    renderDataCursor(ctx);
  }

  function setupMiniCanvas() {
    const c = document.getElementById("hardwareCanvas");
    if (!c) return null;
    const dpr = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    const w = Math.max(220, Math.round(rect.width || 320));
    const h = Math.max(150, Math.round(rect.height || 176));
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pal = getPal();
    ctx.fillStyle = pal.axesBg;
    ctx.fillRect(0, 0, w, h);
    return { ctx, w, h, pal };
  }

  function drawHardwareCanvasOnly() {
    const g = setupMiniCanvas();
    if (!g) return;
    const { ctx, w, h, pal } = g;

    if (state.activeTab === "logic") {
      const L = state.logic;
      if (L.fault === "floating") {
        // Side-by-side GPIO 4 vs GPIO 34 pull-up silicon schematic
        const midX = Math.floor(w / 2);
        ctx.strokeStyle = pal.grid;
        ctx.beginPath(); ctx.moveTo(midX, 8); ctx.lineTo(midX, h - 8); ctx.stroke();

        ctx.font = "bold 11.5px 'Segoe UI', sans-serif";
        ctx.fillStyle = pal.c1;
        ctx.textAlign = "center";
        ctx.fillText("GPIO 4 (Standard I/O)", midX / 2, 18);
        ctx.fillStyle = L.extPullup10k ? pal.c3 : pal.alias;
        ctx.fillText("GPIO 34 (Input-Only)", midX + midX / 2, 18);

        ctx.font = "11px Consolas, monospace";
        ctx.fillStyle = pal.text;
        // Left: GPIO 4
        ctx.fillText("3.3V VDD", midX / 2, 38);
        ctx.strokeStyle = L.internalPullup ? pal.c1 : pal.muted;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(midX / 2 - 28, 45, 56, 22);
        ctx.fillText(L.internalPullup ? "45kΩ ON" : "Pull OFF", midX / 2, 60);
        ctx.fillStyle = L.internalPullup ? pal.c3 : pal.alias;
        ctx.fillText(L.internalPullup ? "OPEN = 3.30V" : "OPEN = Hi-Z!", midX / 2, 92);
        ctx.fillStyle = pal.muted;
        ctx.fillText("BTN -> GND", midX / 2, 114);
        ctx.fillStyle = pal.text;
        ctx.fillText(`Edges: ${lastLogicStats.gpio4Edges}`, midX / 2, 142);

        // Right: GPIO 34
        const rx = midX + midX / 2;
        ctx.fillText("3.3V VDD", rx, 38);
        ctx.strokeStyle = L.extPullup10k ? pal.c3 : pal.alias;
        ctx.setLineDash(L.extPullup10k ? [] : [3, 3]);
        ctx.strokeRect(rx - 38, 45, 76, 22);
        ctx.setLineDash([]);
        ctx.fillStyle = L.extPullup10k ? pal.c3 : pal.alias;
        ctx.fillText(L.extPullup10k ? "Ext 10kΩ" : "NO SILICON!", rx, 60);
        ctx.fillText(L.extPullup10k ? "OPEN = 3.30V" : "50Hz HUM!", rx, 92);
        ctx.fillStyle = pal.muted;
        ctx.fillText("BTN -> GND", rx, 114);
        ctx.fillStyle = L.extPullup10k ? pal.c3 : pal.alias;
        ctx.fillText(`Edges: ${lastLogicStats.transitions}`, rx, 142);
        return;
      }

      // Voltage bar on left + Complementary PMOS/NMOS Inverter in center + Output LED on right
      const maxScaleV = L.fault === "overvoltage" ? 5.2 : VDD;
      const bx = 14, by = 16, bw = 28, bh = h - 32;
      const vY = (v) => by + bh - (clamp(v, 0, maxScaleV) / maxScaleV) * bh;

      ctx.fillStyle = state.scopeDark ? "rgba(74,222,128,0.22)" : "#dff6dd";
      ctx.fillRect(bx, vY(0.825), bw, vY(0) - vY(0.825));
      ctx.fillStyle = state.scopeDark ? "rgba(255,209,102,0.20)" : "#fff4ce";
      ctx.fillRect(bx, vY(2.475), bw, vY(0.825) - vY(2.475));
      ctx.fillStyle = state.scopeDark ? "rgba(76,194,255,0.22)" : "#d9ecfa";
      ctx.fillRect(bx, vY(Math.min(3.6, maxScaleV)), bw, vY(2.475) - vY(Math.min(3.6, maxScaleV)));
      if (L.fault === "overvoltage") {
        ctx.fillStyle = state.scopeDark ? "rgba(255,92,119,0.32)" : "#fde7e9";
        ctx.fillRect(bx, vY(maxScaleV), bw, vY(3.6) - vY(maxScaleV));
      }
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, bw, bh);

      const curY = vY(lastLogicStats.vNow);
      ctx.strokeStyle = pal.c2;
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(bx - 4, curY); ctx.lineTo(bx + bw + 4, curY); ctx.stroke();

      ctx.fillStyle = pal.text;
      ctx.font = "11px Consolas, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${lastLogicStats.vNow.toFixed(2)}V`, bx + bw + 6, clamp(curY + 4, 18, h - 10));

      // Center: Complementary PMOS + NMOS stage
      const cx = Math.floor(w * 0.52);
      const vIn = lastLogicStats.vNow;
      const pmosOn = vIn < 2.475;
      const nmosOn = vIn > 0.825;
      const shoot = pmosOn && nmosOn && L.fault === "normal";

      ctx.textAlign = "center";
      ctx.fillStyle = pal.text;
      ctx.font = "bold 11px Consolas, monospace";
      ctx.fillText("VDD 3.3V", cx, 16);

      // PMOS box
      ctx.strokeStyle = pmosOn ? pal.c1 : pal.muted;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - 38, 24, 76, 34);
      ctx.fillStyle = pmosOn ? pal.c1 : pal.muted;
      ctx.font = "11px Consolas, monospace";
      ctx.fillText(`PMOS: ${vIn <= 0.825 ? "ON" : vIn < 2.475 ? "PARTIAL" : "OFF"}`, cx, 45);

      // NMOS box
      ctx.strokeStyle = nmosOn ? pal.c2 : pal.muted;
      ctx.strokeRect(cx - 38, 86, 76, 34);
      ctx.fillStyle = nmosOn ? pal.c2 : pal.muted;
      ctx.fillText(`NMOS: ${vIn >= 2.475 ? "ON" : vIn > 0.825 ? "PARTIAL" : "OFF"}`, cx, 107);

      ctx.fillStyle = pal.text;
      ctx.fillText("GND 0.0V", cx, 136);

      if (shoot) {
        ctx.fillStyle = pal.alias;
        ctx.font = "bold 11px Consolas, monospace";
        ctx.fillText(`Crowbar ${lastLogicStats.crowbarMa.toFixed(2)}mA`, cx, 74);
      } else if (L.fault === "overvoltage" && !L.dividerFix) {
        ctx.fillStyle = pal.alias;
        ctx.font = "bold 11px Consolas, monospace";
        ctx.fillText(`ESD Diode ${lastLogicStats.esdClampMa.toFixed(1)}mA!`, cx, 74);
      } else {
        ctx.fillStyle = pal.c3;
        ctx.font = "11px Consolas, monospace";
        ctx.fillText("I_static ≈ 0 mA", cx, 74);
      }

      // Right: Digital Read indicator
      const rx = w - 38;
      const ry = Math.floor(h / 2) - 8;
      ctx.beginPath();
      ctx.arc(rx, ry, 16, 0, Math.PI * 2);
      ctx.fillStyle = lastLogicStats.gpioState ? pal.c1 : (state.scopeDark ? "#2d323b" : "#dcdcdc");
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = pal.text;
      ctx.font = "bold 11px Consolas, monospace";
      ctx.fillText(`OUT=${lastLogicStats.gpioState}`, rx, ry + 30);
      return;
    }

    if (state.activeTab === "pwm") {
      const p = state.pwm;
      const m = computeLedcMetrics();

      if (p.loadMode === "led") {
        let blinkOn = m.dutyFrac > 0;
        let dispFactor = m.ciePerceived;
        if (m.fActual < 65 && m.dutyFrac > 0 && m.dutyFrac < 1 && !prefersReducedMotion()) {
          const ph = (state.ledSimTime * Math.min(m.fActual, 16)) % 1;
          blinkOn = ph < m.dutyFrac;
          dispFactor = blinkOn ? 1.0 : 0.08;
        } else if (m.dutyFrac <= 0) {
          dispFactor = 0;
        }

        const ledRgb = p.ledColor === "blue" ? "59, 130, 246" : "235, 64, 32";
        const cx = 50, cy = 58;
        ctx.beginPath(); ctx.arc(cx, cy, 28, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${ledRgb}, ${0.26 * dispFactor})`; ctx.fill();
        ctx.beginPath(); ctx.arc(cx, cy, 18, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${ledRgb}, ${0.10 + 0.90 * dispFactor})`; ctx.fill();
        ctx.strokeStyle = pal.border; ctx.lineWidth = 1.5; ctx.stroke();

        ctx.fillStyle = pal.text;
        ctx.font = "11px Consolas, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`${p.ledColor === "blue" ? "Blue" : "Red"} Vf=${m.vf.toFixed(1)}V`, cx, 98);
        ctx.fillText(`I_pk=${m.iPeakMa.toFixed(1)}mA`, cx, 114);
        ctx.fillText(`I_avg=${m.iAvgMa.toFixed(2)}mA`, cx, 130);
        ctx.fillStyle = m.fActual < 65 && m.dutyFrac > 0 && m.dutyFrac < 1 ? pal.alias : pal.c3;
        ctx.fillText(m.fActual < 65 && m.dutyFrac > 0 && m.dutyFrac < 1 ? "VISIBLE BLINK" : "POV FUSED", cx, 152);

        // Dual comparison bars: Linear Duty D vs CIE Perceived Brightness D^(1/2.2)
        const bx = 106, bw = Math.max(90, w - 120), bh = 18;
        ctx.textAlign = "left";
        ctx.fillStyle = pal.text;
        ctx.font = "11px 'Segoe UI', sans-serif";
        ctx.fillText(`Linear Duty D: ${(m.dutyFrac * 100).toFixed(1)}%`, bx, 28);
        ctx.fillStyle = state.scopeDark ? "#2a2f38" : "#e6e6e6";
        ctx.fillRect(bx, 34, bw, bh);
        ctx.fillStyle = pal.c1;
        ctx.fillRect(bx, 34, bw * m.dutyFrac, bh);
        ctx.strokeStyle = pal.border;
        ctx.strokeRect(bx, 34, bw, bh);

        ctx.fillStyle = pal.text;
        ctx.fillText(`CIE Eye Perceived D^(1/2.2): ${(m.ciePerceived * 100).toFixed(1)}%`, bx, 76);
        ctx.fillStyle = state.scopeDark ? "#2a2f38" : "#e6e6e6";
        ctx.fillRect(bx, 82, bw, bh);
        ctx.fillStyle = pal.c2;
        ctx.fillRect(bx, 82, bw * m.ciePerceived, bh);
        ctx.strokeStyle = pal.border;
        ctx.strokeRect(bx, 82, bw, bh);

        ctx.font = "11px Consolas, monospace";
        ctx.fillStyle = pal.muted;
        ctx.fillText("220Ω resistor sets I_pk; PWM changes ON-time!", bx, 124);
        ctx.fillText(`Ticks: ${m.dutyTicks}/${m.maxTicks} (${m.vStepMv.toFixed(2)} mV/step)`, bx, 142);
        return;
      }

      if (p.loadMode === "rc") {
        // RC Low-Pass Filter DAC schematic
        ctx.strokeStyle = pal.text;
        ctx.lineWidth = 1.6;
        ctx.font = "11px Consolas, monospace";
        ctx.fillStyle = pal.text;
        ctx.textAlign = "left";
        ctx.fillText("GPIO", 12, 46);
        ctx.beginPath(); ctx.moveTo(46, 42); ctx.lineTo(74, 42); ctx.stroke();
        ctx.strokeStyle = pal.c1;
        ctx.strokeRect(74, 31, 58, 22);
        ctx.textAlign = "center";
        ctx.fillText(`${p.rcR_kOhm}kΩ`, 103, 46);
        ctx.strokeStyle = pal.text;
        ctx.beginPath(); ctx.moveTo(132, 42); ctx.lineTo(205, 42); ctx.stroke();
        // Capacitor to GND
        ctx.beginPath();
        ctx.moveTo(168, 42); ctx.lineTo(168, 76);
        ctx.moveTo(154, 76); ctx.lineTo(182, 76);
        ctx.moveTo(154, 84); ctx.lineTo(182, 84);
        ctx.moveTo(168, 84); ctx.lineTo(168, 110);
        ctx.moveTo(156, 110); ctx.lineTo(180, 110);
        ctx.stroke();
        ctx.textAlign = "left";
        ctx.fillText(`${p.rcC_uF}µF`, 186, 84);
        ctx.fillStyle = pal.c2;
        ctx.font = "bold 11.5px Consolas, monospace";
        ctx.fillText(`V_out = ${m.vAvg.toFixed(2)}V`, 210, 46);

        ctx.fillStyle = pal.text;
        ctx.font = "11px Consolas, monospace";
        ctx.fillText(`Cutoff f_c = 1/(2πRC) = ${m.fcHz.toFixed(2)} Hz | τ = ${(m.tauRc * 1000).toFixed(2)} ms`, 14, 136);
        ctx.fillStyle = m.rcRippleVpp > 0.25 ? pal.alias : pal.c3;
        ctx.fillText(`Ripple ΔV_pp = ${(m.rcRippleVpp * 1000).toFixed(1)} mV (${m.rcRippleVpp > 0.25 ? "Raise f_PWM >> f_c!" : "Smooth DAC output"})`, 14, 156);
        return;
      }

      // Hobby Servo Horn Gauge + Power Rail Check
      const cx = 78, cy = 98, r = 52;
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI, 0, false);
      ctx.stroke();

      const rad = Math.PI - (m.servoAngleDeg / 180) * Math.PI;
      const hx = cx + Math.cos(rad) * (r - 6);
      const hy = cy - Math.sin(rad) * (r - 6);
      ctx.strokeStyle = p.servoBrownout ? pal.alias : pal.c2;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fillStyle = pal.text; ctx.fill();

      ctx.font = "11px Consolas, monospace";
      ctx.fillStyle = pal.muted;
      ctx.textAlign = "center";
      ctx.fillText("0°", cx - r + 6, cy + 16);
      ctx.fillText("90°", cx, cy - r - 8);
      ctx.fillText("180°", cx + r - 6, cy + 16);

      ctx.textAlign = "left";
      ctx.fillStyle = pal.text;
      ctx.font = "bold 11.5px Consolas, monospace";
      ctx.fillText(`Angle: ${m.servoAngleDeg.toFixed(0)}°`, 150, 40);
      ctx.font = "11px Consolas, monospace";
      ctx.fillText(`t_ON : ${m.tOnMs.toFixed(2)} ms`, 150, 62);
      ctx.fillText(`Freq : ${m.fActual.toFixed(1)} Hz`, 150, 82);
      ctx.fillStyle = p.servoBrownout ? pal.alias : pal.c3;
      ctx.fillText(p.servoBrownout ? "3.3V BROWNOUT!" : "Ext 5V + Shared GND", 150, 108);
      ctx.fillText(p.servoBrownout ? "ESP32 Rebooting!" : "Power Rail OK", 150, 126);
      return;
    }

    // Tab 3: Interactive 12-Bit SAR Binary-Search DAC + Comparator
    const A = state.adc;
    const att = ATTEN_TABLE[A.atten] || ATTEN_TABLE["11db"];
    const sar = runSarBinarySearch(A.vinDc, A.resolution, att.vFs, clamp(A.sarStep, 1, A.resolution));
    const lastTrial = sar.history[sar.history.length - 1];

    if (A.adc2WifiFault) {
      ctx.fillStyle = state.scopeDark ? "rgba(63,24,28,0.92)" : "#fde7e9";
      ctx.fillRect(6, 6, w - 12, h - 12);
      ctx.strokeStyle = pal.alias;
      ctx.lineWidth = 2;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = pal.alias;
      ctx.textAlign = "center";
      ctx.font = "bold 12px Consolas, monospace";
      ctx.fillText("WIFI RADIO LOCKED ADC2 CONTROLLER!", w / 2, 42);
      ctx.font = "11.5px 'Segoe UI', sans-serif";
      ctx.fillStyle = pal.text;
      ctx.fillText("GPIO 4 is wired to ADC2.", w / 2, 72);
      ctx.fillText("While Wi-Fi is active, SAR mux is unavailable:", w / 2, 92);
      ctx.font = "bold 11.5px Consolas, monospace";
      ctx.fillStyle = pal.alias;
      ctx.fillText("analogRead(4) -> ESP_ERR_TIMEOUT", w / 2, 118);
      ctx.fillStyle = pal.c3;
      ctx.fillText("Fix: Use ADC1 Pins (GPIO 32–39)!", w / 2, 146);
      return;
    }

    // Left: Comparator + Capacitive DAC Block
    const splitX = Math.floor(w * 0.48);
    ctx.font = "bold 11px Consolas, monospace";
    ctx.fillStyle = pal.text;
    ctx.textAlign = "left";
    ctx.fillText(`V_in=${A.vinDc.toFixed(3)}V`, 8, 30);
    ctx.fillStyle = pal.c2;
    ctx.fillText(`V_DAC=${lastTrial.vDac.toFixed(3)}V`, 8, 68);

    // Comparator triangle
    const tx = 102, ty = 46;
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tx, ty - 22);
    ctx.lineTo(tx + 34, ty);
    ctx.lineTo(tx, ty + 22);
    ctx.closePath();
    ctx.stroke();
    ctx.font = "11px Consolas, monospace";
    ctx.fillStyle = pal.text;
    ctx.fillText("+", tx + 4, ty - 7);
    ctx.fillText("-", tx + 4, ty + 12);

    ctx.fillStyle = lastTrial.compHigh ? pal.c3 : pal.alias;
    ctx.font = "bold 11px Consolas, monospace";
    ctx.fillText(
      `Trial ${lastTrial.step}/${A.resolution} (B${lastTrial.bitIdx}): ${lastTrial.compHigh ? "KEEP 1" : "DROP -> 0"}`,
      8,
      106
    );
    ctx.fillStyle = pal.text;
    ctx.font = "11px Consolas, monospace";
    ctx.fillText(`SAR Code: ${sar.confirmedCode} (${sar.finalVDac.toFixed(3)}V)`, 8, 128);
    ctx.fillStyle = pal.muted;
    ctx.fillText(`FS = ${att.vFs.toFixed(2)}V (${att.codeConst})`, 8, 150);

    // Right: V_DAC Binary-Search Convergence Plot across Steps 1..N
    const px0 = splitX + 10, py0 = 24, pw = w - px0 - 10, ph = h - 44;
    ctx.fillStyle = state.scopeDark ? "#12151c" : "#f8fafc";
    ctx.fillRect(px0, py0, pw, ph);
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(px0, py0, pw, ph);

    const mapSarY = (v) => py0 + ph - (clamp(v, 0, att.vFs) / att.vFs) * ph;
    const mapSarX = (step) => px0 + ((step - 0.5) / Math.max(1, A.resolution)) * pw;

    // Target V_in line
    const yVin = mapSarY(A.vinDc);
    ctx.strokeStyle = pal.c1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(px0, yVin); ctx.lineTo(px0 + pw, yVin); ctx.stroke();
    ctx.setLineDash([]);

    // Trial V_DAC points
    ctx.strokeStyle = pal.c2;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < sar.history.length; i++) {
      const sx = mapSarX(sar.history[i].step);
      const sy = mapSarY(sar.history[i].vDac);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    for (let i = 0; i < sar.history.length; i++) {
      const hItem = sar.history[i];
      const sx = mapSarX(hItem.step);
      const sy = mapSarY(hItem.vDac);
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = hItem.compHigh ? pal.c3 : pal.alias;
      ctx.fill();
    }

    ctx.fillStyle = pal.text;
    ctx.font = "bold 11px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("SAR V_DAC Convergence", px0 + pw / 2, 16);
    ctx.font = "11px Consolas, monospace";
    ctx.fillStyle = pal.muted;
    ctx.fillText(`Bit Trials (MSB -> LSB)`, px0 + pw / 2, py0 + ph + 14);
  }

  function updateHardwareReadoutDom() {
    const box = document.getElementById("hwFormulaBox");
    if (!box) return;

    if (state.activeTab === "logic") {
      const L = state.logic;
      if (L.fault === "floating") {
        box.innerHTML =
          `<b>GPIO 4 (Std):</b> ${L.internalPullup ? "3.30 V (Clean)" : "Floating Hi-Z"} | ` +
          `<b>GPIO 34 (In-Only):</b> ${L.extPullup10k ? "3.30 V (Ext 10kΩ)" : "Floating 50 Hz Hum!"}<br>` +
          `Note: Classic ESP32 <b>GPIO 34–39</b> have NO internal pull-up/down resistors.`;
      } else if (L.fault === "overvoltage") {
        box.innerHTML =
          `Sensor: <b>5.00 V</b> &rarr; Pin: <b>${lastLogicStats.vNow.toFixed(2)} V</b> ` +
          `(${L.dividerFix ? "10kΩ+20kΩ Safe Divider" : `ESD Clamp ~${lastLogicStats.esdClampMa.toFixed(1)} mA!`})<br>` +
          `Zone: ${lastLogicStats.zone}`;
      } else {
        box.innerHTML =
          `V_in: <b>${lastLogicStats.vNow.toFixed(2)} V</b> &rarr; Logic: <b>${lastLogicStats.gpioState ? "HIGH (1)" : "LOW (0)"}</b> | ` +
          `Crowbar I_shoot: <b>${lastLogicStats.crowbarMa.toFixed(2)} mA</b><br>` +
          `Zone: ${lastLogicStats.zone}`;
      }
      return;
    }

    if (state.activeTab === "pwm") {
      const p = state.pwm;
      const m = computeLedcMetrics();
      const nearMax = Math.max(0, m.maxTicks - 1);
      const nearPct = ((nearMax / m.maxTicks) * 100).toFixed(2);
      if (p.loadMode === "led") {
        box.innerHTML =
          `<b>Duty</b> = ${m.dutyTicks} / ${m.maxTicks} = <b>${(m.dutyFrac * 100).toFixed(2)}%</b> ` +
          `(Note: ${nearMax}/${m.maxTicks} = ${nearPct}%, ${m.maxTicks}/${m.maxTicks} = 100%)<br>` +
          `<b>V_avg</b> = ${m.vAvg.toFixed(3)} V | <b>I_peak</b> = ${m.iPeakMa.toFixed(2)} mA | <b>Eye Gamma</b> = ${(m.ciePerceived * 100).toFixed(1)}%`;
      } else if (p.loadMode === "rc") {
        box.innerHTML =
          `<b>V_avg</b> = ${m.vAvg.toFixed(3)} V | <b>f_c</b> = ${m.fcHz.toFixed(2)} Hz | ` +
          `<b>Ripple ΔV_pp</b> = ${(m.rcRippleVpp * 1000).toFixed(1)} mV<br>` +
          `f_max @ ${p.resolution}-bit = 80 MHz / ${m.maxTicks} = <b>${fmtEng(m.fMax)}Hz</b>`;
      } else {
        box.innerHTML =
          `<b>Pulse t_ON</b> = ${m.tOnMs.toFixed(3)} ms &rarr; <b>Servo Angle</b> = <b>${m.servoAngleDeg.toFixed(1)}°</b><br>` +
          `Ticks: ${m.dutyTicks}/${m.maxTicks} @ ${m.fActual.toFixed(1)} Hz (1.0 ms = 0°, 1.5 ms = 90°, 2.0 ms = 180°)`;
      }
      return;
    }

    // Tab 3: ADC Formula + 6x2 SAR Bit Grid (>= 11px guaranteed)
    const A = state.adc;
    const sar = runSarBinarySearch(A.vinDc, A.resolution, lastAdcStats.vFs, clamp(A.sarStep, 1, A.resolution));
    const activeTrialBit = A.sarStep < A.resolution ? A.resolution - A.sarStep : -1;
    const shownCode = A.adc2WifiFault ? 0 : (A.sarStep < A.resolution ? sar.confirmedCode : lastAdcStats.code);
    const binStr = shownCode.toString(2).padStart(A.resolution, "0");

    let bitsHtml = '<div class="sar-bits-grid">';
    for (let b = 11; b >= 0; b--) {
      if (b >= A.resolution) {
        bitsHtml += `<div class="sar-bit-cell disabled"><span class="sar-bit-idx">B${b}</span><span class="sar-bit-val">-</span></div>`;
      } else {
        const bit = (shownCode >> b) & 1;
        const cls = (bit ? "one " : "") + (b === activeTrialBit ? "trial" : "");
        bitsHtml += `<div class="sar-bit-cell ${cls.trim()}"><span class="sar-bit-idx">B${b}</span><span class="sar-bit-val">${bit}</span></div>`;
      }
    }
    bitsHtml += "</div>";

    box.innerHTML =
      `<div>V_in: <b>${lastAdcStats.vNow.toFixed(3)} V</b> &rarr; Raw: <b>${A.adc2WifiFault ? "TIMEOUT" : `${lastAdcStats.code} / ${lastAdcStats.maxCode}`}</b> | Cal: <b>${A.adc2WifiFault ? "---" : `${lastAdcStats.calMv} mV`}</b></div>` +
      `<div>1 LSB = ${lastAdcStats.vFs.toFixed(2)}V / ${lastAdcStats.levels} = <b>${lastAdcStats.stepMv.toFixed(3)} mV</b> | Bin: <b>0b${binStr}</b></div>` +
      bitsHtml;
  }

  function updateTakeawayText() {
    const el = document.getElementById("takeawayText");
    if (!el) return;
    if (state.activeTab === "logic") {
      el.innerHTML =
        "<b>Key Takeaway:</b> 3.3V CMOS guarantees LOW &le; <b>0.825 V</b> and HIGH &ge; <b>2.475 V</b>. Avoid the mid-rail crowbar zone, use external <b>10 k&Omega;</b> pull-ups on input-only <b>GPIO 34–39</b>, and divide 5V sensors down to 3.3V.";
    } else if (state.activeTab === "pwm") {
      const m = computeLedcMetrics();
      el.innerHTML =
        `<b>Key Takeaway:</b> LEDC trades resolution vs. speed (<b>f_max = 80 MHz / 2^N = ${fmtEng(m.fMax)}Hz</b>). Raw LEDs see pulsed current + human eye gamma <b>D^(1/2.2)</b>; true analog voltage requires an external <b>RC low-pass filter</b>.`;
    } else {
      el.innerHTML =
        `<b>Key Takeaway:</b> Uniform SAR quantization maps <b>0–${lastAdcStats.vFs.toFixed(2)} V</b> into <b>${lastAdcStats.levels}</b> floor steps (<b>${lastAdcStats.stepMv.toFixed(2)} mV/LSB</b>). Sample strictly above <b>2&times;f_max</b> to prevent phantom aliasing, and use <b>ADC1 (GPIO 32–39)</b> when Wi-Fi is active.`;
    }
  }

  // =========================================================================
  // 8. IN-PLACE LEFT CONTROLS BUILDER (ZERO FOCUS LOSS!)
  // =========================================================================
  function makeSliderRow(id, label, min, max, step, val, unit, hint, rowId) {
    return `
      <div class="ctrl-row" ${rowId ? `id="${rowId}"` : ""}>
        <label class="ctrl-label" for="ctrl_${id}_rng">
          <span>${label}</span>
          ${hint ? `<span class="ctrl-label-hint">${hint}</span>` : ""}
        </label>
        <input type="range" id="ctrl_${id}_rng" class="ctrl-slider" min="${min}" max="${max}" step="${step}" value="${val}">
        <div class="ctrl-num-wrap">
          <input type="number" id="ctrl_${id}_num" class="ml-edit" min="${min}" max="${max}" step="${step}" value="${val}" aria-label="${label} numeric value">
          <span class="ctrl-unit">${unit}</span>
        </div>
      </div>
    `;
  }

  function buildTabDom(tab) {
    const container = document.getElementById("leftControlsBody");
    if (!container) return;
    renderedTab = tab;

    const liveCodePanelHtml = `
      <details class="uipanel" id="inlineCodePanel">
        <summary>Live ESP32 Arduino Code (Core v3.x)</summary>
        <pre id="inlineCodePre" class="code-pre"></pre>
        <div class="btn-row" style="margin-top:6px;">
          <button id="btnInlineCopyCode" class="ml-btn" type="button">Copy Sketch</button>
        </div>
      </details>
    `;

    if (tab === "logic") {
      container.innerHTML = `
        <fieldset class="uipanel">
          <legend>1. Signal &amp; Hardware Fault Selector</legend>
          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_logic_fault">Operating / Fault Scenario</label>
            <select id="ctrl_logic_fault" class="ml-select" style="grid-column:1/3">
              <option value="normal">Normal Driven Signal (0 – 3.3V CMOS)</option>
              <option value="floating">Fault: Floating Button &amp; GPIO 34–39 INPUT_PULLUP Trap</option>
              <option value="overvoltage">Fault: 5.0V Sensor &rarr; 3.3V GPIO Overvoltage</option>
            </select>
          </div>

          <div id="row_logic_wave" class="ctrl-row">
            <label class="ctrl-label" for="ctrl_logic_wave">Input Waveform</label>
            <select id="ctrl_logic_wave" class="ml-select" style="grid-column:1/3">
              <option value="dc">Manual DC Voltage Slider (0 – 3.3V)</option>
              <option value="sine">Sine Wave (1.5 Hz)</option>
              <option value="ramp">Noisy Slow Triangular Ramp</option>
            </select>
          </div>

          ${makeSliderRow("logic_dc", "DC Voltage / Offset", 0, 3.3, 0.01, state.logic.dcOffset, "V", "0.825V / 2.475V", "row_logic_dc")}
          ${makeSliderRow("logic_noise", "Electrical Noise (σ)", 0, 0.3, 0.005, state.logic.noiseSigma, "V", "", "row_logic_noise")}

          <div id="row_logic_floating_opts">
            <label class="ml-check">
              <input type="checkbox" id="ctrl_logic_intpu">
              <span>Enable <code>pinMode(pin, INPUT_PULLUP)</code> (Fixes GPIO 4, NOT GPIO 34!)</span>
            </label>
            <label class="ml-check">
              <input type="checkbox" id="ctrl_logic_ext10k">
              <span>Install External <b>10 k&Omega; Pull-up to 3.3V</b> on GPIO 34</span>
            </label>
          </div>

          <div id="row_logic_ov_opts">
            <label class="ml-check">
              <input type="checkbox" id="ctrl_logic_divfix">
              <span>Apply <b>10 k&Omega; + 20 k&Omega; Voltage Divider Fix</b> (5.0V &rarr; 3.33V)</span>
            </label>
          </div>

          <label class="ml-check" id="row_logic_hyst">
            <input type="checkbox" id="ctrl_logic_hyst">
            <span>Schmitt Trigger Hysteresis (1.15 V / 2.15 V)</span>
          </label>
        </fieldset>

        <fieldset class="uipanel">
          <legend>2. Quick Classroom Presets</legend>
          <div class="btn-row">
            <button class="ml-btn" type="button" data-preset="logic_crowbar">1. Mid-Rail Crowbar (1.65V)</button>
            <button class="ml-btn" type="button" data-preset="logic_glitch">2. Noise Chatter</button>
            <button class="ml-btn" type="button" data-preset="logic_schmitt">3. Schmitt Fix</button>
            <button class="ml-btn" type="button" data-preset="logic_gpio34">4. GPIO 34 Trap</button>
            <button class="ml-btn" type="button" data-preset="logic_5v">5. 5V Overvoltage</button>
          </div>
        </fieldset>

        <fieldset class="uipanel">
          <legend>3. Live CMOS Input Buffer &amp; Pin State</legend>
          <canvas id="hardwareCanvas"></canvas>
          <div id="hwFormulaBox" class="formula-box"></div>
        </fieldset>

        <div class="poeb-box">
          <div class="poeb-title">Lab TA Challenge (Predict &rarr; Observe &rarr; Explain)</div>
          <div>Why does <code>pinMode(34, INPUT_PULLUP)</code> compile without error yet leave a pushbutton on <b>GPIO 34</b> chattering at 50 Hz?</div>
          <details>
            <summary>Reveal Hardware Explanation</summary>
            <div class="poeb-ans">Classic ESP32 pads <b>GPIO 34, 35, 36, and 39</b> are input-only and physically lack internal pull-up/pull-down MOSFETs in silicon. Always wire an external <b>10 k&Omega;</b> resistor to 3.3V (or use GPIO 4–33).</div>
          </details>
        </div>

        ${liveCodePanelHtml}
      `;
    } else if (tab === "pwm") {
      container.innerHTML = `
        <fieldset class="uipanel">
          <legend>1. LEDC Clock, Resolution &amp; Physical Load</legend>
          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_pwm_load">Physical Load Connected to GPIO</label>
            <select id="ctrl_pwm_load" class="ml-select" style="grid-column:1/3">
              <option value="led">1. Raw LED + 220&Omega; (0/3.3V Pulses + CIE Eye Gamma)</option>
              <option value="rc">2. External RC Low-Pass Filter DAC (True V_out Ripple)</option>
              <option value="servo">3. 50 Hz Hobby Servo (1.0–2.0 ms &rarr; 0–180&deg;)</option>
            </select>
          </div>

          <div id="row_pwm_led_opts" class="ctrl-row">
            <label class="ctrl-label" for="ctrl_pwm_led_color">LED Chemistry (Forward Drop V_f)</label>
            <select id="ctrl_pwm_led_color" class="ml-select" style="grid-column:1/3">
              <option value="red">Red LED (V_f = 2.0 V &rarr; 5.91 mA peak @ 220&Omega;)</option>
              <option value="blue">Blue / White LED (V_f = 3.0 V &rarr; 1.36 mA peak @ 220&Omega;)</option>
            </select>
          </div>

          <div id="row_pwm_rc_opts">
            ${makeSliderRow("pwm_rc_r", "Filter Resistor R", 1, 100, 1, state.pwm.rcR_kOhm, "kΩ", "1–100 kΩ")}
            ${makeSliderRow("pwm_rc_c", "Filter Capacitor C", 0.01, 10, 0.05, state.pwm.rcC_uF, "µF", "0.01–10 µF")}
          </div>

          <div id="row_pwm_servo_opts">
            <div class="btn-row" style="margin-bottom:6px;">
              <button class="ml-btn" type="button" data-servo-deg="0">0&deg; (1.0 ms)</button>
              <button class="ml-btn" type="button" data-servo-deg="90">90&deg; (1.5 ms)</button>
              <button class="ml-btn" type="button" data-servo-deg="180">180&deg; (2.0 ms)</button>
            </div>
            <label class="ml-check" style="margin-bottom:6px;">
              <input type="checkbox" id="ctrl_pwm_servo_bo">
              <span><b>Fault: Power Servo from ESP32 3.3V Pin</b> (Causes Brownout Reset!)</span>
            </label>
          </div>

          ${makeSliderRow("pwm_duty_pct", "Duty Cycle", 0, 100, 0.1, state.pwm.dutyPct, "%", "dutyTicks / 2^N")}
          <div class="btn-row" style="margin-bottom:8px;">
            <button id="btnPwmLsbDown" class="ml-btn" type="button">-1 Tick</button>
            <button id="btnPwmLsbUp" class="ml-btn" type="button">+1 Tick</button>
            <button id="btnPwm255" class="ml-btn" type="button" title="Set 2^N - 1 ticks">2^N - 1</button>
            <button id="btnPwm256" class="ml-btn" type="button" title="Set full 2^N ticks (100%)">2^N (100%)</button>
            <span id="pwmTickBadge" style="font-family:Consolas,monospace;font-size:11.5px;align-self:center;margin-left:2px;"></span>
          </div>

          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_pwm_freq_log">
              <span>PWM Frequency</span>
              <span id="pwmFreqMaxHint" class="ctrl-label-hint">1 Hz – 40 MHz</span>
            </label>
            <input type="range" id="ctrl_pwm_freq_log" class="ctrl-slider" min="0" max="7.6021" step="0.005" value="2.079">
            <div class="ctrl-num-wrap">
              <input type="number" id="ctrl_pwm_freq_num" class="ml-edit" min="1" max="40000000" step="1" value="${Math.round(state.pwm.freq)}" aria-label="PWM Frequency in Hz">
              <span class="ctrl-unit">Hz</span>
            </div>
          </div>

          ${makeSliderRow("pwm_res", "Timer Resolution N", 1, 16, 1, state.pwm.resolution, "bits", "f_max = 80MHz/2^N")}
          <div class="btn-row">
            ${[1, 4, 8, 12, 16]
              .map((n) => `<button class="ml-btn" type="button" data-pwm-res="${n}">${n}-bit</button>`)
              .join("")}
          </div>
        </fieldset>

        <fieldset class="uipanel">
          <legend>2. Quick Classroom Presets</legend>
          <div class="btn-row">
            <button class="ml-btn" type="button" data-preset="pwm_flicker">1. Visible Flicker (15 Hz)</button>
            <button class="ml-btn" type="button" data-preset="pwm_gamma">2. 10% Duty Gamma Jump</button>
            <button class="ml-btn" type="button" data-preset="pwm_rc_dac">3. RC DAC (5 kHz)</button>
            <button class="ml-btn" type="button" data-preset="pwm_limit">4. 16-Bit 80 MHz Limit</button>
            <button class="ml-btn" type="button" data-preset="pwm_40mhz">5. 1-Bit 40 MHz Clock</button>
          </div>
        </fieldset>

        <fieldset class="uipanel">
          <legend>3. Live Load Physics &amp; Perceived Output</legend>
          <canvas id="hardwareCanvas"></canvas>
          <div id="hwFormulaBox" class="formula-box"></div>
        </fieldset>

        <div class="poeb-box">
          <div class="poeb-title">Lab TA Challenge (Predict &rarr; Observe &rarr; Explain)</div>
          <div>At <b>8-bit</b> resolution, why does <code>ledcWrite(pin, 255)</code> give <b>99.61%</b> duty instead of 100%, and why does <b>10%</b> duty look ~35% bright to your eye?</div>
          <details>
            <summary>Reveal Hardware Explanation</summary>
            <div class="poeb-ans">An N-bit LEDC counter has <b>2^N = 256</b> states (0..255), so 100% constant-HIGH requires writing <b>256</b>! Meanwhile, human vision follows CIE gamma <b>D^(1/2.2)</b>: 0.10^(1/2.2) &approx; <b>35.1%</b> perceived brightness.</div>
          </details>
        </div>

        ${liveCodePanelHtml}
      `;
    } else {
      container.innerHTML = `
        <fieldset class="uipanel">
          <legend>1. Analog Input, Attenuation &amp; Resolution</legend>
          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_adc_fault">Pin / Wi-Fi Hardware Mode</label>
            <select id="ctrl_adc_fault" class="ml-select" style="grid-column:1/3">
              <option value="ok">ADC1 (GPIO 34) — Safe Alongside Wi-Fi</option>
              <option value="adc2_wifi">Fault: ADC2 (GPIO 4) + Wi-Fi Active &rarr; ESP_ERR_TIMEOUT</option>
            </select>
          </div>

          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_adc_atten">Input Attenuation (Full-Scale Range)</label>
            <select id="ctrl_adc_atten" class="ml-select" style="grid-column:1/3">
              <option value="0db">ADC_0db (0 – 0.95 V, highest sensitivity)</option>
              <option value="2_5db">ADC_2_5db (0 – 1.25 V)</option>
              <option value="6db">ADC_6db (0 – 1.75 V)</option>
              <option value="11db">ADC_11db (0 – 3.30 V, full rail)</option>
            </select>
          </div>

          <div class="ctrl-row">
            <label class="ctrl-label" for="ctrl_adc_wave">Signal Source</label>
            <select id="ctrl_adc_wave" class="ml-select" style="grid-column:1/3">
              <option value="dc">Precision DC Potentiometer (1 mV resolution)</option>
              <option value="sine">20 Hz Sine Wave (Sampling &amp; Aliasing Test)</option>
            </select>
          </div>

          ${makeSliderRow("adc_vin", "Input Voltage V_in", 0, 3.3, 0.001, state.adc.vinDc, "V", "1 mV step", "row_adc_vin")}
          <div class="btn-row" style="margin-bottom:8px;" id="row_adc_lsb_btns">
            <button id="btnAdcLsbDown" class="ml-btn" type="button">-1 LSB</button>
            <button id="btnAdcLsbUp" class="ml-btn" type="button">+1 LSB</button>
            <span id="adcLsbBadge" style="font-family:Consolas,monospace;font-size:11.5px;align-self:center;margin-left:4px;"></span>
          </div>

          ${makeSliderRow("adc_fs", "Sampling Rate f_s", 10, 500, 1, state.adc.sampleRate, "Hz", "Nyquist > 40 Hz", "row_adc_fs")}

          <div class="ctrl-row" style="margin-top:4px;">
            <span class="ctrl-label">ADC Bit Resolution (2^N Levels)</span>
            <div class="btn-row" style="grid-column:1/3">
              ${[
                { n: 3, lbl: "3-bit (8)" },
                { n: 9, lbl: "9-bit" },
                { n: 10, lbl: "10-bit" },
                { n: 11, lbl: "11-bit" },
                { n: 12, lbl: "12-bit (4096)" }
              ]
                .map((x) => `<button class="ml-btn" type="button" data-adc-res="${x.n}">${x.lbl}</button>`)
                .join("")}
            </div>
          </div>

          <label class="ml-check">
            <input type="checkbox" id="ctrl_adc_real">
            <span>Real Classic ESP32 Silicon (&lt;0.13V dead-zone &amp; &gt;3.12V clip)</span>
          </label>
          <label class="ml-check">
            <input type="checkbox" id="ctrl_adc_cal">
            <span>Overlay <code>analogReadMilliVolts()</code> eFuse Calibration</span>
          </label>
        </fieldset>

        <fieldset class="uipanel">
          <legend>2. Quick Classroom Presets</legend>
          <div class="btn-row">
            <button class="ml-btn" type="button" data-preset="adc_12bit_mag">1. 12-Bit ±4 LSB Zoom</button>
            <button class="ml-btn" type="button" data-preset="adc_dead">2. Dead-Zone (&lt;0.13V)</button>
            <button class="ml-btn" type="button" data-preset="adc_atten_clip">3. ADC_0db Clip (1.4V)</button>
            <button class="ml-btn" type="button" data-preset="adc_alias">4. 25 Hz Phantom Alias</button>
            <button class="ml-btn" type="button" data-preset="adc_wifi">5. ADC2 + Wi-Fi Bug</button>
          </div>
        </fieldset>

        <fieldset class="uipanel">
          <legend>3. SAR Binary-Search DAC &amp; Comparator</legend>
          <div class="ctrl-row" style="margin-bottom:6px;">
            <label class="ctrl-label" for="ctrl_adc_sar_step">
              <span>Successive-Approximation Trial Step</span>
              <span id="sarStepHint" class="ctrl-label-hint">MSB &rarr; LSB</span>
            </label>
            <input type="range" id="ctrl_adc_sar_step" class="ctrl-slider" min="1" max="${state.adc.resolution}" step="1" value="${state.adc.sarStep}">
            <div class="btn-row" style="margin-top:0;">
              <button id="btnSarRestart" class="ml-btn" type="button">Bit 1</button>
              <button id="btnSarNext" class="ml-btn" type="button">+1 Bit</button>
              <button id="btnSarAll" class="ml-btn" type="button">All</button>
            </div>
          </div>
          <canvas id="hardwareCanvas"></canvas>
          <div id="hwFormulaBox" class="formula-box"></div>
        </fieldset>

        <div class="poeb-box">
          <div class="poeb-title">Lab TA Challenge (Predict &rarr; Observe &rarr; Explain)</div>
          <div>If you sample a <b>20 Hz</b> sensor wave at <b>f_s = 25 Hz</b>, what phantom frequency appears in your data?</div>
          <details>
            <summary>Reveal Hardware Explanation</summary>
            <div class="poeb-ans">|f_alias| = |20 &minus; round(20/25)&times;25| = <b>5.0 Hz</b>! Select Preset 4 to watch the dashed crimson 5 Hz phantom sine pass directly through every sample dot.</div>
          </details>
        </div>

        ${liveCodePanelHtml}
      `;
    }

    bindTabControlEvents(tab);
    syncControlsInPlace();
  }

  function setInputValSafe(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    if (document.activeElement === el) return;
    const str = String(val);
    if (el.value !== str) el.value = str;
  }

  function setCheckSafe(id, checked) {
    const el = document.getElementById(id);
    if (el && el.checked !== !!checked) el.checked = !!checked;
  }

  function setHiddenSafe(id, hidden) {
    const el = document.getElementById(id);
    if (el && el.hidden !== !!hidden) el.hidden = !!hidden;
  }

  function syncControlsInPlace() {
    if (renderedTab !== state.activeTab) {
      buildTabDom(state.activeTab);
      return;
    }

    if (state.activeTab === "logic") {
      const L = state.logic;
      setInputValSafe("ctrl_logic_fault", L.fault);
      setInputValSafe("ctrl_logic_wave", L.waveform);
      setInputValSafe("ctrl_logic_dc_rng", L.dcOffset);
      setInputValSafe("ctrl_logic_dc_num", Number(L.dcOffset.toFixed(2)));
      setInputValSafe("ctrl_logic_noise_rng", L.noiseSigma);
      setInputValSafe("ctrl_logic_noise_num", Number(L.noiseSigma.toFixed(3)));
      setCheckSafe("ctrl_logic_intpu", L.internalPullup);
      setCheckSafe("ctrl_logic_ext10k", L.extPullup10k);
      setCheckSafe("ctrl_logic_divfix", L.dividerFix);
      setCheckSafe("ctrl_logic_hyst", L.hysteresis);

      const isNorm = L.fault === "normal";
      setHiddenSafe("row_logic_wave", !isNorm);
      setHiddenSafe("row_logic_dc", !isNorm);
      setHiddenSafe("row_logic_noise", L.fault === "floating");
      setHiddenSafe("row_logic_floating_opts", L.fault !== "floating");
      setHiddenSafe("row_logic_ov_opts", L.fault !== "overvoltage");
      setHiddenSafe("row_logic_hyst", L.fault === "overvoltage");
    } else if (state.activeTab === "pwm") {
      const p = state.pwm;
      const m = computeLedcMetrics();
      setInputValSafe("ctrl_pwm_load", p.loadMode);
      setInputValSafe("ctrl_pwm_led_color", p.ledColor);
      setInputValSafe("ctrl_pwm_rc_r_rng", p.rcR_kOhm);
      setInputValSafe("ctrl_pwm_rc_r_num", p.rcR_kOhm);
      setInputValSafe("ctrl_pwm_rc_c_rng", p.rcC_uF);
      setInputValSafe("ctrl_pwm_rc_c_num", p.rcC_uF);
      setCheckSafe("ctrl_pwm_servo_bo", p.servoBrownout);

      setHiddenSafe("row_pwm_led_opts", p.loadMode !== "led");
      setHiddenSafe("row_pwm_rc_opts", p.loadMode !== "rc");
      setHiddenSafe("row_pwm_servo_opts", p.loadMode !== "servo");

      setInputValSafe("ctrl_pwm_duty_pct_rng", Number(p.dutyPct.toFixed(2)));
      setInputValSafe("ctrl_pwm_duty_pct_num", Number(p.dutyPct.toFixed(2)));
      setInputValSafe("ctrl_pwm_freq_log", Math.log10(clamp(p.freq, 1, 40000000)).toFixed(4));
      setInputValSafe("ctrl_pwm_freq_num", Math.round(p.freq));
      setInputValSafe("ctrl_pwm_res_rng", p.resolution);
      setInputValSafe("ctrl_pwm_res_num", p.resolution);

      const badge = document.getElementById("pwmTickBadge");
      if (badge) badge.textContent = `${m.dutyTicks} / ${m.maxTicks}`;
      const fHint = document.getElementById("pwmFreqMaxHint");
      if (fHint) fHint.textContent = `f_max = ${fmtEng(m.fMax)}Hz`;

      document.querySelectorAll("[data-pwm-res]").forEach((b) => {
        const sel = parseInt(b.getAttribute("data-pwm-res"), 10) === p.resolution;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-pressed", sel ? "true" : "false");
      });
    } else {
      const A = state.adc;
      const att = ATTEN_TABLE[A.atten] || ATTEN_TABLE["11db"];
      const lsbMv = (att.vFs / (1 << A.resolution)) * 1000;

      setInputValSafe("ctrl_adc_fault", A.adc2WifiFault ? "adc2_wifi" : "ok");
      setInputValSafe("ctrl_adc_atten", A.atten);
      setInputValSafe("ctrl_adc_wave", A.waveform);
      setInputValSafe("ctrl_adc_vin_rng", A.vinDc.toFixed(3));
      setInputValSafe("ctrl_adc_vin_num", A.vinDc.toFixed(3));
      setInputValSafe("ctrl_adc_fs_rng", A.sampleRate);
      setInputValSafe("ctrl_adc_fs_num", A.sampleRate);
      setCheckSafe("ctrl_adc_real", A.realSilicon);
      setCheckSafe("ctrl_adc_cal", A.calOverlay);

      setHiddenSafe("row_adc_fs", A.waveform !== "sine");

      const sarRng = document.getElementById("ctrl_adc_sar_step");
      if (sarRng) {
        sarRng.max = String(A.resolution);
        A.sarStep = clamp(A.sarStep, 1, A.resolution);
        if (document.activeElement !== sarRng) sarRng.value = String(A.sarStep);
      }
      const sarHint = document.getElementById("sarStepHint");
      if (sarHint) sarHint.textContent = `Trial ${A.sarStep} / ${A.resolution}`;

      const lsbBadge = document.getElementById("adcLsbBadge");
      if (lsbBadge) lsbBadge.textContent = `1 LSB = ${lsbMv.toFixed(2)} mV`;

      document.querySelectorAll("[data-adc-res]").forEach((b) => {
        const sel = parseInt(b.getAttribute("data-adc-res"), 10) === A.resolution;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-pressed", sel ? "true" : "false");
      });
    }

    const snippet = getArduinoSnippet();
    const inlinePre = document.getElementById("inlineCodePre");
    if (inlinePre && inlinePre.textContent !== snippet) inlinePre.textContent = snippet;
    const modal = document.getElementById("codeModal");
    if (modal && modal.classList.contains("open")) {
      const modalPre = document.getElementById("modalCodePre");
      if (modalPre) modalPre.textContent = snippet;
    }
  }

  function bindPairedSlider(id, getter, setter) {
    const rng = document.getElementById(`ctrl_${id}_rng`);
    const num = document.getElementById(`ctrl_${id}_num`);
    if (!rng || !num) return;
    rng.addEventListener("input", () => {
      const v = parseFloat(rng.value);
      num.value = v;
      setter(v);
      refreshSimulation();
    });
    num.addEventListener("change", () => {
      let v = parseFloat(num.value);
      if (!Number.isFinite(v)) v = getter();
      v = clamp(v, parseFloat(rng.min), parseFloat(rng.max));
      num.value = v;
      rng.value = v;
      setter(v);
      refreshSimulation();
    });
  }

  function bindTabControlEvents(tab) {
    const copyInline = document.getElementById("btnInlineCopyCode");
    if (copyInline) {
      copyInline.addEventListener("click", () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(getArduinoSnippet()).then(() => {
            copyInline.textContent = "Copied!";
            setTimeout(() => { copyInline.textContent = "Copy Sketch"; }, 1200);
          });
        }
      });
    }

    if (tab === "logic") {
      const fSel = document.getElementById("ctrl_logic_fault");
      if (fSel) fSel.addEventListener("change", (e) => { state.logic.fault = e.target.value; refreshSimulation(); });
      const wSel = document.getElementById("ctrl_logic_wave");
      if (wSel) wSel.addEventListener("change", (e) => { state.logic.waveform = e.target.value; refreshSimulation(); });
      bindPairedSlider("logic_dc", () => state.logic.dcOffset, (v) => { state.logic.dcOffset = v; });
      bindPairedSlider("logic_noise", () => state.logic.noiseSigma, (v) => { state.logic.noiseSigma = v; });

      const bindChk = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("change", (e) => { fn(e.target.checked); refreshSimulation(); });
      };
      bindChk("ctrl_logic_intpu", (c) => { state.logic.internalPullup = c; });
      bindChk("ctrl_logic_ext10k", (c) => { state.logic.extPullup10k = c; });
      bindChk("ctrl_logic_divfix", (c) => { state.logic.dividerFix = c; });
      bindChk("ctrl_logic_hyst", (c) => { state.logic.hysteresis = c; });
    } else if (tab === "pwm") {
      const loadSel = document.getElementById("ctrl_pwm_load");
      if (loadSel) {
        loadSel.addEventListener("change", (e) => {
          state.pwm.loadMode = e.target.value;
          if (state.pwm.loadMode === "servo") {
            state.pwm.freq = 50;
            state.pwm.resolution = 12;
            state.pwm.dutyPct = 7.5; // 1.5 ms = 90 deg
            state.pwm.dutyTicks = Math.round(0.075 * 4096);
          }
          refreshSimulation();
        });
      }
      const colSel = document.getElementById("ctrl_pwm_led_color");
      if (colSel) colSel.addEventListener("change", (e) => { state.pwm.ledColor = e.target.value; refreshSimulation(); });
      bindPairedSlider("pwm_rc_r", () => state.pwm.rcR_kOhm, (v) => { state.pwm.rcR_kOhm = v; });
      bindPairedSlider("pwm_rc_c", () => state.pwm.rcC_uF, (v) => { state.pwm.rcC_uF = v; });

      const boChk = document.getElementById("ctrl_pwm_servo_bo");
      if (boChk) boChk.addEventListener("change", (e) => { state.pwm.servoBrownout = e.target.checked; refreshSimulation(); });

      document.querySelectorAll("[data-servo-deg]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const deg = parseFloat(btn.getAttribute("data-servo-deg"));
          state.pwm.freq = 50;
          const tOnMs = 1.0 + (deg / 180) * 1.0;
          const frac = tOnMs / 20.0;
          const maxT = Math.pow(2, state.pwm.resolution);
          state.pwm.dutyTicks = clamp(Math.round(frac * maxT), 0, maxT);
          state.pwm.dutyPct = (state.pwm.dutyTicks / maxT) * 100;
          refreshSimulation();
        });
      });

      bindPairedSlider("pwm_duty_pct", () => state.pwm.dutyPct, (v) => {
        state.pwm.dutyPct = v;
        const maxT = Math.pow(2, state.pwm.resolution);
        state.pwm.dutyTicks = clamp(Math.round((v / 100) * maxT), 0, maxT);
      });

      const setTicks = (ticks) => {
        const maxT = Math.pow(2, state.pwm.resolution);
        state.pwm.dutyTicks = clamp(ticks, 0, maxT);
        state.pwm.dutyPct = (state.pwm.dutyTicks / maxT) * 100;
        refreshSimulation();
      };
      const bDown = document.getElementById("btnPwmLsbDown");
      const bUp = document.getElementById("btnPwmLsbUp");
      const b255 = document.getElementById("btnPwm255");
      const b256 = document.getElementById("btnPwm256");
      if (bDown) bDown.addEventListener("click", () => setTicks(state.pwm.dutyTicks - 1));
      if (bUp) bUp.addEventListener("click", () => setTicks(state.pwm.dutyTicks + 1));
      if (b255) b255.addEventListener("click", () => setTicks(Math.pow(2, state.pwm.resolution) - 1));
      if (b256) b256.addEventListener("click", () => setTicks(Math.pow(2, state.pwm.resolution)));

      const fLog = document.getElementById("ctrl_pwm_freq_log");
      const fNum = document.getElementById("ctrl_pwm_freq_num");
      if (fLog && fNum) {
        fLog.addEventListener("input", () => {
          const f = Math.round(Math.pow(10, parseFloat(fLog.value)));
          state.pwm.freq = clamp(f, 1, 40000000);
          fNum.value = state.pwm.freq;
          refreshSimulation();
        });
        fNum.addEventListener("change", () => {
          const f = clamp(parseFloat(fNum.value) || 120, 1, 40000000);
          state.pwm.freq = f;
          fNum.value = Math.round(f);
          fLog.value = Math.log10(f).toFixed(4);
          refreshSimulation();
        });
      }

      const setPwmRes = (res) => {
        state.pwm.resolution = clamp(Math.round(res), 1, 16);
        const maxT = Math.pow(2, state.pwm.resolution);
        state.pwm.dutyTicks = clamp(Math.round((state.pwm.dutyPct / 100) * maxT), 0, maxT);
        refreshSimulation();
      };
      bindPairedSlider("pwm_res", () => state.pwm.resolution, setPwmRes);
      document.querySelectorAll("[data-pwm-res]").forEach((btn) => {
        btn.addEventListener("click", () => setPwmRes(parseInt(btn.getAttribute("data-pwm-res"), 10)));
      });
    } else {
      const fSel = document.getElementById("ctrl_adc_fault");
      if (fSel) fSel.addEventListener("change", (e) => { state.adc.adc2WifiFault = e.target.value === "adc2_wifi"; refreshSimulation(); });
      const aSel = document.getElementById("ctrl_adc_atten");
      if (aSel) aSel.addEventListener("change", (e) => { state.adc.atten = e.target.value; refreshSimulation(); });
      const wSel = document.getElementById("ctrl_adc_wave");
      if (wSel) wSel.addEventListener("change", (e) => { state.adc.waveform = e.target.value; refreshSimulation(); });

      bindPairedSlider("adc_vin", () => state.adc.vinDc, (v) => { state.adc.vinDc = Number(v.toFixed(3)); });
      bindPairedSlider("adc_fs", () => state.adc.sampleRate, (v) => { state.adc.sampleRate = Math.round(v); });

      const stepAdcLsb = (dir) => {
        const att = ATTEN_TABLE[state.adc.atten] || ATTEN_TABLE["11db"];
        const lsb = att.vFs / (1 << state.adc.resolution);
        state.adc.vinDc = Number(clamp(state.adc.vinDc + dir * lsb, 0, VDD).toFixed(4));
        refreshSimulation();
      };
      const bLsbDn = document.getElementById("btnAdcLsbDown");
      const bLsbUp = document.getElementById("btnAdcLsbUp");
      if (bLsbDn) bLsbDn.addEventListener("click", () => stepAdcLsb(-1));
      if (bLsbUp) bLsbUp.addEventListener("click", () => stepAdcLsb(1));

      const rChk = document.getElementById("ctrl_adc_real");
      if (rChk) rChk.addEventListener("change", (e) => { state.adc.realSilicon = e.target.checked; refreshSimulation(); });
      const cChk = document.getElementById("ctrl_adc_cal");
      if (cChk) cChk.addEventListener("change", (e) => { state.adc.calOverlay = e.target.checked; refreshSimulation(); });

      document.querySelectorAll("[data-adc-res]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const prevRes = state.adc.resolution;
          state.adc.resolution = parseInt(btn.getAttribute("data-adc-res"), 10);
          if (state.adc.sarStep === prevRes || state.adc.sarStep > state.adc.resolution) {
            state.adc.sarStep = state.adc.resolution;
          }
          refreshSimulation();
        });
      });

      const sarRng = document.getElementById("ctrl_adc_sar_step");
      if (sarRng) {
        sarRng.addEventListener("input", () => {
          state.adc.sarStep = parseInt(sarRng.value, 10);
          refreshSimulation();
        });
      }
      const bSar1 = document.getElementById("btnSarRestart");
      const bSarNext = document.getElementById("btnSarNext");
      const bSarAll = document.getElementById("btnSarAll");
      if (bSar1) bSar1.addEventListener("click", () => { state.adc.sarStep = 1; refreshSimulation(); });
      if (bSarNext) bSarNext.addEventListener("click", () => {
        state.adc.sarStep = state.adc.sarStep >= state.adc.resolution ? 1 : state.adc.sarStep + 1;
        refreshSimulation();
      });
      if (bSarAll) bSarAll.addEventListener("click", () => { state.adc.sarStep = state.adc.resolution; refreshSimulation(); });
    }

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.getAttribute("data-preset")));
    });
  }

  function applyPreset(name) {
    if (name === "logic_crowbar") {
      state.activeTab = "logic"; state.logic.fault = "normal"; state.logic.waveform = "dc"; state.logic.dcOffset = 1.65; state.logic.noiseSigma = 0.0; state.logic.hysteresis = false;
    } else if (name === "logic_glitch") {
      state.activeTab = "logic"; state.logic.fault = "normal"; state.logic.waveform = "ramp"; state.logic.noiseSigma = 0.22; state.logic.hysteresis = false;
    } else if (name === "logic_schmitt") {
      state.activeTab = "logic"; state.logic.fault = "normal"; state.logic.waveform = "ramp"; state.logic.noiseSigma = 0.22; state.logic.hysteresis = true;
    } else if (name === "logic_gpio34") {
      state.activeTab = "logic"; state.logic.fault = "floating"; state.logic.internalPullup = true; state.logic.extPullup10k = false;
    } else if (name === "logic_5v") {
      state.activeTab = "logic"; state.logic.fault = "overvoltage"; state.logic.dividerFix = false;
    } else if (name === "pwm_flicker") {
      state.activeTab = "pwm"; state.pwm.loadMode = "led"; state.pwm.freq = 15; state.pwm.resolution = 8; state.pwm.dutyPct = 40; state.pwm.dutyTicks = 102;
    } else if (name === "pwm_gamma") {
      state.activeTab = "pwm"; state.pwm.loadMode = "led"; state.pwm.freq = 1000; state.pwm.resolution = 8; state.pwm.dutyTicks = 26; state.pwm.dutyPct = (26 / 256) * 100;
    } else if (name === "pwm_rc_dac") {
      state.activeTab = "pwm"; state.pwm.loadMode = "rc"; state.pwm.freq = 5000; state.pwm.resolution = 8; state.pwm.rcR_kOhm = 10; state.pwm.rcC_uF = 1.0; state.pwm.dutyTicks = 128; state.pwm.dutyPct = 50;
    } else if (name === "pwm_limit") {
      state.activeTab = "pwm"; state.pwm.loadMode = "led"; state.pwm.freq = 5000; state.pwm.resolution = 16; state.pwm.dutyPct = 50; state.pwm.dutyTicks = 32768;
    } else if (name === "pwm_40mhz") {
      state.activeTab = "pwm"; state.pwm.loadMode = "led"; state.pwm.resolution = 1; state.pwm.freq = 40000000; state.pwm.dutyTicks = 1; state.pwm.dutyPct = 50;
    } else if (name === "adc_12bit_mag") {
      state.activeTab = "adc"; state.adc.adc2WifiFault = false; state.adc.atten = "11db"; state.adc.waveform = "dc"; state.adc.resolution = 12; state.adc.sarStep = 12; state.adc.vinDc = 1.650; state.adc.realSilicon = false;
    } else if (name === "adc_dead") {
      state.activeTab = "adc"; state.adc.adc2WifiFault = false; state.adc.atten = "11db"; state.adc.waveform = "dc"; state.adc.resolution = 12; state.adc.sarStep = 12; state.adc.vinDc = 0.085; state.adc.realSilicon = true; state.adc.calOverlay = true;
    } else if (name === "adc_atten_clip") {
      state.activeTab = "adc"; state.adc.adc2WifiFault = false; state.adc.atten = "0db"; state.adc.waveform = "dc"; state.adc.resolution = 12; state.adc.sarStep = 12; state.adc.vinDc = 1.400; state.adc.realSilicon = false;
    } else if (name === "adc_alias") {
      state.activeTab = "adc"; state.adc.adc2WifiFault = false; state.adc.atten = "11db"; state.adc.waveform = "sine"; state.adc.resolution = 12; state.adc.sarStep = 12; state.adc.sampleRate = 25; state.adc.realSilicon = false;
    } else if (name === "adc_wifi") {
      state.activeTab = "adc"; state.adc.adc2WifiFault = true; state.adc.waveform = "dc";
    }
    syncTabUi();
    refreshSimulation();
  }

  // =========================================================================
  // 9. MODERN ARDUINO-ESP32 v3.x CODE GENERATOR
  // =========================================================================
  function getArduinoSnippet() {
    if (state.activeTab === "logic") {
      const L = state.logic;
      if (L.fault === "floating") {
        return `// Classic ESP32 Pushbutton Trap: GPIO 4 vs Input-Only GPIO 34–39
const int BTN_OK_PIN   = 4;  // Has internal ~45 kOhm pull-up MOSFET
const int BTN_TRAP_PIN = 34; // Input-only (34,35,36,39): NO internal pull-up!

void setup() {
  Serial.begin(115200);
  pinMode(BTN_OK_PIN, INPUT_PULLUP); // Works cleanly on GPIO 4
  pinMode(BTN_TRAP_PIN, INPUT);      // ${L.extPullup10k ? "FIXED: External 10 kOhm resistor wired to 3.3V!" : "TRAP: INPUT_PULLUP has NO hardware effect on GPIO 34!"}
}

void loop() {
  Serial.printf("GPIO4: %d | GPIO34: %d\\n", digitalRead(BTN_OK_PIN), digitalRead(BTN_TRAP_PIN));
  delay(50);
}`;
      }
      if (L.fault === "overvoltage") {
        return `// Interfacing a 5.0V Sensor Output to a 3.3V Classic ESP32 GPIO
// ${L.dividerFix ? "SAFEIRING: Sensor -> 10kOhm -> GPIO 4 -> 20kOhm -> GND (3.33V max)" : "WARNING: Direct 5.0V exceeds 3.60V Abs Max! Add 10kOhm + 20kOhm divider!"}
const int SENSOR_PIN = 4;

void setup() {
  Serial.begin(115200);
  pinMode(SENSOR_PIN, INPUT);
}

void loop() {
  int state = digitalRead(SENSOR_PIN); // HIGH >= 2.48V, LOW <= 0.83V
  Serial.println(state);
  delay(50);
}`;
      }
      return `// Classic ESP32 Digital Input (3.3V CMOS: V_IL <= 0.825V, V_IH >= 2.475V)
const int INPUT_PIN = 4;

void setup() {
  Serial.begin(115200);
  pinMode(INPUT_PIN, INPUT); // Drive cleanly to 0V or 3.3V (avoid 1.65V crowbar zone!)
}

void loop() {
  int val = digitalRead(INPUT_PIN);
  Serial.println(val);
  delay(50);
}`;
    }

    if (state.activeTab === "pwm") {
      const p = state.pwm;
      const m = computeLedcMetrics();
      if (p.loadMode === "servo") {
        return `// Classic ESP32 50 Hz Hobby Servo via LEDC (Arduino-ESP32 Core v3.x)
// ${p.servoBrownout ? "FAULT: Never power servo V+ from ESP32 3.3V! Use External 5V + Shared GND!" : "POWER: Servo V+ -> External 5V Supply, Servo GND -> ESP32 GND"}
const int SERVO_PIN = 18;

void setup() {
  ledcAttach(SERVO_PIN, ${Math.round(m.fActual)}, ${p.resolution}); // 50 Hz, ${p.resolution}-bit (${m.maxTicks} ticks)
  ledcWrite(SERVO_PIN, ${m.dutyTicks}); // t_ON = ${m.tOnMs.toFixed(2)} ms -> ~${m.servoAngleDeg.toFixed(0)} deg
}

void loop() {}`;
      }
      return `// Classic ESP32 LEDC PWM (Arduino-ESP32 Core v3.x — 80 MHz APB_CLK)
const int PWM_PIN  = 18;
const int PWM_FREQ = ${Math.round(m.fActual)}; // Max @ ${p.resolution}-bit = ${Math.floor(m.fMax)} Hz
const int PWM_RES  = ${p.resolution}; // 2^${p.resolution} = ${m.maxTicks} ticks (write ${m.maxTicks} for true 100%)

void setup() {
  ledcAttach(PWM_PIN, PWM_FREQ, PWM_RES);
  ledcWrite(PWM_PIN, ${m.dutyTicks}); // ${m.dutyTicks}/${m.maxTicks} = ${(m.dutyFrac * 100).toFixed(2)}% (V_avg = ${m.vAvg.toFixed(2)} V)
}

void loop() {}`;
    }

    const A = state.adc;
    const att = ATTEN_TABLE[A.atten] || ATTEN_TABLE["11db"];
    const resHw = clamp(A.resolution, 9, 12);
    const pin = A.adc2WifiFault ? 4 : 34;
    return `// Classic ESP32 SAR ADC (Arduino-ESP32 Core v3.x)
// ${A.adc2WifiFault ? "BUG: GPIO 4 is on ADC2 — fails with ESP_ERR_TIMEOUT when Wi-Fi is active!" : "SAFE: GPIO 34 is on ADC1 — works reliably alongside Wi-Fi!"}
const int ANALOG_PIN = ${pin};

void setup() {
  Serial.begin(115200);
  analogReadResolution(${resHw}); // Hardware supports 9..12 bits (${1 << resHw} levels)
  analogSetPinAttenuation(ANALOG_PIN, ${att.codeConst}); // Range: ${att.label}
}

void loop() {
  int raw = analogRead(ANALOG_PIN);                // Uniform floor code 0..${(1 << resHw) - 1}
  uint32_t mv = analogReadMilliVolts(ANALOG_PIN);  // eFuse calibrated mV
  Serial.printf("Raw: %d | Calibrated: %lu mV\\n", raw, mv);
  delay(${Math.max(2, Math.round(1000 / A.sampleRate))});
}`;
  }

  // =========================================================================
  // 10. THEME, ACCESSIBLE TABS, DEMAND-DRIVEN rAF & POINTER/KEYBOARD CURSOR
  // =========================================================================
  function applyTheme(dark, persist) {
    state.scopeDark = !!dark;
    document.documentElement.setAttribute("data-theme", state.scopeDark ? "dark" : "light");
    if (persist) {
      try {
        localStorage.setItem("esp32-v3-theme", state.scopeDark ? "dark" : "light");
      } catch (e) {}
    }
    updateToolbarUi();
    renderMainFigure();
    drawHardwareCanvasOnly();
  }

  function syncTabUi() {
    const panel = document.getElementById("figureMainPanel");
    document.querySelectorAll(".fig-tab").forEach((el) => {
      const isAct = el.getAttribute("data-tab") === state.activeTab;
      el.classList.toggle("active", isAct);
      el.setAttribute("aria-selected", isAct ? "true" : "false");
      el.setAttribute("tabindex", isAct ? "0" : "-1");
      if (isAct && panel && el.id) {
        panel.setAttribute("aria-labelledby", el.id);
      }
    });
    const wrap = document.getElementById("figureCanvasWrap");
    if (wrap) {
      wrap.setAttribute("data-mobile-rows", state.activeTab === "logic" ? "2" : "3");
    }
    document.querySelectorAll(".matlab-titlebar-links a[data-nav-tab]").forEach((link) => {
      const isAct = link.getAttribute("data-nav-tab") === state.activeTab;
      link.classList.toggle("active-file", isAct);
      if (isAct) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });
    const pageTitles = {
      logic: "ESP32 Analog, PWM & ADC Engineering Workbench",
      pwm: "ESP32 PWM (LEDC) Lab — Engineering Workbench",
      adc: "ESP32 SAR ADC Lab — Engineering Workbench"
    };
    document.title = pageTitles[state.activeTab] || pageTitles.logic;
    const titles = {
      logic: "Figure 1 - Analog vs. Digital & ESP32 3.3V CMOS Logic",
      pwm: "Figure 2 - ESP32 PWM (LEDC), Honest DSO & Physical Loads",
      adc: "Figure 3 - ESP32 SAR ADC, ±4 LSB Magnifier & Aliasing"
    };
    const dockTitle = document.getElementById("centerDockTitle");
    if (dockTitle) dockTitle.textContent = titles[state.activeTab] || "Figure";
  }

  function updateToolbarUi() {
    const runBtn = document.getElementById("tbRunToggle");
    if (runBtn) {
      runBtn.textContent = state.running ? "Stop Animation" : "Animate Wave";
      runBtn.classList.toggle("active", state.running);
      runBtn.setAttribute("aria-pressed", state.running ? "true" : "false");
    }
    const gridBtn = document.getElementById("tbGrid");
    if (gridBtn) {
      gridBtn.classList.toggle("active", state.showGrid);
      gridBtn.setAttribute("aria-pressed", state.showGrid ? "true" : "false");
    }
    const scopeBtn = document.getElementById("tbScope");
    if (scopeBtn) {
      scopeBtn.classList.toggle("active", state.scopeDark);
      scopeBtn.setAttribute("aria-pressed", state.scopeDark ? "true" : "false");
    }
  }

  function computeNeedsRaf() {
    const animWave =
      state.running &&
      ((state.activeTab === "logic" && (state.logic.waveform !== "dc" || state.logic.fault !== "normal")) ||
        (state.activeTab === "adc" && state.adc.waveform === "sine"));

    let ledBlink = false;
    if (state.activeTab === "pwm" && state.pwm.loadMode === "led" && !prefersReducedMotion()) {
      const m = computeLedcMetrics();
      ledBlink = m.fActual < 65 && m.dutyFrac > 0 && m.dutyFrac < 1;
    }
    return { animWave, ledBlink, any: animWave || ledBlink };
  }

  function syncAnimationLoop() {
    const need = computeNeedsRaf();
    if (need.any && !rafId) {
      state.lastFrameTs = 0;
      rafId = requestAnimationFrame(animationTick);
    } else if (!need.any && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      state.lastFrameTs = 0;
    }
  }

  function animationTick(ts) {
    const need = computeNeedsRaf();
    if (!need.any) {
      rafId = 0;
      state.lastFrameTs = 0;
      return;
    }
    if (!state.lastFrameTs) state.lastFrameTs = ts;
    const dt = Math.min(0.05, (ts - state.lastFrameTs) / 1000);
    state.lastFrameTs = ts;

    if (need.ledBlink) {
      state.ledSimTime += dt;
      drawHardwareCanvasOnly();
    }
    if (need.animWave) {
      state.simTime += dt;
      renderMainFigure();
      drawHardwareCanvasOnly();
      updateHardwareReadoutDom();
    }
    rafId = requestAnimationFrame(animationTick);
  }

  function refreshSimulation() {
    updateToolbarUi();
    syncControlsInPlace();
    renderMainFigure();
    drawHardwareCanvasOnly();
    updateHardwareReadoutDom();
    updateTakeawayText();
    syncAnimationLoop();
  }

  function openCodeModal() {
    const modal = document.getElementById("codeModal");
    const pre = document.getElementById("modalCodePre");
    if (!modal || !pre) return;
    pre.textContent = getArduinoSnippet();
    modal.hidden = false;
    modal.classList.add("open");
    const closeBtn = document.getElementById("btnCloseModal");
    if (closeBtn) closeBtn.focus();
  }

  function closeCodeModal() {
    const modal = document.getElementById("codeModal");
    if (!modal || !modal.classList.contains("open")) return;
    modal.classList.remove("open");
    modal.hidden = true;
    const trigger = document.getElementById("tbArduinoCode");
    if (trigger) trigger.focus();
  }

  function init() {
    // Sync theme on load + OS prefers-color-scheme listener
    applyTheme(document.documentElement.getAttribute("data-theme") === "dark", false);
    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const onScheme = (e) => {
        try {
          if (!localStorage.getItem("esp32-v3-theme")) applyTheme(e.matches, false);
        } catch (err) {}
      };
      if (mq.addEventListener) mq.addEventListener("change", onScheme);
    }

    // Accessible Tabs + ArrowLeft/ArrowRight roving focus
    const tabs = Array.from(document.querySelectorAll(".fig-tab"));
    const activateTab = (tabEl, moveFocus) => {
      const next = tabEl.getAttribute("data-tab");
      if (!next) return;
      state.activeTab = next;
      state.cursorPos = null;
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", next);
        window.history.replaceState(null, "", url.toString());
      } catch (e) {}
      syncTabUi();
      refreshSimulation();
      if (moveFocus) tabEl.focus({ preventScroll: true });
    };

    document.querySelectorAll(".matlab-titlebar-links a[data-nav-tab]").forEach((link) => {
      link.addEventListener("click", (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const targetTab = link.getAttribute("data-nav-tab");
        const tabBtn = tabs.find((t) => t.getAttribute("data-tab") === targetTab);
        if (tabBtn) {
          e.preventDefault();
          activateTab(tabBtn, false);
        }
      });
    });

    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", () => activateTab(tab, false));
      tab.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
          e.preventDefault();
          let nextIdx = idx;
          if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
          else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === "Home") nextIdx = 0;
          else if (e.key === "End") nextIdx = tabs.length - 1;
          activateTab(tabs[nextIdx], true);
        }
      });
    });

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    bind("tbRunToggle", () => { state.running = !state.running; refreshSimulation(); });
    bind("tbGrid", () => { state.showGrid = !state.showGrid; refreshSimulation(); });
    bind("tbScope", () => applyTheme(!state.scopeDark, true));
    bind("tbResetLabels", () => { state.labelOffsets = {}; refreshSimulation(); });
    bind("tbArduinoCode", openCodeModal);

    const copyBtn = document.getElementById("btnCopyCode");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(getArduinoSnippet()).then(() => {
            copyBtn.textContent = "Copied!";
            setTimeout(() => { copyBtn.textContent = "Copy Code"; }, 1200);
          });
        }
      });
    }

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", closeCodeModal);
    });
    const modal = document.getElementById("codeModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeCodeModal();
      });
    }
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal && modal.classList.contains("open")) {
        e.preventDefault();
        closeCodeModal();
      }
    });

    // Pointer Events + Keyboard Arrow Cursor on #mainFigureCanvas
    const canvas = document.getElementById("mainFigureCanvas");
    if (canvas) {
      const getLocalPos = (e) => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };

      canvas.addEventListener("pointerdown", (e) => {
        const pos = getLocalPos(e);
        const hit = hitTestLabel(pos.x, pos.y);
        if (hit) {
          const curOff = state.labelOffsets[hit.id] || { dx: 0, dy: 0 };
          state.draggingLabel = {
            id: hit.id,
            pointerId: e.pointerId,
            startX: pos.x,
            startY: pos.y,
            origDx: curOff.dx,
            origDy: curOff.dy
          };
          state.hoveredLabelId = hit.id;
          state.cursorPos = null;
          canvas.style.cursor = "grabbing";
          if (canvas.setPointerCapture) {
            try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
          }
        } else {
          state.cursorPos = pos;
        }
        renderMainFigure();
      });

      canvas.addEventListener("pointermove", (e) => {
        const pos = getLocalPos(e);
        if (state.draggingLabel) {
          const d = state.draggingLabel;
          state.labelOffsets[d.id] = {
            dx: d.origDx + (pos.x - d.startX),
            dy: d.origDy + (pos.y - d.startY)
          };
          canvas.style.cursor = "grabbing";
          const ro = document.getElementById("cursorReadout");
          if (ro) ro.textContent = "Moving callout (release pointer to place)";
          renderMainFigure();
          return;
        }

        const hit = hitTestLabel(pos.x, pos.y);
        state.hoveredLabelId = hit ? hit.id : null;
        if (hit) {
          canvas.style.cursor = "move";
          state.cursorPos = null;
          const ro = document.getElementById("cursorReadout");
          if (ro) ro.textContent = "Drag callout to reposition";
        } else {
          canvas.style.cursor = "crosshair";
          state.cursorPos = pos;
        }
        renderMainFigure();
      });

      const endPointer = (e) => {
        if (state.draggingLabel) {
          if (canvas.releasePointerCapture && e && e.pointerId !== undefined) {
            try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
          }
          state.draggingLabel = null;
          canvas.style.cursor = state.hoveredLabelId ? "move" : "crosshair";
          renderMainFigure();
        }
      };

      canvas.addEventListener("pointerup", endPointer);
      canvas.addEventListener("pointercancel", endPointer);
      canvas.addEventListener("pointerleave", () => {
        if (!state.draggingLabel) {
          state.hoveredLabelId = null;
          state.cursorPos = null;
          canvas.style.cursor = "crosshair";
          renderMainFigure();
        }
      });

      canvas.addEventListener("keydown", (e) => {
        if (!activeSubplots.length) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          let sp = activeSubplots[0];
          if (state.cursorPos) {
            const found = activeSubplots.find(
              (s) =>
                state.cursorPos.x >= s.ax.x &&
                state.cursorPos.x <= s.ax.x + s.ax.w &&
                state.cursorPos.y >= s.ax.y &&
                state.cursorPos.y <= s.ax.y + s.ax.h
            );
            if (found) sp = found;
          }
          const curX = state.cursorPos ? state.cursorPos.x : sp.ax.x + sp.ax.w / 2;
          const stepPx = Math.max(2, sp.ax.w / (e.shiftKey ? 16 : 80));
          const dir = e.key === "ArrowRight" ? 1 : -1;
          const nextX = clamp(curX + dir * stepPx, sp.ax.x + 1, sp.ax.x + sp.ax.w - 1);
          state.cursorPos = { x: nextX, y: sp.ax.y + sp.ax.h / 2, xOnly: true };
          renderMainFigure();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          if (activeSubplots.length > 1) {
            e.preventDefault();
            let idx = 0;
            if (state.cursorPos) {
              const foundIdx = activeSubplots.findIndex(
                (s) =>
                  state.cursorPos.x >= s.ax.x &&
                  state.cursorPos.x <= s.ax.x + s.ax.w &&
                  state.cursorPos.y >= s.ax.y &&
                  state.cursorPos.y <= s.ax.y + s.ax.h
              );
              if (foundIdx >= 0) idx = foundIdx;
            }
            const nextIdx =
              e.key === "ArrowDown"
                ? (idx + 1) % activeSubplots.length
                : (idx - 1 + activeSubplots.length) % activeSubplots.length;
            const nextSp = activeSubplots[nextIdx];
            state.cursorPos = { x: nextSp.ax.x + nextSp.ax.w / 2, y: nextSp.ax.y + nextSp.ax.h / 2, xOnly: true };
            renderMainFigure();
          }
        } else if (e.key === "Escape" && state.cursorPos) {
          state.cursorPos = null;
          renderMainFigure();
        }
      });
    }

    const wrap = document.getElementById("figureCanvasWrap");
    if (wrap && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        renderMainFigure();
        drawHardwareCanvasOnly();
      }).observe(wrap);
    } else {
      window.addEventListener("resize", () => {
        renderMainFigure();
        drawHardwareCanvasOnly();
      });
    }

    syncTabUi();
    buildTabDom(state.activeTab);
    refreshSimulation();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
