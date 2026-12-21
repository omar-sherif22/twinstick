'use strict';
// Void Drift — twin-stick shooter. Canvas 2D, no dependencies.

const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const $ = id => document.getElementById(id);
const ui = { overlay: $('overlay'), title: $('title'), msg: $('msg'), help: $('help'), b1: $('b1'), b2: $('b2'), pauseBtn: $('pauseBtn'), toast: $('toast') };

let W = 0, H = 0, S = 1; // S scales sizes/speeds down on small screens
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // cap for phone fill-rate
  W = innerWidth; H = innerHeight;
  cv.width = W * dpr | 0; cv.height = H * dpr | 0;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  S = Math.max(0.6, Math.min(1, Math.min(W, H) / 650));
}
addEventListener('resize', resize);
resize();

let isTouch = matchMedia('(pointer: coarse)').matches;

// ---------- helpers ----------
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
function rm(arr, i) { arr[i] = arr[arr.length - 1]; arr.pop(); } // swap-pop; iterate backwards
// Radial deadzone with rescale so output still reaches 0..1 smoothly.
function dz(x, y, d = 0.2) {
  const m = Math.hypot(x, y);
  if (m < d) return [0, 0];
  const s = Math.min(1, (m - d) / (1 - d)) / m;
  return [x * s, y * s];
}
console.assert(dz(0.1, 0.1)[0] === 0 && Math.abs(dz(1, 0)[0] - 1) < 1e-9 && dz(0.6, 0)[0] > 0 && dz(0.6, 0)[0] < 0.6, 'deadzone self-check');

// ---------- audio (Web Audio, synthesized) ----------
let ac = null, master = null, noiseBuf = null;
function initAudio() {
  if (!ac) {
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
      const n = ac.sampleRate * 0.5 | 0;
      noiseBuf = ac.createBuffer(1, n, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { ac = null; return; }
  }
  if (ac.state === 'suspended') ac.resume();
}
function tone(f, dur, type, vol, f2 = f) {
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, freq) {
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime, src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noiseBuf;
  f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(80, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t); src.stop(t + dur);
}
const sfx = {
  shoot: () => tone(900, 0.06, 'square', 0.035, 420),
  hit: () => tone(320, 0.05, 'triangle', 0.08, 160),
  boom: big => noise(big ? 0.5 : 0.3, big ? 0.45 : 0.28, big ? 1400 : 900),
  hurt: () => { tone(160, 0.25, 'sawtooth', 0.15, 50); noise(0.2, 0.2, 600); },
  pickup: () => tone(600, 0.18, 'sine', 0.18, 1300),
  wave: () => tone(440, 0.35, 'triangle', 0.14, 880),
  eshot: () => tone(520, 0.1, 'sine', 0.05, 260),
};

// ---------- input ----------
const keys = {};
const mouse = { x: 0, y: 0, down: false, active: false };
const pad = { on: false, mx: 0, my: 0, ax: 0, ay: 0, fire: false, pStart: false, pA: false, pBack: false };
const STICK_R = 55;
const sticks = { move: null, aim: null }; // {id, ox, oy, x, y}

addEventListener('keydown', e => {
  keys[e.code] = true;
  initAudio();
  if (e.code === 'Escape' || e.code === 'KeyP') { state === 'play' ? pause() : state === 'pause' && resume(); }
  else if ((e.code === 'Enter' || e.code === 'Space') && state !== 'play') { e.preventDefault(); primary(); }
  else if (e.code === 'KeyR' && (state === 'pause' || state === 'over')) startGame();
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.down = false; pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true; });
cv.addEventListener('mousedown', e => { initAudio(); mouse.down = true; mouse.active = true; mouse.x = e.clientX; mouse.y = e.clientY; });
addEventListener('mouseup', () => { mouse.down = false; });
addEventListener('contextmenu', e => e.preventDefault());

function stickVec(s) {
  if (!s) return [0, 0];
  let dx = (s.x - s.ox) / STICK_R, dy = (s.y - s.oy) / STICK_R;
  const m = Math.hypot(dx, dy);
  if (m > 1) { dx /= m; dy /= m; }
  return dz(dx, dy, 0.15);
}
cv.addEventListener('touchstart', e => {
  e.preventDefault();
  isTouch = true; initAudio();
  for (const t of e.changedTouches) {
    const s = { id: t.identifier, ox: t.clientX, oy: t.clientY, x: t.clientX, y: t.clientY };
    if (t.clientX < W / 2) { if (!sticks.move) sticks.move = s; }
    else if (!sticks.aim) sticks.aim = s;
  }
}, { passive: false });
cv.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) for (const k of ['move', 'aim']) {
    const s = sticks[k];
    if (s && s.id === t.identifier) {
      s.x = t.clientX; s.y = t.clientY;
      // drag the base along so the stick never "runs out"
      const dx = s.x - s.ox, dy = s.y - s.oy, m = Math.hypot(dx, dy);
      if (m > STICK_R * 1.5) { s.ox = s.x - dx / m * STICK_R * 1.5; s.oy = s.y - dy / m * STICK_R * 1.5; }
    }
  }
}, { passive: false });
function touchEnd(e) {
  for (const t of e.changedTouches) for (const k of ['move', 'aim'])
    if (sticks[k] && sticks[k].id === t.identifier) sticks[k] = null;
}
cv.addEventListener('touchend', touchEnd);
cv.addEventListener('touchcancel', touchEnd);

