/* =========================================================================
 * Fish.io — client
 * ========================================================================= */
'use strict';

/* ----------------------------- config ---------------------------------- */
function wsURL() {
  let u = (window.FISH_CONFIG && window.FISH_CONFIG.SERVER_URL || '').trim();
  if (u) return u.replace(/^http/i, 'ws').replace(/\/+$/, '');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}`;
}

const NUM_SPRITES = 8, NUM_FOOD = 5;

/* ----------------------------- assets ---------------------------------- */
const fishImg = [], foodImg = [];
let assetsLoaded = 0, assetsTotal = NUM_SPRITES + NUM_FOOD;
function loadAssets() {
  for (let i = 0; i < NUM_SPRITES; i++) {
    const im = new Image(); im.src = `assets/fish_${i}.png`;
    im.onload = () => assetsLoaded++; im.onerror = () => assetsLoaded++;
    fishImg.push(im);
  }
  for (let i = 0; i < NUM_FOOD; i++) {
    const im = new Image(); im.src = `assets/food_${i}.png`;
    im.onload = () => assetsLoaded++; im.onerror = () => assetsLoaded++;
    foodImg.push(im);
  }
}
loadAssets();

/* ----------------------------- DOM ------------------------------------- */
const $ = (id) => document.getElementById(id);
const lobby = $('lobby'), death = $('death'), statusEl = $('status');
const nickIn = $('nick'), roomNameIn = $('roomName'), roomListEl = $('roomList');
const lobbyErr = $('lobbyErr'), leaveBtn = $('leaveBtn');
const canvas = $('game'), ctx = canvas.getContext('2d');

nickIn.value = localStorage.getItem('fish_nick') || '';

/* ----------------------------- state ----------------------------------- */
let ws = null, connected = false;
let screen = 'lobby';                 // 'lobby' | 'game' | 'dead'
let world = { w: 4200, h: 3000 };
let myId = null, mySprite = 0, myRoom = null;
let myStats = { x: world.w / 2, y: world.h / 2, r: 16, s: 0, alive: false };
const ents = new Map();               // id -> render entity
const foods = new Map();              // id -> {x,y,sp}
let leaderboard = [];
let playerCount = 0;
let wantRejoin = null;                // {id, nick} for auto-reconnect

const cam = { x: world.w / 2, y: world.h / 2, scale: 1 };
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
let lastInputSent = 0;

/* ----------------------------- net ------------------------------------- */
function connect() {
  setStatus('Connecting…');
  try { ws = new WebSocket(wsURL()); }
  catch (e) { setStatus('Bad server URL'); return; }

  ws.onopen = () => {
    connected = true; setStatus('');
    send({ t: 'rooms' });
    if (wantRejoin) { send({ t: 'join', id: wantRejoin.id, nick: wantRejoin.nick }); }
  };
  ws.onclose = () => {
    connected = false;
    setStatus('Disconnected — reconnecting…');
    if (screen === 'game') wantRejoin = { id: myRoom, nick: nickIn.value };
    setTimeout(connect, 1500);
  };
  ws.onerror = () => { setStatus('Connection error'); };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    handle(m);
  };
}

function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

function handle(m) {
  switch (m.t) {
    case 'welcome':
      world = m.world; renderRooms(m.rooms); break;
    case 'rooms':
      renderRooms(m.rooms); break;
    case 'joined':
      myId = m.id; mySprite = m.sprite; world = m.world; myRoom = m.room.id;
      wantRejoin = null; enterGame(); break;
    case 'spawned':
      myId = m.id; mySprite = m.sprite; world = m.world; enterGame(); break;
    case 'state':
      applyState(m); break;
    case 'dead':
      showDeath(m); break;
    case 'err':
      lobbyErr.textContent = m.m;
      wantRejoin = null;
      showLobby(); break;
    case 'pong': break;
  }
}

function applyState(m) {
  myStats = m.me; leaderboard = m.lb || []; playerCount = m.pc || 0;
  // players
  const seen = new Set();
  for (const p of m.players) {
    seen.add(p.i);
    let e = ents.get(p.i);
    if (!e) { e = { x: p.x, y: p.y, r: p.r, ...p, a: p.a }; ents.set(p.i, e); }
    e.tx = p.x; e.ty = p.y; e.tr = p.r; e.a = p.a;
    e.sp = p.sp; e.n = p.n; e.b = p.b; e.miss = 0;
  }
  for (const [id, e] of ents) {
    if (!seen.has(id)) { e.miss = (e.miss || 0) + 1; if (e.miss > 30) ents.delete(id); }
  }
  // food (snap to server set)
  const fseen = new Set();
  for (const f of m.food) {
    fseen.add(f.i);
    if (!foods.has(f.i)) foods.set(f.i, { x: f.x, y: f.y, sp: f.sp });
  }
  for (const id of foods.keys()) if (!fseen.has(id)) foods.delete(id);
}

/* ----------------------------- screens --------------------------------- */
function setStatus(s) { statusEl.textContent = s; }

function showLobby() {
  screen = 'lobby';
  lobby.classList.remove('hidden'); death.classList.add('hidden');
  leaveBtn.style.display = 'none';
  ents.clear(); foods.clear();
  pollRooms();
}
function enterGame() {
  screen = 'game'; lobbyErr.textContent = '';
  lobby.classList.add('hidden'); death.classList.add('hidden');
  leaveBtn.style.display = 'block';
}
function showDeath(m) {
  screen = 'dead';
  $('deathBy').textContent = m.by ? `eaten by ${m.by}` : 'too slow!';
  $('deathScore').textContent = Math.floor(m.score);
  death.classList.remove('hidden'); leaveBtn.style.display = 'none';
}

/* ----------------------------- lobby UI -------------------------------- */
function renderRooms(rooms) {
  if (!rooms || !rooms.length) {
    roomListEl.innerHTML = '<div class="rooms-empty">No rooms yet — create one!</div>';
    return;
  }
  roomListEl.innerHTML = '';
  for (const r of rooms) {
    const div = document.createElement('div');
    div.className = 'room';
    div.innerHTML = `<div><b>${escapeHTML(r.name)}</b>
        <div class="meta">${r.players}/${r.max} players · ${r.total} fish</div></div>`;
    const b = document.createElement('button');
    b.textContent = r.players >= r.max ? 'Full' : 'Join';
    b.disabled = r.players >= r.max;
    b.onclick = () => joinRoom(r.id);
    div.appendChild(b);
    roomListEl.appendChild(div);
  }
}
function escapeHTML(s) { return String(s).replace(/[&<>"']/g,
  c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

function getNick() {
  const n = (nickIn.value || '').trim() || 'Fish';
  localStorage.setItem('fish_nick', nickIn.value || '');
  return n.slice(0, 14);
}
function joinRoom(id) {
  if (!connected) { lobbyErr.textContent = 'Not connected yet…'; return; }
  send({ t: 'join', id, nick: getNick() });
}

$('quickPlay').onclick = () => {
  if (!connected) { lobbyErr.textContent = 'Connecting… try again in a sec.'; return; }
  send({ t: 'join', id: 'main', nick: getNick() });
};
$('createBtn').onclick = () => {
  if (!connected) { lobbyErr.textContent = 'Not connected yet…'; return; }
  send({ t: 'create', name: (roomNameIn.value || '').trim(), nick: getNick() });
};
roomNameIn.addEventListener('keydown', e => { if (e.key === 'Enter') $('createBtn').click(); });
nickIn.addEventListener('keydown', e => { if (e.key === 'Enter') $('quickPlay').click(); });

$('respawnBtn').onclick = () => send({ t: 'respawn' });
$('toLobbyBtn').onclick = () => { send({ t: 'leave' }); showLobby(); };
leaveBtn.onclick = () => { send({ t: 'leave' }); showLobby(); };

let roomPoll = null;
function pollRooms() {
  clearInterval(roomPoll);
  roomPoll = setInterval(() => { if (screen === 'lobby' && connected) send({ t: 'rooms' }); }, 2000);
}

/* ----------------------------- input ----------------------------------- */
function setMouse(cx, cy) { mouse.x = cx; mouse.y = cy; }
addEventListener('mousemove', e => setMouse(e.clientX, e.clientY));
addEventListener('touchmove', e => {
  if (e.touches[0]) { setMouse(e.touches[0].clientX, e.touches[0].clientY); e.preventDefault(); }
}, { passive: false });
addEventListener('touchstart', e => {
  if (e.touches[0]) setMouse(e.touches[0].clientX, e.touches[0].clientY);
});

function sendInput(now) {
  if (screen !== 'game' || !myStats.alive) return;
  if (now - lastInputSent < 45) return;
  lastInputSent = now;
  // mouse (screen) -> world coordinates through camera
  const wx = cam.x + (mouse.x - canvas.width / 2) / cam.scale;
  const wy = cam.y + (mouse.y - canvas.height / 2) / cam.scale;
  send({ t: 'in', x: Math.round(wx), y: Math.round(wy) });
}

/* heartbeat */
setInterval(() => { if (connected) send({ t: 'ping', now: Date.now() }); }, 10000);

/* ----------------------------- canvas ---------------------------------- */
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
}
addEventListener('resize', resize); resize();

/* ----------------------------- render loop ----------------------------- */
let bubbles = [];
for (let i = 0; i < 60; i++) bubbles.push({
  x: Math.random() * world.w, y: Math.random() * world.h,
  r: 2 + Math.random() * 6, s: 8 + Math.random() * 22,
});

let lastT = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  sendInput(now);
  update(dt);
  draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

function update(dt) {
  // frame-rate-independent smoothing toward server positions (entity interpolation)
  const sm = 1 - Math.exp(-dt * 16);
  const smMe = 1 - Math.exp(-dt * 24);
  for (const e of ents.values()) {
    const f = e.i === myId ? smMe : sm;
    e.x += (e.tx - e.x) * f;
    e.y += (e.ty - e.y) * f;
    e.r += ((e.tr || e.r) - e.r) * f;
  }
  // camera follows me
  let mx = myStats.x, my = myStats.y;
  const me = ents.get(myId);
  if (me) { mx = me.x; my = me.y; }
  cam.x += (mx - cam.x) * (1 - Math.exp(-dt * 12));
  cam.y += (my - cam.y) * (1 - Math.exp(-dt * 12));
  // zoom: bigger fish -> see more
  const visHalf = 360 + myStats.r * 7;
  const targetScale = clamp((canvas.height / 2) / visHalf, 0.32, 1.4);
  cam.scale += (targetScale - cam.scale) * (1 - Math.exp(-dt * 6));

  // bubbles drift up
  for (const b of bubbles) {
    b.y -= b.s * dt;
    if (b.y < -10) { b.y = world.h + 10; b.x = Math.random() * world.w; }
  }
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/* world -> screen */
function sx(wx) { return canvas.width / 2 + (wx - cam.x) * cam.scale; }
function sy(wy) { return canvas.height / 2 + (wy - cam.y) * cam.scale; }

function draw() {
  const W = canvas.width, H = canvas.height;
  // water background
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0d5b8c'); g.addColorStop(.5, '#08406a'); g.addColorStop(1, '#052b49');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  if (screen === 'lobby') return;   // lobby panel covers the screen

  drawWorldBorder();
  drawBubbles();
  drawFood();
  drawFish();
  drawHUD();
  drawMiniMap();
}

function drawWorldBorder() {
  ctx.strokeStyle = 'rgba(150,220,255,.25)'; ctx.lineWidth = 4 * cam.scale;
  ctx.strokeRect(sx(0), sy(0), world.w * cam.scale, world.h * cam.scale);
  // grid
  ctx.strokeStyle = 'rgba(150,220,255,.06)'; ctx.lineWidth = 1;
  const step = 200;
  for (let x = 0; x <= world.w; x += step) { ctx.beginPath(); ctx.moveTo(sx(x), sy(0)); ctx.lineTo(sx(x), sy(world.h)); ctx.stroke(); }
  for (let y = 0; y <= world.h; y += step) { ctx.beginPath(); ctx.moveTo(sx(0), sy(y)); ctx.lineTo(sx(world.w), sy(y)); ctx.stroke(); }
}

function drawBubbles() {
  ctx.fillStyle = 'rgba(200,240,255,.10)';
  for (const b of bubbles) {
    const px = sx(b.x), py = sy(b.y);
    if (px < -20 || px > canvas.width + 20 || py < -20 || py > canvas.height + 20) continue;
    ctx.beginPath(); ctx.arc(px, py, b.r * cam.scale, 0, 7); ctx.fill();
  }
}

function drawFood() {
  for (const f of foods.values()) {
    const px = sx(f.x), py = sy(f.y);
    if (px < -20 || px > canvas.width + 20 || py < -20 || py > canvas.height + 20) continue;
    const img = foodImg[f.sp % NUM_FOOD];
    const s = 18 * cam.scale;
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, px - s / 2, py - s / 2, s, s);
    else { ctx.fillStyle = '#ffe27a'; ctx.beginPath(); ctx.arc(px, py, 6 * cam.scale, 0, 7); ctx.fill(); }
  }
}

function drawFish() {
  // draw smaller first so big fish overlap on top
  const list = [...ents.values()].sort((a, b) => a.r - b.r);
  for (const e of list) {
    const px = sx(e.x), py = sy(e.y);
    const rad = (e.r || 16) * cam.scale;
    if (px < -rad - 60 || px > canvas.width + rad + 60 ||
        py < -rad - 60 || py > canvas.height + rad + 60) continue;

    const img = fishImg[e.sp % NUM_SPRITES];
    const drawW = rad * 2.5, drawH = drawW * 0.75;   // sprite aspect 256x192
    const a = e.a || 0;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a);
    if (Math.cos(a) < 0) ctx.scale(1, -1);           // keep belly down when facing left
    if (e.i === myId) { ctx.shadowColor = 'rgba(255,255,255,.65)'; ctx.shadowBlur = 14; }
    if (img && img.complete && img.naturalWidth)
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    else { ctx.fillStyle = '#7fd0ff'; ctx.beginPath(); ctx.arc(0, 0, rad, 0, 7); ctx.fill(); }
    ctx.restore();

    // name label (screen-space, upright)
    ctx.font = `${Math.max(11, 13 * cam.scale)}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.fillStyle = e.i === myId ? '#bafff0' : (e.b ? 'rgba(220,235,255,.8)' : '#ffffff');
    const label = e.n + (e.i === myId ? '' : '');
    ctx.strokeText(label, px, py - rad - 8);
    ctx.fillText(label, px, py - rad - 8);
  }
}

