/* The Tech Brief with Alfie — podcast experiment (one story).
   Reuses the main Alfie rig (body/head layers, canvas visor face, thrusters, stars, audio-RMS mouth) but drives him
   around the screen from a deterministic episode timeline keyed to audio.currentTime, so pause and seek just work. */
'use strict';
const $ = (id) => document.getElementById(id);
const el = {
  rig: $('rig'), bot: $('bot'), botFloat: $('botFloat'), botHead: $('botHead'), face: $('face'), thrust: $('thrust'), stars: $('stars'),
  spaceImg: $('spaceImg'), anchor: $('handAnchor'), rigTwin: $('rigTwin'), botTwin: $('botTwin'), floatTwin: $('floatTwin'),
  card: $('card'), beam: $('beam'), beamPoly: $('beamPoly'), caption: $('caption'), play: $('btnPlay'), bar: $('bar'), fill: $('barFill'),
  knob: $('barKnob'), ticks: $('ticks'), tCur: $('tCur'), tTot: $('tTot'), segLabel: $('segLabel'), gate: $('gate'), start: $('btnStart'),
  startLabel: $('startLabel'), player: $('player'),
};
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const lerpK = (rate, dt) => 1 - Math.exp(-rate * dt);
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let cues = null, total = 64, audio = new Audio(), actx = null, analyser = null, adata = null, rmsSeen = 0, ended = false, endWall = 0;
audio.preload = 'auto';
audio.setAttribute('playsinline', '');

// ======================================================================================
// Episode timeline (seconds). Word timings in cues.json: "Morning" 0.87, "Top story" 9.5, "8K" 26.8,
// "Shame" 53.9, "That's your Brief" 58.2, "out!" 63.0.
// ======================================================================================
const T_CARD_IN = 10.3, T_CARD_OUT = 57.95;
const KF = [ // [t, pose, rot(deg), yaw(deg)]
  [0.0, 'offR', -20, 0], [2.3, 'center', 0, 0], [9.0, 'center', 0, 0], [10.7, 'present', 3, -14],
  [53.4, 'present', 3, -14], [54.0, 'present', 0, 0], [57.95, 'present', 0, 0], [59.6, 'center', 0, 0],
  [63.1, 'center', -4, 0], [64.9, 'exit', 24, 0],
];
const HOPS = [0.95, 26.85, 56.3, 63.0];
const SPINS = [60.25];      // after the card is put away ("Go make something brilliant")
const WIGGLES = [55.05, 61.25];
const FACES = [[0, 'happy'], [5.15, 'smug'], [6.6, 'happy'], [9.4, 'surprised'], [10.6, 'neutral'], [26.7, 'surprised'],
  [27.8, 'neutral'], [45.9, 'happy'], [53.8, 'smug'], [57.9, 'happy']];
const SEG_NAMES = { intro: 'Intro', story: 'Top story', joke: 'Aside', outro: 'Sign-off' };

