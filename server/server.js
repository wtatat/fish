/* =========================================================================
 * Fish.io — authoritative multiplayer server
 * Node.js + ws. Named-room lobby, eat-and-grow gameplay, AI bots,
 * server-side simulation with view culling and per-room leaderboards.
 * ========================================================================= */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

/* ----------------------------- tunables -------------------------------- */
const WORLD = { w: 4200, h: 3000 };
const SIM_HZ = 30;                 // simulation steps / sec
const NET_HZ = 20;                 // state broadcasts / sec
const DT = 1 / SIM_HZ;
const FOOD_TARGET = 240;           // food pellets kept alive per room
const START_SCORE = 8;
const MAX_PLAYERS = 14;            // humans + bots cap per room
const BOTS_MIN = 5;                // bots kept alive in a room with humans
const MAX_ROOMS = 60;
const VIEW_W = 1500, VIEW_H = 1000;// half-extent of what each client receives
const NUM_SPRITES = 8;

const BOT_NAMES = ['Nemo','Dory','Bubbles','Finn','Splash','Coral','Marlin','Gill',
  'Pearl','Wave','Sushi','Goldie','Flounder','Tuna','Guppy','Angel','Mako','Ray'];

/* ----------------------------- helpers --------------------------------- */
let _id = 1;
const uid = () => (_id++).toString(36);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const radiusFor = (score) => 16 + Math.sqrt(Math.max(0, score)) * 3.1;
const speedFor = (radius) => 250 * (1 - clamp((radius - 16) / 620, 0, 0.55)); // px/s

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