function pollPad() {
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  let g = null;
  // prefer a pad the browser maps to the standard layout; some systems also list phantom HID devices
  for (const p of gps) if (p && p.connected && (!g || (p.mapping === 'standard' && g.mapping !== 'standard'))) g = p;
  if (!g) {
    if (pad.on) { pad.on = false; toast('Controller disconnected'); pad.mx = pad.my = pad.ax = pad.ay = 0; pad.fire = false; }
    return;
  }
  const std = g.mapping === 'standard';
  if (!pad.on || pad.id !== g.id) {
    pad.on = true; pad.id = g.id;
    toast('🎮 Controller connected' + (std ? '' : ' (raw layout)'));
    console.log('Gamepad:', g.id, 'mapping:', g.mapping || 'none', 'axes:', g.axes.length, 'buttons:', g.buttons.length);
    updateHelp();
  }
  const b = i => { const x = g.buttons[i]; return !!x && (x.pressed || x.value > 0.5); };
  let rt, start, back;
  if (std) {
    [pad.ax, pad.ay] = dz(g.axes[2] || 0, g.axes[3] || 0);
    rt = b(7); start = b(9); back = b(8) || b(3); // Back/Y
  } else {
    // Raw Xbox 360 (xpad/XInput order): axes LX LY LT RX RY RT, buttons A B X Y LB RB Back Start
    [pad.ax, pad.ay] = dz(g.axes[3] || 0, g.axes[4] || 0);
    rt = (g.axes[5] || -1) > 0; // trigger rests at -1
    start = b(7); back = b(6) || b(3);
  }
  [pad.mx, pad.my] = dz(g.axes[0] || 0, g.axes[1] || 0);
  const a = b(0);
  pad.fire = rt || a;
  if (start && !pad.pStart) { initAudio(); state === 'play' ? pause() : primary(); }
  if (a && !pad.pA && state !== 'play') { initAudio(); primary(); }
  if (back && !pad.pBack && state === 'pause') startGame();
  pad.pStart = start; pad.pA = a; pad.pBack = back;
}

// ---------- game state ----------
const STORE = 'voidDriftHigh';
let high = 0;
try { high = +localStorage.getItem(STORE) || 0; } catch (e) { /* storage blocked: session-only high score */ }

let state = 'start';
const P = { x: 0, y: 0, r: 14, hp: 100, angle: -Math.PI / 2, cd: 0, inv: 0, rapid: 0 };
let enemies = [], bullets = [], ebullets = [], parts = [], pickups = [];
let score = 0, wave = 0, toSpawn = 0, spawnT = 0, waveBreak = 0, banner = 0, shake = 0;