// ---------- Layout ----------
const L = { W: 0, Hs: 0, top: 0, bottom: 0, H: 400, bw: 190, cw: 300, ch: 360, cs: 1, poses: {} };
function layout() {
  const W = innerWidth, Hv = innerHeight;
  const top = document.querySelector('.show').getBoundingClientRect().bottom + 2;
  const bottom = el.player.getBoundingClientRect().top + 8;
  const stageH = Math.max(200, bottom - top);
  const H = Math.min(stageH * 0.84, W * 0.46 * 1085 / 514, 640);
  const bw = H * 514 / 1085;
  Object.assign(L, { W, Hv, top, bottom, stageH, H, bw });
  el.bot.style.setProperty('--botH', H + 'px'); el.botTwin.style.setProperty('--botH', H + 'px');
  // card size: readable on narrow phones, capped on desktop
  const cw = Math.round(clamp(W * 0.58, 226, 380));
  L.cw = cw;
  el.card.style.setProperty('--cw', cw + 'px');
  el.card.style.setProperty('--cfs', clamp(cw / 16.5, 13.5, 17).toFixed(1) + 'px');
  L.ch = el.card.offsetHeight || cw * 1.35;
  // poses = top-left of the bot box
  const hx = 0.905 * bw, hy = 0.6525 * H; // card's left edge sits just right of the helmet, pinched by his fingers
  const cy = top + (stageH - H) / 2;
  const center = { x: (W - bw) / 2, y: cy };
  // presenting: centre the (Alfie + card) group, card's bottom-left corner in his hand
  let px = (W - (hx + cw)) / 2;
  px = Math.max(px, -0.12 * bw);
  if (px + hx + cw > W - 8) px = Math.max(-0.3 * bw, W - 8 - cw - hx);
  // centre the whole group (card above the hand + Alfie + thruster flame) vertically in the stage
  const over = Math.max(0, L.ch - hy);
  let py = top + over + (stageH - (H * 1.04 + over)) / 2;
  const minHandY = top + 6 + L.ch;
  if (py + hy < minHandY) py = Math.min(minHandY - hy, bottom - H * 0.9);
  L.cs = clamp((py + hy - top - 6) / L.ch, 0.72, 1);
  L.poses = { center, present: { x: px, y: py }, offR: { x: W + bw * 0.35, y: top + stageH * 0.62 }, exit: { x: W + bw * 0.5, y: top - H * 1.05 } };
  sizeCanvas(el.face); sizeCanvas(el.thrust); sizeCanvas(el.stars); initStars();
  el.beam.setAttribute('viewBox', `0 0 ${W} ${Hv}`);
}
function sizeCanvas(c) { const r = c.getBoundingClientRect(), d = DPR(); c.width = Math.max(1, Math.round(r.width * d)); c.height = Math.max(1, Math.round(r.height * d)); }

// ---------- Choreography (pure function of episode time) ----------
function basePose(t) {
  if (t <= KF[0][0]) return { ...L.poses[KF[0][1]], rot: KF[0][2], yaw: KF[0][3] };
  for (let i = 0; i < KF.length - 1; i++) {
    const a = KF[i], b = KF[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const k = ease((t - a[0]) / (b[0] - a[0])), A = L.poses[a[1]], B = L.poses[b[1]];
      return { x: lerp(A.x, B.x, k), y: lerp(A.y, B.y, k), rot: lerp(a[2], b[2], k), yaw: lerp(a[3], b[3], k) };
    }
  }
  const z = KF[KF.length - 1];
  return { ...L.poses[z[1]], rot: z[2], yaw: z[3] };
}
function impulses(t) {
  let hop = 0, spin = 0, wig = 0, boost = 0;
  for (const e of HOPS) { const d = t - e; if (d > 0 && d < 1.8) { hop += -Math.exp(-3 * d) * Math.sin(Math.PI * 2 * 1.25 * d); boost += Math.exp(-3 * d); } }
  for (const e of SPINS) { const d = (t - e) / 1.15; if (d > 0 && d < 1) { spin += 360 * ease(d); boost += 1; } }
  for (const e of WIGGLES) { const d = t - e; if (d > 0 && d < 2) wig += 9 * Math.exp(-2 * d) * Math.sin(Math.PI * 2 * 2.2 * d); }
  return { hop, spin, wig, boost };
}
function poseAt(t, wall) {
  let p = basePose(t);
  if (ended) { // after the sign-off he flies back in and hangs about
    const k = ease(clamp((wall - endWall) / 2.2, 0, 1)), A = L.poses.exit, B = L.poses.center;
    p = { x: lerp(A.x, B.x, k), y: lerp(A.y, B.y, k), rot: lerp(-18, 0, k), yaw: 0 };
  }
  return p;
}

