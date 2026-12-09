// Hand-authored welcome animation for the shared startup splash. Keep the fixed copy in sync with startupSplash.ts.
export const startupSplashScript = `/* 研伴启动动画：霓虹手写欢迎语。 */
(function () {
  "use strict";

  var shell = document.getElementById("boot-shell");
  var canvas = shell.querySelector(".startup-ink");
  var subtitle = shell.querySelector(".startup-subtitle");
  var status = shell.querySelector(".startup-status");
  var skip = shell.querySelector(".startup-skip");
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext("2d");
  var ink = document.createElement("canvas");
  var ictx = ink.getContext("2d");
  var color = document.createElement("canvas");
  var cctx = color.getContext("2d");
  var arcInk = document.createElement("canvas");
  var actx = arcInk.getContext("2d");
  var arcColor = document.createElement("canvas");
  var acctx = arcColor.getContext("2d");

  var PALETTE = ["#ff9ec7", "#ffb98f", "#ffe6a6", "#a9e7cf", "#9ed9ea", "#c9b8ea"];
  var WRITE_START = 180;
  var WRITE_MS = 1800;
  var HOLD_MS = 520;
  var FINALE_MS = 900;

  // 每个字 100x100 的笔迹中线；按真实笔顺排列。
  var GLYPHS = [
    [
      [[10, 29], [25, 26], [32, 31], [26, 50], [13, 73]],
      [[24, 47], [33, 62], [45, 80]],
      [[58, 16], [53, 26], [46, 40]],
      [[50, 37], [70, 36], [85, 37], [85, 43], [80, 48]],
      [[72, 48], [66, 58], [57, 71]],
      [[64, 61], [75, 74], [87, 85]]
    ],
    [
      [[36, 13], [28, 24], [19, 34]],
      [[30, 20], [29, 42], [34, 50], [42, 53]],
      [[50, 22], [70, 23], [71, 45], [66, 52]],
      [[56, 28], [56, 48], [57, 51]],
      [[16, 56], [19, 62]],
      [[10, 68], [28, 66], [20, 76], [30, 84], [24, 88]],
      [[30, 82], [55, 86], [88, 92]]
    ],
    [
      [[20, 10], [18, 40], [19, 88]],
      [[20, 10], [50, 10], [82, 12], [81, 50], [82, 90]],
      [[36, 30], [35, 58], [36, 74]],
      [[36, 30], [64, 31], [64, 55], [63, 74]],
      [[36, 74], [63, 74]],
      [[18, 90], [82, 90]]
    ],
    [
      [[26, 22], [50, 22], [74, 22]],
      [[46, 10], [40, 18]],
      [[56, 10], [62, 16], [70, 22]],
      [[12, 42], [50, 42], [88, 42]],
      [[50, 42], [50, 92]],
      [[44, 54], [36, 68], [24, 84]],
      [[56, 54], [68, 72], [84, 92]]
    ]
  ];

  var layout = null;
  var strokes = [];
  var timeline = null;
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var startedAt = 0;
  var skippedAt = 0;
  var frame = 0;
  var lastPaint = 0;
  var trail = [];

  function clamp01(value) {
    return value < 0 ? 0 : value > 1 ? 1 : value;
  }
  function smoothstep(edge0, edge1, value) {
    var t = clamp01((value - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }
  function easeInOutSine(t) {
    return -(Math.cos(Math.PI * t) - 1) / 2;
  }
  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }
  function easeOutQuart(t) {
    return 1 - Math.pow(1 - t, 4);
  }
  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  }

  function measure() {
    var width = Math.max(240, window.innerWidth || 440);
    var height = Math.max(160, window.innerHeight || 270);
    var dpr = Math.min(2.5, window.devicePixelRatio || 1);
    [canvas, ink, color, arcInk, arcColor].forEach(function (node) {
      node.width = Math.round(width * dpr);
      node.height = Math.round(height * dpr);
    });
    [ctx, ictx, cctx, actx, acctx].forEach(function (context) {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    });
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    var size = Math.min(width * 0.155, height * 0.27, 190);
    var gap = size * 0.18;
    var total = size * GLYPHS.length + gap * (GLYPHS.length - 1);
    layout = {
      width: width,
      height: height,
      size: size,
      gap: gap,
      x0: (width - total) / 2,
      top: height * 0.285,
      lastEnd: null
    };
    strokes = [];
    GLYPHS.forEach(function (glyph, glyphIndex) {
      var originX = layout.x0 + glyphIndex * (size + gap);
      var originY = layout.top;
      glyph.forEach(function (raw, strokeIndex) {
        var control = raw.map(function (pair) {
          return [originX + (pair[0] / 100) * size, originY + (pair[1] / 100) * size];
        });
        var points = [];
        for (var i = 0; i < control.length - 1; i++) {
          var p0 = control[Math.max(0, i - 1)];
          var p1 = control[i];
          var p2 = control[i + 1];
          var p3 = control[Math.min(control.length - 1, i + 2)];
          var steps = Math.max(5, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2));
          for (var s = 0; s < steps; s++) {
            points.push(catmullRom(p0, p1, p2, p3, s / steps));
          }
        }
        points.push(control[control.length - 1]);
        var cumulative = [0];
        var length = 0;
        for (var j = 1; j < points.length; j++) {
          length += Math.hypot(points[j][0] - points[j - 1][0], points[j][1] - points[j - 1][1]);
          cumulative.push(length);
        }
        strokes.push({
          glyph: glyphIndex,
          index: strokeIndex,
          points: points,
          cumulative: cumulative,
          length: length
        });
        layout.lastEnd = points[points.length - 1];
      });
    });
    var weights = strokes.map(function (stroke, index) {
      var trailingGap = index < strokes.length - 1 && strokes[index + 1].glyph !== stroke.glyph ? 26 : 0;
      return Math.max(10, stroke.length) + trailingGap;
    });
    var weightTotal = weights.reduce(function (a, b) { return a + b; }, 0);
    var cursor = WRITE_START;
    timeline = strokes.map(function (stroke, index) {
      var duration = Math.max(32, (weights[index] / weightTotal) * WRITE_MS);
      var entry = { start: cursor, duration: duration, end: cursor + duration };
      cursor += duration;
      return entry;
    });
    layout.writeEnd = cursor;
    layout.finaleStart = cursor + HOLD_MS;
    layout.end = layout.finaleStart + FINALE_MS;
  }

  function strokePartial(stroke, progress) {
    var target = stroke.length * progress;
    var drawn = [];
    var i = 1;
    while (i < stroke.points.length && stroke.cumulative[i] <= target) {
      drawn.push([stroke.points[i - 1], stroke.points[i], stroke.cumulative[i - 1] / stroke.length]);
      i++;
    }
    if (i < stroke.points.length) {
      var segmentStart = stroke.cumulative[i - 1];
      var segmentLength = stroke.cumulative[i] - segmentStart;
      var local = segmentLength === 0 ? 0 : (target - segmentStart) / segmentLength;
      var from = stroke.points[i - 1];
      var to = stroke.points[i];
      drawn.push([from, [from[0] + (to[0] - from[0]) * local, from[1] + (to[1] - from[1]) * local], segmentStart / stroke.length]);
    }
    return drawn;
  }

  function drawStroke(context, stroke, progress, baseWidth, alpha) {
    if (progress <= 0) return;
    var segments = strokePartial(stroke, progress);
    context.save();
    context.strokeStyle = "rgba(255,255,255," + alpha + ")";
    context.lineCap = "round";
    context.lineJoin = "round";
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      var local = clamp01(seg[2] + (stroke.length ? 0 : 0));
      var taper = 0.64 + 0.36 * Math.sin(Math.PI * clamp01(local * 0.92 + 0.04));
      context.lineWidth = baseWidth * taper;
      context.beginPath();
      context.moveTo(seg[0][0], seg[0][1]);
      context.lineTo(seg[1][0], seg[1][1]);
      context.stroke();
    }
    context.restore();
  }

  function pointAtLength(stroke, target) {
    var clamped = Math.max(0, Math.min(stroke.length, target));
    var i = 1;
    while (i < stroke.points.length && stroke.cumulative[i] <= clamped) i++;
    if (i >= stroke.points.length) return stroke.points[stroke.points.length - 1];
    var from = stroke.points[i - 1];
    var to = stroke.points[i];
    var segmentStart = stroke.cumulative[i - 1];
    var segmentLength = stroke.cumulative[i] - segmentStart;
    var local = segmentLength === 0 ? 0 : (clamped - segmentStart) / segmentLength;
    return [from[0] + (to[0] - from[0]) * local, from[1] + (to[1] - from[1]) * local];
  }

  function currentBrushPosition(time) {
    var active = -1;
    for (var i = 0; i < timeline.length; i++) {
      if (time >= timeline[i].start) active = i;
      else break;
    }
    if (active < 0) return null;
    var entry = timeline[active];
    var progress = clamp01((time - entry.start) / entry.duration);
    return pointAtLength(strokes[active], strokes[active].length * easeInOutSine(progress));
  }

  function makeGradient(context, left, right, time) {
    var shift = Math.sin(time * 0.00055) * 34;
    var gradient = context.createLinearGradient(left - 70 + shift, 0, right + 70 + shift, 0);
    var stops = PALETTE.concat(PALETTE, PALETTE);
    for (var i = 0; i < stops.length; i++) {
      gradient.addColorStop(i / (stops.length - 1), stops[i]);
    }
    return gradient;
  }

  function paintColored(source, target, context, left, right, time) {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, target.width, target.height);
    context.restore();
    context.save();
    context.fillStyle = makeGradient(context, left, right, time);
    context.fillRect(0, 0, layout.width, layout.height);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(source, 0, 0, layout.width, layout.height);
    context.restore();
  }

  function drawBrushTrail(time, brush) {
    if (!brush) return;
    // 用当前笔尖坐标附近的一小段扫过的轨迹做柔光拖尾。
    trail.push({ x: brush[0], y: brush[1], at: time });
    while (trail.length && time - trail[0].at > 230) trail.shift();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < trail.length; i++) {
      var item = trail[i];
      var age = clamp01((time - item.at) / 230);
      var alpha = (1 - age) * 0.16;
      if (alpha <= 0.005) continue;
      var radius = 9 + age * 13;
      var colorIndex = Math.floor(((item.x / Math.max(1, layout.width)) * 1.4 + time * 0.0001) * PALETTE.length) % PALETTE.length;
      var grad = ctx.createRadialGradient(item.x, item.y, 0, item.x, item.y, radius);
      grad.addColorStop(0, PALETTE[colorIndex]);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(item.x, item.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawBrush(brush, time, strength) {
    if (!brush) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    var colorIndex = Math.floor(((brush[0] / Math.max(1, layout.width)) * 1.2 + time * 0.0002) * PALETTE.length) % PALETTE.length;
    var halo = ctx.createRadialGradient(brush[0], brush[1], 0, brush[0], brush[1], 16 * strength);
    halo.addColorStop(0, "rgba(255,255,255,0.75)");
    halo.addColorStop(0.2, PALETTE[colorIndex]);
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.55 * strength;
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(brush[0], brush[1], 16 * strength, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(brush[0], brush[1], 1.9 * strength, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function buildArc() {
    var width = layout.width;
    var height = layout.height;
    var start = layout.lastEnd || [width * 0.82, height * 0.5];
    var curves = [
      [start, [width * 1.06, height * 0.62], [width * 0.98, height * 0.99], [width * 0.62, height * 0.99]],
      [[width * 0.62, height * 0.99], [width * 0.37, height * 0.99], [width * 0.28, height * 0.74], [width * 0.50, height * 0.72]]
    ];
    var points = [];
    curves.forEach(function (curve) {
      var p0 = curve[0], p1 = curve[1], p2 = curve[2], p3 = curve[3];
      var steps = 56;
      for (var i = 0; i < steps; i++) {
        var t = i / steps;
        var mt = 1 - t;
        var x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
        var y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
        points.push([x, y]);
      }
    });
    points.push(curves[1][3]);
    var cumulative = [0];
    var length = 0;
    for (var i = 1; i < points.length; i++) {
      length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      cumulative.push(length);
    }
    return { points: points, cumulative: cumulative, length: length };
  }

  var arc = null;

  function renderAt(time) {
    if (!layout) measure();
    if (!arc) arc = buildArc();
    var width = layout.width, height = layout.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);

    var finaleStart = layout.finaleStart;
    var skipStart = skippedAt ? skippedAt : Infinity;
    var introTime = Math.min(time, skipStart);
    var skipFade = skippedAt ? smoothstep(skipStart, skipStart + 300, time) : 0;
    var textAlpha = (1 - skipFade) * (time >= finaleStart ? 1 - smoothstep(finaleStart, finaleStart + 380, time) : 1);
    var copyOut = time >= finaleStart ? smoothstep(finaleStart + 40, finaleStart + 380, time) : 0;
    var subtitleOpacity = smoothstep(620, 1250, introTime) * (1 - copyOut) * (1 - skipFade);
    var statusOpacity = smoothstep(1350, 2050, introTime) * (1 - copyOut);
    if (time >= layout.end) statusOpacity = Math.max(statusOpacity, smoothstep(layout.end, layout.end + 320, time));
    if (skippedAt) statusOpacity = Math.max(statusOpacity, smoothstep(skipStart, skipStart + 260, time));
    subtitle.style.opacity = String(subtitleOpacity);
    status.style.opacity = String(statusOpacity);
    var skipVisible = !skippedAt && time >= 1100 ? smoothstep(1100, 1550, time) * (1 - copyOut) : 0;
    skip.style.opacity = String(skipVisible);
    skip.style.pointerEvents = skipVisible > 0.4 ? "auto" : "none";

    if (textAlpha <= 0.001 && time < finaleStart) {
      // 跳过或结束时只保留状态文字。
      return;
    }

    ictx.clearRect(0, 0, width, height);
    var brush = null;
    var brushStrength = 1;
    if (time < layout.writeEnd + 30) {
      for (var i = 0; i < timeline.length; i++) {
        var entry = timeline[i];
        if (time < entry.start) break;
        var progress = clamp01((time - entry.start) / entry.duration);
        drawStroke(ictx, strokes[i], easeInOutSine(progress), 3.35, 1);
      }
      brush = currentBrushPosition(time);
      if (!brush && time < timeline[0].start) {
        brush = strokes[0].points[0];
        brushStrength = smoothstep(0, Math.max(1, timeline[0].start), time);
      }
    } else {
      for (var j = 0; j < strokes.length; j++) drawStroke(ictx, strokes[j], 1, 3.35, 1);
      if (time < finaleStart) {
        brush = layout.lastEnd;
        brushStrength = 0.82 + 0.18 * Math.sin((time - layout.writeEnd) * 0.0045);
      }
    }

    if (textAlpha > 0.001) {
      paintColored(ink, color, cctx, layout.x0, layout.x0 + layout.size * 4 + layout.gap * 3, time);
      ctx.save();
      ctx.globalAlpha = textAlpha;
      var breathe = 0.8 + 0.2 * Math.sin((time - layout.writeEnd) * 0.0045);
      if (time < layout.writeEnd) breathe = 0.9;
      ctx.filter = "blur(22px)";
      ctx.globalAlpha = 0.28 * textAlpha * breathe;
      ctx.drawImage(color, 0, 0, width, height);
      ctx.filter = "blur(9px)";
      ctx.globalAlpha = 0.62 * textAlpha * breathe;
      ctx.drawImage(color, 0, 0, width, height);
      ctx.filter = "none";
      ctx.globalAlpha = textAlpha;
      ctx.drawImage(color, 0, 0, width, height);
      ctx.restore();
    }

    if (time >= finaleStart) {
      var finaleTime = time - finaleStart;
      var arcProgress = easeOutCubic(clamp01(finaleTime / 480));
      var arcAlpha = 1 - smoothstep(700, 980, finaleTime);
      var converge = smoothstep(460, 980, finaleTime);
      actx.clearRect(0, 0, width, height);
      drawStroke(actx, arc, arcProgress, 3.1, 1);
      paintColored(arcInk, arcColor, acctx, 0, width, time + 500);
      var convergeX = width * 0.5, convergeY = height * 0.72;
      ctx.save();
      ctx.globalAlpha = arcAlpha;
      ctx.translate(convergeX, convergeY);
      ctx.scale(1 - converge * 0.78, 1 - converge * 0.78);
      ctx.translate(-convergeX, -convergeY);
      ctx.filter = "blur(16px)";
      ctx.globalAlpha = 0.35 * arcAlpha;
      ctx.drawImage(arcColor, 0, 0, width, height);
      ctx.filter = "blur(6px)";
      ctx.globalAlpha = 0.7 * arcAlpha;
      ctx.drawImage(arcColor, 0, 0, width, height);
      ctx.filter = "none";
      ctx.globalAlpha = arcAlpha;
      ctx.drawImage(arcColor, 0, 0, width, height);
      ctx.restore();
      if (arcProgress < 1) {
        brush = pointAtLength(arc, arc.length * arcProgress);
        brushStrength = 1;
      } else if (finaleTime > 480) {
        brush = [convergeX, convergeY];
        brushStrength = Math.max(0, 1 - converge);
      }
    }

    if (reduced) brush = null;
    if (brush) {
      drawBrushTrail(time, brush);
      drawBrush(brush, time, brushStrength);
    }
  }

  function loop(now) {
    if (!startedAt) startedAt = now;
    if (now - lastPaint >= 15) {
      lastPaint = now;
      renderAt(now - startedAt);
    }
    if (now - startedAt < layout.end + 420 && !reduced) frame = requestAnimationFrame(loop);
  }

  function skipIntro() {
    if (reduced || skippedAt) return;
    skippedAt = performance.now() - startedAt;
    hideSkip();
  }
  function hideSkip() { skip.style.pointerEvents = "none"; }

  skip.addEventListener("click", skipIntro);
  window.addEventListener("keydown", function (event) {
    if (event.key === "Escape") skipIntro();
  });
  window.addEventListener("resize", function () { measure(); arc = buildArc(); if (reduced) renderAt(layout.writeEnd + 100); });

  shell.classList.add("startup-canvas-ready");

  if (reduced) {
    shell.classList.add("startup-reduced");
    measure();
    arc = buildArc();
    renderAt(layout.writeEnd + 100);
    subtitle.style.opacity = "1";
    status.style.opacity = "1";
    skip.style.opacity = "1";
  } else {
    requestAnimationFrame(loop);
  }

})();
`;
