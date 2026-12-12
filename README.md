# CPU Repair Challenge

Browser-based 3D multiplayer PC repair race. Up to 20 players each get a private repair room and exactly 6 minutes.
Three.js client, Node.js + Socket.IO authoritative server. No database is needed: lobbies and leaderboards live in memory for the match.

## How a match works
1. Everyone joins with a username. Only the username **`Syahirah`** (exact spelling) becomes the host and sees **Start game**.
2. The host starts the match: a 4-second countdown, then every player is teleported into a separate room and the 6:00 clock starts.
3. Repair tasks (the checklist and the 0-100% meter are on screen):
   brush off grime, blow out dust, vacuum debris, reconnect two mis-plugged power cables, reseat two RAM sticks in the blue slots (rotate with `R`), reattach the graphics card, replace the burnt CPU fan, then power the PC on.
4. First to finish ranks highest; players who run out of time are listed below finishers. The final leaderboard is shown to everyone.
5. The host is an admin, not a competitor: spectate any player through their eyes, switch players (panel, `[` `]` or arrow keys), see everyone's progress, who leads, and a live feed of completed repairs.

**Controls:** `W A S D` move, mouse look, `1` brush, `2` air blower, `3` vacuum, `4` hands, hold left click to clean, click or `E` to pick up and place, `R` rotate, `Q` put the part back. Cleaning must go brush, then blower, then vacuum.

## Project structure
```
server/index.js      authoritative server: lobby, clock, task validation, leaderboard, host-only actions
public/index.html    UI shell          public/style.css   responsive UI
public/js/main.js    networking, screens, first-person controls, spectator mode
public/js/room.js    Three.js room, parts, tools, interaction state
public/js/audio.js   synthesized sound effects (no audio files)
render.yaml          Render blueprint
```

## Run locally
```bash
npm install
npm start            # http://localhost:3000
```
Open several tabs to test. Optional host PIN: `HOST_PIN=1234 npm start` (the host then types the PIN when joining as Syahirah).

## Put it on GitHub
```bash
git init
git add .
git commit -m "CPU Repair Challenge"
git branch -M main
git remote add origin https://github.com/<you>/cpu-repair-challenge.git
git push -u origin main
```

## Deploy on Render.com
**Blueprint:** Render dashboard, New, Blueprint, select the repo (it reads `render.yaml`).
**Or manually:** New, Web Service, connect the repo, then
- Runtime `Node`, Build command `npm install`, Start command `npm start`
- Health check path `/health`
- Environment: `NODE_VERSION=20`, and `HOST_PIN=<secret>` (recommended, so nobody else can claim the host name)

Open the `onrender.com` URL; WebSockets work out of the box. Notes:
- Run **one instance**: game state is in memory. Scaling out needs the Socket.IO Redis adapter plus shared state.
- The free plan sleeps when idle (first load can take about a minute); use Starter for live matches.

## Authority and anti-cheat
The server owns the lobby, clock, task order, progress %, finish times and ranking, and checks every claim (dependencies, plausible timing, deadline, rate limits). Hands-on physics (scrubbing, blowing, dragging parts) runs in each player's browser, so the server cannot see inside a room, only validate its claims. Full server-side physics would be a larger rewrite.

## Tuning
Task list and weights: `TASKS` in `server/index.js`. Duration: `DURATION`. Dirt amounts and part layout: `public/js/room.js`.