function drawHUD() {
  ctx.textAlign = 'left';
  ctx.font = 'bold 18px Segoe UI, sans-serif';
  ctx.fillStyle = '#dff4ff';
  ctx.fillText(`Size: ${Math.floor(myStats.s)}`, 16, 30);
  ctx.font = '13px Segoe UI, sans-serif'; ctx.fillStyle = 'rgba(220,240,255,.7)';
  ctx.fillText(`${myRoom === 'main' ? 'Main Reef' : 'Room'} · ${playerCount} fish`, 16, 50);

  // leaderboard top-right
  const pad = 12, w = 190, lh = 22, n = Math.min(leaderboard.length, 10);
  const x = canvas.width - w - pad, y = pad;
  ctx.fillStyle = 'rgba(4,24,42,.55)';
  roundRect(x, y, w, 34 + n * lh, 10); ctx.fill();
  ctx.fillStyle = '#9affd0'; ctx.font = 'bold 14px Segoe UI, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('🏆 Leaderboard', x + 12, y + 22);
  ctx.font = '13px Segoe UI, sans-serif';
  for (let i = 0; i < n; i++) {
    const e = leaderboard[i];
    const me = (e.n === (nickIn.value.trim() || 'Fish'));
    ctx.fillStyle = me ? '#bafff0' : '#dff0ff';
    ctx.textAlign = 'left';
    ctx.fillText(`${i + 1}. ${e.n}${e.bot ? '' : ''}`, x + 12, y + 44 + i * lh);
    ctx.textAlign = 'right';
    ctx.fillText(String(e.s), x + w - 12, y + 44 + i * lh);
  }
}

function drawMiniMap() {
  const mw = 150, mh = mw * (world.h / world.w), pad = 12;
  const x = pad, y = canvas.height - mh - pad;
  ctx.fillStyle = 'rgba(4,24,42,.5)';
  roundRect(x, y, mw, mh, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(150,220,255,.25)'; ctx.lineWidth = 1; ctx.stroke();
  const fx = mw / world.w, fy = mh / world.h;
  for (const e of ents.values()) {
    ctx.fillStyle = e.i === myId ? '#bafff0' : (e.b ? 'rgba(255,255,255,.4)' : '#7fe3ff');
    const r = e.i === myId ? 3 : 2;
    ctx.beginPath(); ctx.arc(x + e.x * fx, y + e.y * fy, r, 0, 7); ctx.fill();
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ----------------------------- go -------------------------------------- */
showLobby();
connect();