const TYPES = {
  grunt:   { r: 10, speed: 150, hp: 1, score: 10, dmg: 10, color: '#ff4d6d' }, // fast / weak
  tank:    { r: 22, speed: 55,  hp: 8, score: 50, dmg: 25, color: '#ffb703' }, // slow / tanky
  shooter: { r: 14, speed: 90,  hp: 3, score: 30, dmg: 15, color: '#b388ff' }, // keeps distance, fires
};

function reset() {
  P.x = W / 2; P.y = H / 2; P.hp = 100; P.cd = 0; P.inv = 1; P.rapid = 0;
  enemies = []; bullets = []; ebullets = []; parts = []; pickups = [];
  score = 0; wave = 0; toSpawn = 0; spawnT = 0; waveBreak = 0.6; banner = 0; shake = 0;
}
function nextWave() {
  wave++; toSpawn = 4 + wave * 3; spawnT = 0.8; banner = 2; sfx.wave();
}
function pickType() {
  const sp = wave >= 3 ? Math.min(0.25, 0.05 * (wave - 1)) : 0;
  const tp = wave >= 2 ? Math.min(0.3, 0.07 * wave) : 0;
  const r = Math.random();
  return r < sp ? 'shooter' : r < sp + tp ? 'tank' : 'grunt';
}
function spawnEnemy() {
  const kind = pickType(), T = TYPES[kind], m = 40;
  let x, y;
  switch (Math.random() * 4 | 0) {
    case 0: x = rand(0, W); y = -m; break;
    case 1: x = W + m; y = rand(0, H); break;
    case 2: x = rand(0, W); y = H + m; break;
    default: x = -m; y = rand(0, H);
  }
  const hp = T.hp + (kind === 'tank' ? (wave / 3 | 0) : 0);
  enemies.push({
    kind, x, y, r: T.r * S, hp, maxHp: hp, color: T.color,
    speed: T.speed * S * (1 + Math.min(0.6, wave * 0.04)) * rand(0.9, 1.1),
    flash: 0, cd: rand(1, 2.5), rot: 0, entered: false,
  });
}

function burst(x, y, color, n, speed = 220) {
  for (let i = 0; i < n && parts.length < 450; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(0.2, 1) * speed * S;
    const life = rand(0.3, 0.7);
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, color, size: rand(2, 4) });
  }
}
function toast(text) {
  ui.toast.textContent = text; ui.toast.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => ui.toast.classList.remove('show'), 2500);
}

function damage(n) {
  if (P.inv > 0) return;
  P.hp -= n; P.inv = 0.6; shake = Math.max(shake, 12);
  sfx.hurt(); burst(P.x, P.y, '#5ef2ff', 14);
  if (P.hp <= 0) gameOver();
}
function killEnemy(i, scored) {
  const e = enemies[i];
  if (scored) score += TYPES[e.kind].score;
  const big = e.kind === 'tank';
  burst(e.x, e.y, e.color, big ? 34 : 18, big ? 280 : 220);
  shake = Math.max(shake, big ? 9 : 4);
  sfx.boom(big);
  if (scored && Math.random() < 0.1) pickups.push({ x: e.x, y: e.y, type: P.hp < 100 && Math.random() < 0.5 ? 'health' : 'rapid', life: 10 });
  rm(enemies, i);
}