// ---------- Card pop (spring) ----------
function cardScale(t) {
  if (ended || t < T_CARD_IN) return 0;
  if (t < T_CARD_OUT) { const d = t - T_CARD_IN; return REDUCED ? clamp(d / 0.25, 0, 1) : 1 - Math.exp(-5.5 * d) * Math.cos(Math.PI * 2 * 1.35 * d); }
  const d = (t - T_CARD_OUT) / 0.38; return d >= 1 ? 0 : 1 - d * d * d;
}

// ---------- Stars ----------
let stars = [], shooter = null, nextShoot = 5;
function initStars() {
  const c = el.stars, n = Math.round(clamp(c.width * c.height / (9000 * DPR() * DPR()), 60, 170));
  stars = Array.from({ length: n }, () => { const z = Math.random(); return { x: Math.random(), y: Math.random(), z, r: (0.4 + z * 1.3) * DPR(), a: 0.35 + Math.random() * 0.6, tw: Math.random() * 6.28, ts: 0.6 + Math.random() * 2.2, warm: Math.random() < 0.18 }; });
}
function drawStars(dt, t) {
  const c = el.stars, ctx = c.getContext('2d'), w = c.width, h = c.height;
  ctx.clearRect(0, 0, w, h);
  for (const s of stars) {
    s.x -= dt * (0.002 + s.z * 0.008); s.y += dt * (0.0008 + s.z * 0.002);
    if (s.x < -0.01) s.x += 1.02; if (s.y > 1.01) s.y -= 1.02;
    const a = s.a * (0.65 + 0.35 * Math.sin(t * s.ts + s.tw));
    ctx.fillStyle = s.warm ? `rgba(255,200,150,${a})` : `rgba(200,240,255,${a})`;
    ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
  }
  nextShoot -= dt;
  if (!shooter && nextShoot < 0) { shooter = { x: Math.random() * 0.7 + 0.3, y: Math.random() * 0.35, life: 0 }; nextShoot = 9 + Math.random() * 14; }
  if (shooter) {
    shooter.life += dt; const k = shooter.life / 0.9, x = (shooter.x - k * 0.35) * w, y = (shooter.y + k * 0.18) * h, Ls = 70 * DPR();
    const g = ctx.createLinearGradient(x, y, x + Ls, y - Ls * 0.5);
    g.addColorStop(0, `rgba(220,250,255,${0.8 * (1 - k)})`); g.addColorStop(1, 'rgba(220,250,255,0)');
    ctx.strokeStyle = g; ctx.lineWidth = 1.4 * DPR(); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Ls, y - Ls * 0.5); ctx.stroke();
    if (k >= 1) shooter = null;
  }
}

// ---------- Thrusters ----------
const parts = []; let boost = 0;
function drawThrust(dt, t) {
  const c = el.thrust, ctx = c.getContext('2d'), w = c.width, h = c.height;
  ctx.clearRect(0, 0, w, h);
  const sx = w / (514 * 1.6), sy = h / (1085 * 0.6);
  const noz = [[175 + 154, 1035 - 760], [342 + 154, 1035 - 760]];
  const power = 0.55 + boost * 0.9 + Math.sin(t * 23) * 0.06;
  ctx.globalCompositeOperation = 'lighter';
  for (const [nx, ny] of noz) {
    const x = nx * sx, y = ny * sy, R = (34 + power * 26) * sx;
    const g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, `rgba(170,250,255,${0.55 * power})`); g.addColorStop(0.4, `rgba(40,210,255,${0.22 * power})`); g.addColorStop(1, 'rgba(0,120,255,0)');
    ctx.fillStyle = g; ctx.fillRect(x - R, y - R, R * 2, R * 2);
    const n = REDUCED ? 0 : Math.round(dt * (26 + boost * 80));
    for (let i = 0; i < n; i++) parts.push({ x: nx + (Math.random() - 0.5) * 14, y: ny + Math.random() * 10, vx: (Math.random() - 0.5) * 30,
      vy: 120 + Math.random() * 140 + boost * 170, life: 0, max: 0.5 + Math.random() * 0.5, warm: Math.random() < 0.22, r: 2 + Math.random() * 3 });
  }
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life += dt;
    if (p.life > p.max) { parts.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    const k = 1 - p.life / p.max;
    ctx.fillStyle = p.warm ? `rgba(255,170,90,${0.7 * k})` : `rgba(120,240,255,${0.75 * k})`;
    ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, p.r * k * sx * 1.4 + 0.5, 0, 6.283); ctx.fill();
  }
  if (parts.length > 400) parts.splice(0, parts.length - 400);
  ctx.globalCompositeOperation = 'source-over';
}