/* ============================ Room ===================================== */
class Room {
  constructor(id, name, persistent = false) {
    this.id = id;
    this.name = name;
    this.persistent = persistent;
    this.players = new Map();   // id -> entity
    this.food = new Map();      // id -> {id,x,y,sp,v}
    this.emptySince = 0;
    for (let i = 0; i < FOOD_TARGET; i++) this.spawnFood();
  }

  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot) n++;
    return n;
  }

  spawnFood() {
    const id = uid();
    this.food.set(id, {
      id, x: rnd(40, WORLD.w - 40), y: rnd(40, WORLD.h - 40),
      sp: (Math.random() * 5) | 0, v: Math.random() < 0.12 ? 4 : 1,
    });
  }

  spawnPos() {
    return { x: rnd(120, WORLD.w - 120), y: rnd(120, WORLD.h - 120) };
  }

  addPlayer({ id, nick, ws = null, isBot = false }) {
    const p = this.spawnPos();
    const ent = {
      id, nick: (nick || 'Fish').slice(0, 14), ws, isBot,
      x: p.x, y: p.y, vx: 0, vy: 0,
      score: START_SCORE, radius: radiusFor(START_SCORE),
      sprite: (Math.random() * NUM_SPRITES) | 0,
      tx: p.x, ty: p.y, angle: 0, alive: true,
      wander: 0,
    };
    this.players.set(id, ent);
    return ent;
  }

  respawn(ent) {
    const p = this.spawnPos();
    ent.x = p.x; ent.y = p.y; ent.vx = ent.vy = 0;
    ent.score = START_SCORE; ent.radius = radiusFor(START_SCORE);
    ent.tx = p.x; ent.ty = p.y; ent.alive = true;
  }

  topUpBots() {
    if (this.humanCount() === 0 && !this.persistent) return;
    while (this.players.size < Math.max(BOTS_MIN + this.humanCount(), BOTS_MIN) &&
           this.players.size < MAX_PLAYERS) {
      const id = 'b' + uid();
      const nick = BOT_NAMES[(Math.random() * BOT_NAMES.length) | 0];
      this.addPlayer({ id, nick, isBot: true });
    }
  }

  /* ----- AI for one bot ----- */
  steerBot(b) {
    b.wander -= DT;
    let target = null, bestScore = -Infinity, flee = null, fleeD = 1e9;
    for (const o of this.players.values()) {
      if (o === b || !o.alive) continue;
      const dx = o.x - b.x, dy = o.y - b.y;
      const d = Math.hypot(dx, dy);
      if (d > 520) continue;
      if (o.radius > b.radius * 1.12) {            // predator -> remember nearest
        if (d < fleeD) { fleeD = d; flee = o; }
      } else if (b.radius > o.radius * 1.12) {     // prey -> tastiest nearby
        const s = (o.score + 6) - d * 0.05;
        if (s > bestScore) { bestScore = s; target = o; }
      }
    }
    if (flee && fleeD < 230) {
      b.tx = clamp(b.x - (flee.x - b.x), 40, WORLD.w - 40);
      b.ty = clamp(b.y - (flee.y - b.y), 40, WORLD.h - 40);
      return;
    }
    if (target) { b.tx = target.x; b.ty = target.y; return; }
    // chase nearest food
    let fd = 1e9, ft = null;
    for (const f of this.food.values()) {
      const d = (f.x - b.x) ** 2 + (f.y - b.y) ** 2;
      if (d < fd) { fd = d; ft = f; }
    }
    if (ft && fd < 700 * 700) { b.tx = ft.x; b.ty = ft.y; }
    if (b.wander <= 0) {                            // occasional wander
      b.tx = rnd(60, WORLD.w - 60); b.ty = rnd(60, WORLD.h - 60);
      b.wander = rnd(1.5, 4);
    }
  }

  step() {
    // movement
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.isBot) this.steerBot(p);
      const dx = p.tx - p.x, dy = p.ty - p.y;
      const d = Math.hypot(dx, dy);
      const sp = speedFor(p.radius);
      if (d > 1) {
        const step = Math.min(d, sp * DT);
        p.vx = (dx / d) * sp; p.vy = (dy / d) * sp;
        p.x += (dx / d) * step; p.y += (dy / d) * step;
        p.angle = Math.atan2(dy, dx);
      } else { p.vx = p.vy = 0; }
      p.x = clamp(p.x, p.radius, WORLD.w - p.radius);
      p.y = clamp(p.y, p.radius, WORLD.h - p.radius);
      p.radius = radiusFor(p.score);
    }

    // food eating
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const reach = p.radius;
      for (const f of this.food.values()) {
        const dx = f.x - p.x, dy = f.y - p.y;
        if (dx * dx + dy * dy < reach * reach) {
          p.score += f.v;
          this.food.delete(f.id);
        }
      }
    }
    while (this.food.size < FOOD_TARGET) this.spawnFood();

    // fish eating fish
    const list = [...this.players.values()].filter(p => p.alive);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (!a.alive || !b.alive) continue;
        const dx = a.x - b.x, dy = a.y - b.y;
        const dist = Math.hypot(dx, dy);
        let big = null, small = null;
        if (a.radius > b.radius * 1.12) { big = a; small = b; }
        else if (b.radius > a.radius * 1.12) { big = b; small = a; }
        if (big && dist < big.radius * 0.92) {
          big.score += Math.max(2, Math.floor(small.score * 0.6) + 3);
          this.kill(small, big);
        }
      }
    }
  }

  kill(victim, killer) {
    victim.alive = false;
    // scatter a little food where it died
    for (let k = 0; k < 3; k++) {
      const id = uid();
      this.food.set(id, {
        id, x: clamp(victim.x + rnd(-30, 30), 20, WORLD.w - 20),
        y: clamp(victim.y + rnd(-30, 30), 20, WORLD.h - 20),
        sp: (Math.random() * 5) | 0, v: 2,
      });
    }
    if (victim.isBot) {
      this.players.delete(victim.id);
    } else if (victim.ws && victim.ws.readyState === 1) {
      send(victim.ws, { t: 'dead', by: killer ? killer.nick : '', score: victim.score });
    }
  }

  leaderboard() {
    return [...this.players.values()]
      .filter(p => p.alive)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map(p => ({ n: p.nick, s: Math.floor(p.score), bot: p.isBot ? 1 : 0 }));
  }

  // snapshot tailored to one viewer (culled to view box)
  snapshotFor(me) {
    const players = [];
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (Math.abs(p.x - me.x) > VIEW_W || Math.abs(p.y - me.y) > VIEW_H) continue;
      players.push({
        i: p.id, x: Math.round(p.x), y: Math.round(p.y),
        r: Math.round(p.radius), sp: p.sprite,
        n: p.nick, a: +p.angle.toFixed(2), b: p.isBot ? 1 : 0,
      });
    }
    const food = [];
    for (const f of this.food.values()) {
      if (Math.abs(f.x - me.x) > VIEW_W || Math.abs(f.y - me.y) > VIEW_H) continue;
      food.push({ i: f.id, x: Math.round(f.x), y: Math.round(f.y), sp: f.sp });
    }
    return {
      t: 'state',
      me: { x: Math.round(me.x), y: Math.round(me.y),
            r: Math.round(me.radius), s: Math.floor(me.score), alive: me.alive },
      players, food, lb: this.leaderboard(),
      pc: this.players.size,
    };
  }
}