// ---------- screens ----------
function updateHelp() {
  ui.help.innerHTML = isTouch
    ? 'Left thumb: move · Right thumb: aim + auto-fire'
    : 'WASD move · Mouse aim · Click/hold to shoot · Esc pause' + (pad.on ? '<br>Controller: L-stick move · R-stick aim · RT/A shoot · Start pause' : '<br>Xbox controller supported — press any button to connect');
}
function showOverlay(title, msg, primaryLabel, showRestart) {
  ui.title.textContent = title; ui.msg.innerHTML = msg;
  ui.b1.textContent = primaryLabel; ui.b2.style.display = showRestart ? '' : 'none';
  updateHelp();
  ui.overlay.classList.remove('hidden');
  ui.pauseBtn.style.display = 'none';
}
function hideOverlay() {
  ui.overlay.classList.add('hidden');
  ui.pauseBtn.style.display = isTouch ? 'block' : 'none';
}
function primary() { state === 'pause' ? resume() : (state === 'start' || state === 'over') && startGame(); }
function startGame() {
  initAudio(); reset(); state = 'play'; hideOverlay();
  sticks.move = sticks.aim = null;
  if (isTouch && document.documentElement.requestFullscreen && !document.fullscreenElement)
    document.documentElement.requestFullscreen().catch(() => {});
}
function pause() {
  if (state !== 'play') return;
  state = 'pause'; mouse.down = false;
  showOverlay('Paused', `Score ${score} · Wave ${wave}`, 'Resume', true);
  ui.help.innerHTML += '<br>' + (pad.on ? 'Start/A: resume · Back/Y: restart' : 'Esc: resume · R: restart');
}
function resume() { if (state === 'pause') { state = 'play'; hideOverlay(); } }
function gameOver() {
  state = 'over';
  burst(P.x, P.y, '#5ef2ff', 60, 320); sfx.boom(true); shake = 18;
  const best = score > high;
  if (best) { high = score; try { localStorage.setItem(STORE, high); } catch (e) {} }
  setTimeout(() => {
    if (state === 'over') showOverlay('Game Over', `Score <b>${score}</b> · Wave ${wave}<br>${best ? 'New high score!' : 'Best ' + high}`, 'Restart', false);
  }, 900);
}
ui.b1.addEventListener('click', e => { e.currentTarget.blur(); primary(); });
ui.b2.addEventListener('click', e => { e.currentTarget.blur(); startGame(); });
ui.pauseBtn.addEventListener('click', e => { e.currentTarget.blur(); pause(); });
ui.msg.innerHTML = `Survive the waves.<br>High score: ${high}`;
updateHelp();

// ---------- update ----------
function update(dt) {
  // movement: keyboard + left pad stick + left touch stick
  let mx = 0, my = 0;
  if (keys.KeyW || keys.ArrowUp) my -= 1;
  if (keys.KeyS || keys.ArrowDown) my += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  const [tmx, tmy] = stickVec(sticks.move);
  mx += pad.mx + tmx; my += pad.my + tmy;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }
  const spd = 270 * S;
  P.x = clamp(P.x + mx * spd * dt, P.r, W - P.r);
  P.y = clamp(P.y + my * spd * dt, P.r, H - P.r);

  // aim + fire
  let firing = pad.fire;
  if (pad.ax || pad.ay) { P.angle = Math.atan2(pad.ay, pad.ax); mouse.active = false; }
  else if (mouse.active && !isTouch) P.angle = Math.atan2(mouse.y - P.y, mouse.x - P.x);
  const [tax, tay] = stickVec(sticks.aim);
  if (tax || tay) { P.angle = Math.atan2(tay, tax); firing = true; }
  if (mouse.down) firing = true;

  P.cd -= dt; P.inv -= dt; P.rapid -= dt;
  if (firing && P.cd <= 0) {
    P.cd = P.rapid > 0 ? 0.06 : 0.15;
    const c = Math.cos(P.angle), s = Math.sin(P.angle), bs = 720 * Math.max(S, 0.8);
    bullets.push({ x: P.x + c * P.r, y: P.y + s * P.r, vx: c * bs, vy: s * bs });
    sfx.shoot();
  }

  // waves
  if (toSpawn > 0) {
    spawnT -= dt;
    if (spawnT <= 0) { spawnEnemy(); toSpawn--; spawnT = Math.max(0.22, 1.1 - wave * 0.08) * rand(0.6, 1.2); }
  } else if (enemies.length === 0) {
    waveBreak -= dt;
    if (waveBreak <= 0) { nextWave(); waveBreak = 1.5; }
  }

  // player bullets
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) { rm(bullets, i); continue; }
    for (let j = enemies.length - 1; j >= 0; j--) {
      const e = enemies[j], dx = e.x - b.x, dy = e.y - b.y;
      if (dx * dx + dy * dy < (e.r + 3) * (e.r + 3)) {
        e.hp--; e.flash = 0.08;
        burst(b.x, b.y, e.color, 4, 120);
        if (e.hp <= 0) killEnemy(j, true); else sfx.hit();
        rm(bullets, i);
        break;
      }
    }
  }

  // enemies
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    const dx = P.x - e.x, dy = P.y - e.y, d = Math.hypot(dx, dy) || 1;
    let dir = 1;
    if (e.kind === 'shooter') {
      dir = d > 280 * S ? 1 : d < 190 * S ? -1 : 0;
      if (e.entered) { e.x = clamp(e.x, e.r, W - e.r); e.y = clamp(e.y, e.r, H - e.r); }
      else if (e.x > 0 && e.x < W && e.y > 0 && e.y < H) e.entered = true;
      e.cd -= dt;
      if (e.cd <= 0 && e.entered) {
        e.cd = rand(1.4, 2.4) * Math.max(0.6, 1 - wave * 0.03);
        const bs = 260 * S;
        ebullets.push({ x: e.x, y: e.y, vx: dx / d * bs, vy: dy / d * bs, life: 4 });
        sfx.eshot();
      }
      // strafe a little so they don't sit still
      e.x += -dy / d * e.speed * 0.4 * dt; e.y += dx / d * e.speed * 0.4 * dt;
    }
    e.x += dx / d * e.speed * dir * dt;
    e.y += dy / d * e.speed * dir * dt;
    e.flash -= dt; e.rot += dt * (e.kind === 'tank' ? 0.8 : 3);
    if (P.inv <= 0 && d < e.r + P.r) { damage(TYPES[e.kind].dmg); if (state !== 'play') return; killEnemy(i, false); }
  }

  // enemy bullets
  for (let i = ebullets.length - 1; i >= 0; i--) {
    const b = ebullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) { rm(ebullets, i); continue; }
    const dx = P.x - b.x, dy = P.y - b.y;
    if (P.inv <= 0 && dx * dx + dy * dy < (P.r + 4) * (P.r + 4)) { rm(ebullets, i); damage(10); if (state !== 'play') return; }
  }

  // pickups
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.life -= dt;
    if (p.life <= 0) { rm(pickups, i); continue; }
    const dx = P.x - p.x, dy = P.y - p.y, rr = P.r + 14 * S;
    if (dx * dx + dy * dy < rr * rr) {
      if (p.type === 'health') P.hp = Math.min(100, P.hp + 30); else P.rapid = 6;
      burst(p.x, p.y, p.type === 'health' ? '#4ade80' : '#5ef2ff', 16, 160);
      sfx.pickup(); rm(pickups, i);
    }
  }
}