// ---------- Face (same design space and drawing as the main app) ----------
const BASE = { eo: 1, es: 1, ex: 0, ey: 0, lid: 0.1, bl: 0, br: 0, bt: 0, smile: 0.35, skew: 0, mo: 0, mw: 1, happy: 0, dots: 0 };
const EXPR = {
  neutral: { lid: 0.12, smile: 0.35 },
  smug: { lid: 0.42, smile: 0.5, skew: 0.65, bl: -0.15, br: 0.75, ex: 0.12 },
  happy: { happy: 1, smile: 1, bl: 0.35, br: 0.35, lid: 0 },
  surprised: { eo: 1.22, es: 1.2, bl: 1, br: 1, mo: 0.55, smile: 0, mw: 0.5, lid: 0 },
};
const face = { P: { ...BASE, ...EXPR.happy }, blink: 0, nextBlink: 2, glance: { x: 0, y: 0 }, nextGlance: 2, level: 0, lvlQ: 0, tilt: 0 };
function exprAt(t) { let e = 'happy'; for (const [s, n] of FACES) if (t >= s) e = n; return ended ? 'happy' : e; }
function speakingAt(t) {
  if (!cues || ended) return false;
  return cues.segments.some((s) => t * 1000 >= s.start - 60 && t * 1000 <= s.end + 80);
}
function faceTargets(dt, t, epT, talking) {
  const T = { ...BASE, ...EXPR[exprAt(epT)] };
  face.nextGlance -= dt;
  if (face.nextGlance < 0) { face.glance = Math.random() < 0.5 ? { x: 0, y: 0 } : { x: (Math.random() - 0.5) * 1.1, y: (Math.random() - 0.5) * 0.6 }; face.nextGlance = 1.8 + Math.random() * 3; }
  T.ex += face.glance.x * (talking ? 0.25 : 0.6); T.ey += face.glance.y * 0.2;
  // presenting the card: glance toward it now and then
  if (cardScale(epT) > 0.5 && Math.sin(t * 0.7) > 0.55) { T.ex += 0.75; T.ey += -0.25; }
  face.nextBlink -= dt;
  if (face.nextBlink < 0) { face.blink = 0.0001; face.nextBlink = 2.2 + Math.random() * 4; }
  if (face.blink > 0) { face.blink += dt / 0.16; if (face.blink >= 1) face.blink = 0; }
  if (talking) { T.mo = Math.max(T.mo * 0.5, face.lvlQ * 0.95); T.mw = 0.85 + face.lvlQ * 0.25; T.lid = Math.min(T.lid, 0.3); if (T.happy) T.happy = 0.55; }
  const P = face.P, k = lerpK(talking ? 20 : 9, dt), km = lerpK(30, dt);
  for (const key in T) P[key] += (T[key] - P[key]) * (key === 'mo' ? km : k);
}
const CY = 'rgb(140,248,255)', GLOW = 'rgba(30,220,255,0.95)';
function drawFace(t) {
  const c = el.face, ctx = c.getContext('2d'), P = face.P, s = c.width / 286;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.shadowColor = GLOW; ctx.shadowBlur = 12 * s; ctx.fillStyle = CY; ctx.strokeStyle = CY; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const bl = face.blink > 0 ? Math.sin(face.blink * Math.PI) : 0, ex = P.ex * 13, ey = P.ey * 11;
  const eyes = [-1, 1].map((sd) => ({ sd, cx: 143 + sd * 57 + ex, cy: 96 + ey }));
  const ry = 25 * P.es * clamp(P.eo, 0, 1.4) * (1 - bl * 0.92), rx = 18 * P.es, solid = clamp(1 - P.happy, 0, 1);
  if (solid > 0.02) {
    ctx.globalAlpha = solid;
    for (const e of eyes) { ctx.beginPath(); ctx.ellipse(e.cx, e.cy, rx, Math.max(2.5, ry), 0, 0, 6.283); ctx.fill(); }
    const lid = clamp(P.lid + bl * 0.1, 0, 0.9);
    if (lid > 0.01) {
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      for (const e of eyes) { const extra = e.sd < 0 ? P.skew * 0.12 : -P.skew * 0.05, yc = e.cy - ry + 2 * ry * clamp(lid + extra, 0, 0.95);
        ctx.save(); ctx.translate(e.cx, yc); ctx.rotate(e.sd * P.bt * -0.25); ctx.fillRect(-rx - 6, -60, rx * 2 + 12, 60); ctx.restore(); }
      ctx.restore(); ctx.lineWidth = 4.5;
      for (const e of eyes) { const extra = e.sd < 0 ? P.skew * 0.12 : -P.skew * 0.05, yc = e.cy - ry + 2 * ry * clamp(lid + extra, 0, 0.95);
        if (lid + extra > 0.08) { ctx.beginPath(); ctx.moveTo(e.cx - rx - 3, yc + e.sd * P.bt * 3); ctx.lineTo(e.cx + rx + 3, yc - e.sd * P.bt * 3); ctx.stroke(); } }
    }
  }
  if (P.happy > 0.02) { ctx.globalAlpha = clamp(P.happy, 0, 1); ctx.lineWidth = 8; for (const e of eyes) { ctx.beginPath(); ctx.arc(e.cx, e.cy + 8, 17, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke(); } }
  ctx.globalAlpha = 1; ctx.lineWidth = 6;
  for (const e of eyes) {
    const raise = e.sd < 0 ? P.bl : P.br, by = e.cy - 42 - raise * 11 + P.happy * 2, inner = e.cx - e.sd * 17, outer = e.cx + e.sd * 17;
    const iy = by - P.bt * 7, oy = by + P.bt * 3 + (e.sd > 0 ? -P.skew * 3 : 0);
    ctx.beginPath(); ctx.moveTo(inner, iy); ctx.quadraticCurveTo(e.cx, Math.min(iy, oy) - 4 - raise * 2, outer, oy); ctx.stroke();
  }
  const cx = 143 + P.skew * 7 + ex * 0.4, cy = 160 + ey * 0.5, w = 30 * P.mw + P.smile * 6, lx = cx - w, rx2 = cx + w;
  const ly = cy - P.smile * 7 + P.skew * 5, ry2 = cy - P.smile * 7 - P.skew * 7, up = cy + P.smile * 9 - P.mo * 4, dn = cy + P.smile * 9 + P.mo * 34 + 1;
  ctx.lineWidth = 6;
  if (P.mo < 0.06) { ctx.beginPath(); ctx.moveTo(lx, ly); ctx.quadraticCurveTo(cx, up + 2, rx2, ry2); ctx.stroke(); }
  else { ctx.beginPath(); ctx.moveTo(lx, ly); ctx.quadraticCurveTo(cx, up, rx2, ry2); ctx.quadraticCurveTo(cx, dn, lx, ly); ctx.closePath();
    ctx.save(); ctx.globalAlpha = 0.32; ctx.fill(); ctx.restore(); ctx.lineWidth = 5; ctx.stroke(); }
  ctx.globalAlpha = 1;
}

// ---------- Audio level (RMS -> mouth), with a word-timing fallback if the analyser stays silent ----------
function sampleLevel(dt, epT, talking) {
  let target = 0;
  if (analyser && !audio.paused) {
    analyser.getFloatTimeDomainData(adata);
    let sum = 0; for (let i = 0; i < adata.length; i++) sum += adata[i] * adata[i];
    const rms = Math.sqrt(sum / adata.length);
    if (rms > 0.004) rmsSeen = performance.now();
    target = clamp((rms - 0.012) * 7.5, 0, 1);
  }
  if (talking && !audio.paused && performance.now() - rmsSeen > 1500 && inWord(epT)) target = 0.45 + 0.4 * Math.abs(Math.sin(epT * 19));
  face.level += (target - face.level) * lerpK(target > face.level ? 40 : 14, dt);
  face.lvlQ = Math.round(face.level * 4) / 4;
  document.body.style.setProperty('--glow', (face.level * 0.9).toFixed(3));
}
function inWord(t) {
  const ms = t * 1000;
  for (const s of cues.segments) { if (ms < s.start || ms > s.end) continue;
    for (let i = 0; i < s.wtimes.length; i++) if (ms >= s.wtimes[i] && ms <= s.wtimes[i] + s.wdur[i]) return true; }
  return false;
}

// ---------- Captions (segment split into short lines, word highlight) ----------
let chunks = [], curChunk = -1;
function buildChunks() {
  chunks = [];
  for (const s of cues.segments) {
    let cur = [];
    s.words.forEach((w, i) => {
      cur.push(i);
      const stop = /[.!?:]$/.test(w), comma = /,$/.test(w);
      if ((stop && cur.length >= 3) || (comma && cur.length >= 8) || cur.length >= 12 || i === s.words.length - 1) {
        chunks.push({ seg: s, idx: cur, t0: s.wtimes[cur[0]], t1: i + 1 < s.wtimes.length ? s.wtimes[i + 1] : s.end + 300 }); cur = [];
      }
    });
  }
}
function updateCaption(t) {
  const ms = t * 1000;
  let k = -1; for (let i = 0; i < chunks.length; i++) if (ms >= chunks[i].t0 - 120) k = i;
  if (ended) k = -2;
  if (k !== curChunk) {
    curChunk = k;
    if (k === -2) el.caption.innerHTML = '<span class="w on">That\'s the episode. Tap play to hear it again.</span>';
    else if (k < 0) el.caption.textContent = '';
    else el.caption.innerHTML = chunks[k].idx.map((i) => `<span class="w" data-t="${chunks[k].seg.wtimes[i]}">${chunks[k].seg.words[i].replace(/</g, '&lt;')}</span>`).join(' ');
  }
  if (k >= 0) for (const sp of el.caption.children) sp.classList.toggle('on', +sp.dataset.t <= ms);
}

// ---------- Player ----------
function epTime() { return ended ? total : audio.currentTime || 0; }
function updatePlayer(t) {
  const k = clamp(t / total, 0, 1);
  el.fill.style.width = (k * 100) + '%'; el.knob.style.left = (k * 100) + '%';
  el.bar.setAttribute('aria-valuenow', Math.round(k * 100));
  el.tCur.textContent = fmt(t);
  let seg = 'Intro'; for (const s of cues.segments) if (t * 1000 >= s.start - 200) seg = SEG_NAMES[s.id] || s.id;
  if (ended) seg = 'Done';
  if (el.segLabel.textContent !== seg) el.segLabel.textContent = seg;
}
function setPlaying(on) { document.body.classList.toggle('playing', on); el.play.setAttribute('aria-label', on ? 'Pause' : 'Play'); }
async function togglePlay() {
  if (actx && actx.state === 'suspended') actx.resume();
  if (ended) { ended = false; audio.currentTime = 0; curChunk = -1; }
  if (audio.paused) { try { await audio.play(); } catch (e) { console.warn(e); } } else audio.pause();
}
audio.addEventListener('play', () => setPlaying(true));
audio.addEventListener('pause', () => setPlaying(false));
audio.addEventListener('ended', () => { ended = true; endWall = performance.now() / 1000; setPlaying(false); });
function seekFrom(ev) {
  const r = el.bar.getBoundingClientRect(), k = clamp((ev.clientX - r.left) / r.width, 0, 1);
  ended = false; curChunk = -1; audio.currentTime = k * total;
}
el.bar.addEventListener('pointerdown', (e) => { el.bar.setPointerCapture(e.pointerId); seekFrom(e);
  const mv = (ev) => seekFrom(ev), up = () => { el.bar.removeEventListener('pointermove', mv); el.bar.removeEventListener('pointerup', up); };
  el.bar.addEventListener('pointermove', mv); el.bar.addEventListener('pointerup', up); });
el.bar.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') audio.currentTime = Math.min(total, audio.currentTime + 5); if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5); });
el.play.addEventListener('click', togglePlay);
addEventListener('keydown', (e) => { if (e.code === 'Space' && !el.gate.classList.contains('gone')) return; if (e.code === 'Space') { e.preventDefault(); togglePlay(); } });

// ---------- Frame ----------
let lastT = 0, lastPose = null;
function frame(ts) {
  const t = ts / 1000, dt = Math.min(0.05, lastT ? t - lastT : 0.016); lastT = t;
  const epT = epTime(), started = el.gate.classList.contains('gone');
  const talking = started && !audio.paused && speakingAt(epT);
  // pose
  const p = started ? poseAt(epT, t) : { ...L.poses.offR, rot: -20, yaw: 0 };
  const imp = started && !ended ? impulses(epT) : { hop: 0, spin: 0, wig: 0, boost: 0 };
  const amp = REDUCED ? 0.25 : 1, H = L.H;
  const bobY = (Math.sin(t * 0.95) * 0.012 + Math.sin(t * 0.43) * 0.006) * H * amp, bobX = Math.sin(t * 0.37) * 0.01 * H * amp;
  const x = p.x + bobX, y = p.y + bobY + imp.hop * 0.07 * H * amp;
  let speed = 0; if (lastPose) speed = Math.hypot(p.x - lastPose.x, p.y - lastPose.y) / Math.max(dt, 0.001); lastPose = p;
  boost += (clamp(speed / (H * 0.9), 0, 1.6) + imp.boost * 0.8 - boost) * lerpK(speed > 1 ? 6 : 2, dt);
  const rot = p.rot + (Math.sin(t * 0.61) * 1.8 + Math.sin(t * 0.23) * 0.8) * amp + imp.spin + imp.wig + (talking ? Math.sin(t * 1.7) * 1.2 : 0);
  const rigT = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
  const botT = `perspective(${(H * 3).toFixed(0)}px) rotateY(${p.yaw.toFixed(2)}deg)`;
  const floatT = `rotate(${rot.toFixed(2)}deg)`;
  el.rig.style.transform = rigT; el.rigTwin.style.transform = rigT;
  el.bot.style.transform = botT; el.botTwin.style.transform = botT;
  el.botFloat.style.transform = floatT; el.floatTwin.style.transform = floatT;
  // head
  const ex = exprAt(epT);
  let tiltT = Math.sin(t * 0.8) * 1.2 + (ex === 'smug' ? 3 : 0) + (talking ? Math.sin(t * 2.2) * 2 : 0);
  if (cardScale(epT) > 0.5) tiltT += 3.5; // leaning toward the card
  face.tilt += (tiltT - face.tilt) * lerpK(4, dt);
  el.botHead.style.transform = `translate3d(0,${(talking ? -face.level * 0.003 * H : 0).toFixed(2)}px,0) rotate(${face.tilt.toFixed(2)}deg)`;
  // card in hand
  placeCard(epT, rot - imp.spin, t);
  el.spaceImg.style.transform = `translate3d(${(Math.sin(t * 0.05) * 1.6).toFixed(2)}%,${(Math.cos(t * 0.04) * 1.2).toFixed(2)}%,0) scale(1.04)`;
  if (cues) { sampleLevel(dt, epT, talking); updateCaption(epT); updatePlayer(epT); }
  faceTargets(dt, t, epT, talking);
  drawFace(t); drawThrust(dt, t); drawStars(dt, t);
  requestAnimationFrame(frame);
}
function placeCard(epT, rot, t) {
  const s = el.gate.classList.contains('gone') ? cardScale(epT) : 0;
  document.body.classList.toggle('card-on', s > 0.01);
  document.body.classList.toggle('card-live', s > 0.6);
  el.card.setAttribute('aria-hidden', s > 0.01 ? 'false' : 'true');
  if (s <= 0.01) { el.beam.style.opacity = 0; return; }
  const a = el.anchor.getBoundingClientRect();
  let hx = a.left, hy = a.top;
  const sc = L.cs * Math.max(0, s), cw = L.cw * sc, ch = L.ch * sc;
  // card's bottom-left corner pinched in his hand; keep it on screen (it floats a little if it must)
  let left = hx + L.bw * 0.012, top = hy - ch + ch * 0.04;
  left = clamp(left, 6, L.W - cw - 6); top = clamp(top, L.top + 4, L.Hv - ch - 4);
  const crot = -3 + rot * 0.35 + Math.sin(t * 1.1) * 0.6;
  el.card.style.transform = `translate3d(${left.toFixed(1)}px,${(top + L.ch * sc - L.ch).toFixed(1)}px,0) rotate(${crot.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
  el.card.style.opacity = clamp(s * 1.4, 0, 1).toFixed(3);
  // holo beam from the palm to the card's lower edge
  const bx0 = left + cw * 0.06, bx1 = left + cw * 0.55, by = top + ch;
  el.beamPoly.setAttribute('points', `${hx - 4},${hy + 2} ${hx + 6},${hy + 4} ${bx1},${by} ${bx0},${by}`);
  el.beam.style.opacity = (clamp(s, 0, 1) * 0.9).toFixed(3);
}

// ---------- Boot ----------
async function boot() {
  layout();
  addEventListener('resize', () => { layout(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  requestAnimationFrame(frame);
  try {
    const [c, blob] = await Promise.all([fetch('cues.json?v=3', { cache: 'no-store' }).then((r) => r.json()),
      fetch('episode.mp3?v=3', { cache: 'no-store' }).then((r) => r.blob())]);
    cues = c; total = c.total / 1000; buildChunks();
    audio.src = URL.createObjectURL(blob);
    el.tTot.textContent = fmt(total);
    el.ticks.innerHTML = c.segments.slice(1).map((s) => `<i style="left:${(s.start / c.total * 100).toFixed(2)}%"></i>`).join('');
    el.start.disabled = false; el.startLabel.textContent = 'Play episode';
  } catch (e) { el.startLabel.textContent = 'Could not load episode'; console.error(e); }
}
el.start.addEventListener('click', async () => {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    actx = new AC();
    const src = actx.createMediaElementSource(audio);
    analyser = actx.createAnalyser(); analyser.fftSize = 1024; adata = new Float32Array(analyser.fftSize);
    src.connect(analyser); analyser.connect(actx.destination);
    if (actx.state === 'suspended') await actx.resume();
  } catch (e) { console.warn('analyser unavailable, using word timings for the mouth', e); analyser = null; }
  el.gate.classList.add('gone');
  audio.currentTime = 0;
  try { await audio.play(); } catch (e) { console.warn(e); setPlaying(false); }
});
// test hook
window.__pod = { seek: (s) => { ended = false; curChunk = -1; audio.currentTime = s; }, audio, L, get t() { return epTime(); }, get level() { return face.level; } };
boot();