/* ============================ server ================================== */
function startServer() {
const rooms = new Map();

function publicRoomList() {
  return [...rooms.values()].map(r => ({
    id: r.id, name: r.name,
    players: r.humanCount(), max: MAX_PLAYERS, total: r.players.size,
  })).sort((a, b) => b.players - a.players);
}

// always-available room so players can play instantly
const MAIN = new Room('main', '🌊 Main Reef', true);
rooms.set('main', MAIN);

/* ---- static file serving (handy for local dev; itch uses its own host) */
const CLIENT_DIR = path.join(__dirname, '..', 'client');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json' };

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  }
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.join(CLIENT_DIR, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(CLIENT_DIR)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.player = null;      // entity once in a room
  ws.roomId = null;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    switch (m.t) {
      case 'rooms':
        send(ws, { t: 'rooms', rooms: publicRoomList() });
        break;

      case 'create': {
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'Too many rooms, join one instead' });
        const name = (m.name || '').trim().slice(0, 22) || 'Room';
        const id = uid();
        const room = new Room(id, name);
        rooms.set(id, room);
        joinRoom(ws, room, m.nick);
        break;
      }

      case 'join': {
        const room = rooms.get(m.id);
        if (!room) return send(ws, { t: 'err', m: 'Room no longer exists' });
        if (room.humanCount() >= MAX_PLAYERS) return send(ws, { t: 'err', m: 'Room is full' });
        joinRoom(ws, room, m.nick);
        break;
      }

      case 'in': {                 // input: target world point
        const p = ws.player;
        if (p && p.alive) {
          p.tx = clamp(+m.x || p.x, 0, WORLD.w);
          p.ty = clamp(+m.y || p.y, 0, WORLD.h);
        }
        break;
      }

      case 'respawn': {
        const room = rooms.get(ws.roomId);
        if (room && ws.player && !ws.player.alive) {
          room.respawn(ws.player);
          send(ws, { t: 'spawned', world: WORLD, id: ws.player.id, sprite: ws.player.sprite });
        }
        break;
      }

      case 'leave':
        leaveRoom(ws);
        send(ws, { t: 'rooms', rooms: publicRoomList() });
        break;

      case 'ping':
        send(ws, { t: 'pong', now: m.now });
        break;
    }
  });

  ws.on('close', () => leaveRoom(ws));
  send(ws, { t: 'welcome', rooms: publicRoomList(), world: WORLD });
});

function joinRoom(ws, room, nick) {
  leaveRoom(ws);
  room.topUpBots();
  const ent = room.addPlayer({ id: 'p' + uid(), nick, ws });
  ws.player = ent; ws.roomId = room.id;
  send(ws, {
    t: 'joined', room: { id: room.id, name: room.name },
    world: WORLD, id: ent.id, sprite: ent.sprite,
  });
}

function leaveRoom(ws) {
  const room = rooms.get(ws.roomId);
  if (room && ws.player) {
    room.players.delete(ws.player.id);
    if (room.humanCount() === 0 && !room.persistent) room.emptySince = Date.now();
  }
  ws.player = null; ws.roomId = null;
}

/* ---- simulation loop ---- */
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.humanCount() > 0 || room.persistent) {
      room.topUpBots();
      room.step();
    }
  }
}, 1000 / SIM_HZ);

/* ---- network broadcast loop ---- */
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState !== 1 || !ws.player) continue;
    const room = rooms.get(ws.roomId);
    if (!room) continue;
    send(ws, room.snapshotFor(ws.player));
  }
}, 1000 / NET_HZ);

/* ---- room cleanup ---- */
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (!room.persistent && room.humanCount() === 0 &&
        room.emptySince && now - room.emptySince > 20000) {
      rooms.delete(id);
    }
  }
}, 5000);

/* ---- heartbeat: drop dead sockets (also keeps Render conn warm) ---- */
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { leaveRoom(ws); return ws.terminate(); }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignore */ }
  }
}, 25000);

httpServer.listen(PORT, () => {
  console.log(`Fish.io server listening on :${PORT}  (sim ${SIM_HZ}Hz / net ${NET_HZ}Hz)`);
});
} // end startServer

if (require.main === module) startServer();

module.exports = { Room, radiusFor, speedFor, WORLD, START_SCORE };