function updateFx(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life -= dt;
    if (p.life <= 0) { rm(parts, i); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92;
  }
  shake = Math.max(0, shake - dt * 45);
  banner -= dt;
}

// ---------- render ----------
function drawShip(x, y, r, a, color) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(r * 1.4, 0); ctx.lineTo(-r, r * 0.9); ctx.lineTo(-r * 0.45, 0); ctx.lineTo(-r, -r * 0.9);
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}
function drawEnemy(e) {
  const r = e.r, c = e.flash > 0 ? '#fff' : e.color;
  ctx.save(); ctx.translate(e.x, e.y);
  ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = 2;
  if (e.kind === 'grunt') {
    ctx.rotate(Math.atan2(P.y - e.y, P.x - e.x));
    ctx.beginPath(); ctx.moveTo(r * 1.3, 0); ctx.lineTo(-r, r); ctx.lineTo(-r, -r); ctx.closePath(); ctx.fill();
  } else if (e.kind === 'tank') {
    ctx.rotate(e.rot);
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#07090f'; ctx.fillRect(-r * 0.5, -r * 0.5, r, r);
    ctx.restore();
    if (e.hp < e.maxHp) { // hp bar
      ctx.fillStyle = '#333'; ctx.fillRect(e.x - r, e.y - r - 10, r * 2, 4);
      ctx.fillStyle = e.color; ctx.fillRect(e.x - r, e.y - r - 10, r * 2 * e.hp / e.maxHp, 4);
    }
    return;
  } else {
    ctx.rotate(e.rot);
    ctx.beginPath();
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function drawStick(s, dx, dy) {
  const ox = s ? s.ox : dx, oy = s ? s.oy : dy;
  ctx.globalAlpha = s ? 0.35 : 0.12;
  ctx.strokeStyle = '#5ef2ff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(ox, oy, STICK_R, 0, Math.PI * 2); ctx.stroke();
  let kx = ox, ky = oy;
  if (s) {
    const ddx = s.x - ox, ddy = s.y - oy, m = Math.hypot(ddx, ddy), k = m > STICK_R ? STICK_R / m : 1;
    kx = ox + ddx * k; ky = oy + ddy * k;
  }
  ctx.fillStyle = '#5ef2ff'; ctx.globalAlpha = s ? 0.5 : 0.15;
  ctx.beginPath(); ctx.arc(kx, ky, 24, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
}

function render(t) {
  ctx.fillStyle = '#07090f'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (shake > 0) ctx.translate(rand(-shake, shake), rand(-shake, shake));

  // grid
  ctx.strokeStyle = 'rgba(94,242,255,0.06)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 48) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
  for (let y = 0; y <= H; y += 48) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
  ctx.stroke();

  // pickups
  ctx.font = `bold ${16 * S | 0}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const p of pickups) {
    if (p.life < 2 && (t / 100 | 0) % 2) continue; // blink before vanishing
    const r = (12 + Math.sin(t / 150) * 2) * S, c = p.type === 'health' ? '#4ade80' : '#5ef2ff';
    ctx.strokeStyle = c; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = c; ctx.fillText(p.type === 'health' ? '+' : 'R', p.x, p.y + 1);
  }

  for (const e of enemies) drawEnemy(e);

  ctx.fillStyle = '#e8ffff';
  for (const b of bullets) ctx.fillRect(b.x - 2.5, b.y - 2.5, 5, 5);
  ctx.fillStyle = '#d7b8ff';
  for (const b of ebullets) { ctx.beginPath(); ctx.arc(b.x, b.y, 4.5, 0, Math.PI * 2); ctx.fill(); }

  if (state !== 'over' && !(P.inv > 0 && state === 'play' && (t / 80 | 0) % 2))
    drawShip(P.x, P.y, P.r * S, P.angle, P.rapid > 0 ? '#fff275' : '#5ef2ff');

  for (const p of parts) {
    ctx.globalAlpha = p.life / p.max; ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (state === 'start') return;

  // HUD
  const bw = Math.min(220, W * 0.38);
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(14, 14, bw, 12);
  ctx.fillStyle = P.hp > 30 ? '#4ade80' : '#ff4d6d'; ctx.fillRect(14, 14, bw * Math.max(0, P.hp) / 100, 12);
  ctx.font = '600 15px system-ui, sans-serif'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#e8ecff'; ctx.textAlign = 'left';
  ctx.fillText(`Wave ${wave}`, 14, 34);
  if (P.rapid > 0) { ctx.fillStyle = '#fff275'; ctx.fillText(`RAPID ${Math.ceil(P.rapid)}`, 14, 54); }
  ctx.textAlign = 'right'; ctx.fillStyle = '#e8ecff';
  ctx.fillText(`Score ${score}`, W - 14, 14);
  ctx.fillStyle = '#8f9bc4'; ctx.fillText(`Best ${Math.max(high, score)}`, W - 14, 34);

  if (banner > 0 && state === 'play') {
    ctx.globalAlpha = Math.min(1, banner);
    ctx.font = `800 ${Math.min(64, W / 8) | 0}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#5ef2ff';
    ctx.fillText(`WAVE ${wave}`, W / 2, H * 0.3);
    ctx.globalAlpha = 1;
  }

  if (isTouch && state === 'play') {
    drawStick(sticks.move, 100, H - 110);
    drawStick(sticks.aim, W - 100, H - 110);
  }
}

// ---------- loop ----------
let last = performance.now();
function frame(t) {
  const dt = Math.min((t - last) / 1000, 0.05); // clamp: tab switches / hitches
  last = t;
  pollPad();
  if (state === 'play') update(dt);
  if (state !== 'pause') updateFx(dt);
  render(t);
  requestAnimationFrame(frame);
}
reset();
requestAnimationFrame(frame);
