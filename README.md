# 🐟 Fish.io — multiplayer "eat & grow" browser game

A browser clone of *Fish Eat Fish / FeedingFrenzy.io*: swim around, eat smaller
fish and food to grow, avoid bigger fish. Real-time **multiplayer** with a
**named-room lobby**, AI bot fish so rooms are never empty, a live leaderboard
and a minimap.

The project has **two halves**:

| Folder | What it is | Where it runs |
|--------|------------|---------------|
| `client/` | The game (HTML5 + Canvas). Static files. | **itch.io** (or any static host) |
| `server/` | Authoritative game server (Node.js + WebSocket). | **Render.com** (or any Node host) |

> itch.io can only host static files — it can't run a server. So the game itself
> goes on itch.io, and the multiplayer brain runs on Render. The client connects
> to Render over a WebSocket. This is the normal way to ship a multiplayer .io game.

---

## 1. Try it locally first (recommended)

**Option A — with Node.js** ([Node 18+](https://nodejs.org)):

```bash
cd server
npm install
npm start
```

**Option B — with Docker** (from the project root):

```bash
docker compose up --build
```

Either way, open **http://localhost:3000**. The server also serves the client,
so everything runs from one command. Open a second tab (or another device on
your Wi-Fi via `http://YOUR-LOCAL-IP:3000`) to play together. Leave
`client/config.js` as `SERVER_URL: ''` for local play.

---

## 2. Deploy the server to Render (via Docker)

The repo ships a **Dockerfile** at the root, so Render builds and runs the
container — no Node config to fiddle with. The image bundles the server **and**
the static client, so the same URL can even serve the whole game.

1. Put this whole project in a **GitHub repo** (the repo root must contain
   `Dockerfile`, `render.yaml`, `client/`, `server/`).
2. Go to **https://render.com** → sign up.
3. Easiest: **New + → Blueprint** → pick your repo → **Apply**. Render reads
   `render.yaml` and creates a Docker web service automatically.
   *(Manual alternative: **New + → Web Service** → your repo → **Language: Docker**,
   Dockerfile path `./Dockerfile`, Health Check Path `/health`, Instance Free.)*
4. After it builds you'll get a URL like `https://fish-io-server.onrender.com`.
   Copy it.
5. Test it: visiting `https://your-app.onrender.com/health` should show `ok`
   (and the URL itself will load the game, since the image serves the client too).

> Render injects the `PORT` env var into the container; the server already reads
> it (`process.env.PORT`), so no extra config is needed.

**Free-tier note:** free Render services sleep after ~15 min idle, so the very
first player may wait ~30–50 s for it to wake up. After that it's instant. The
client already auto-reconnects if the connection drops.

---

## 3. Point the game at your server

Open **`client/config.js`** and paste your Render URL:

```js
window.FISH_CONFIG = {
  SERVER_URL: 'https://fish-io-server.onrender.com'   // your URL here
};
```

`https://` is fine — it's auto-converted to the secure `wss://` WebSocket.
This step is **required** before publishing, or the game on itch.io won't know
where to connect.

---

## 4. Publish the client to itch.io

1. **Zip the contents of `client/`** so that `index.html` is at the **top level
   of the zip** (select the files *inside* `client/`, not the folder itself).
   - On Windows: open `client/`, select all → right-click → *Send to → Compressed (zipped) folder*.
   - Or run the helper: `bash package-itch.sh` (creates `fish-io-itch.zip`).
2. On **itch.io** → *Upload new project*.
3. Set **Kind of project: HTML**.
4. Upload `fish-io-itch.zip` and tick **“This file will be played in the browser”**.
5. Set the embed size (e.g. **1280 × 720**) and tick **Fullscreen button** +
   **Mobile friendly**.
6. Save & view — share the link, friends join via the lobby. 🎉

---

## How to play

- **Move:** your fish follows the mouse / finger.
- **Eat:** touch any fish or pellet **smaller** than you to swallow it and grow.
- **Avoid:** fish noticeably bigger than you — they'll eat you.
- Bigger fish move **slower**, so size is a trade-off. Use the minimap (bottom-left).

## Lobby

- **Quick Play** drops you into the always-on **Main Reef**.
- **Create** makes your own named room (share the room — others see it in the list).
- The room list refreshes automatically.

---

## Tuning (optional)

Most knobs live at the top of `server/server.js`:

| Constant | Meaning |
|----------|---------|
| `WORLD` | arena size |
| `MAX_PLAYERS` | humans + bots per room |
| `BOTS_MIN` | minimum AI fish kept in a room |
| `FOOD_TARGET` | pellet count |
| `radiusFor()` / `speedFor()` | growth curve & how much speed you lose as you grow |

Sprites are in `client/assets/` (`fish_0..7.png`, `food_0..4.png`). They're
**original CC0 art** generated for this project — free to use/modify/ship,
including commercially. Want different fish? Drop in your own PNGs (face right,
transparent background) with the same filenames, or swap in the free
[Kenney Fish Pack](https://kenney.nl/assets/fish-pack) (also CC0) and rename them.

---

## Tech notes

- **Authoritative server:** all movement, eating and collisions are simulated
  server-side (30 Hz), so the game can't be cheated by editing the client.
- **State broadcast** at 20 Hz, **view-culled** per player (you only receive
  what's near you) to keep bandwidth low.
- **Client interpolation** smooths the 20 Hz updates to a fluid 60 fps.
- **Heartbeat ping/pong** + **auto-reconnect** survive idle disconnects.
- No build step, no framework, no database — just `ws` on the server and vanilla
  JS + Canvas on the client.
