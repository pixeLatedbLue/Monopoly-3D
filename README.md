# Monopoly 3D

Classic US Monopoly in a 3D diorama. Multiplayer in the browser: host makes a room, friends open the link.

- 2–8 players, official rules plus lobby toggles (Free Parking jackpot, $400 on GO, auctions, rent in jail, seating shuffle, starting cash)
- Trading with cards flying between players for everyone to see, mortgages, even-build houses/hotels, 32/12 bank supply, auctions, debt/bankruptcy, jail
- Server-side rules engine (clients can't cheat), real random dice, synced 3D throw on every screen
- Camera follows the moving piece on every screen; drag/pinch/scroll to orbit, pan and zoom

## Run locally

```
npm install
npm start          # http://localhost:3000   (PORT env overrides)
```

Open it, enter a name, **Create a game**, send the invite link. Same Wi-Fi: use `http://<your-LAN-IP>:3000/r/CODE`.

## Deploy free (Render)

1. Push this folder to a GitHub repo.
2. Render → New → **Web Service** → pick the repo. (`render.yaml` is included, or set manually.)
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check path: `/health`
   - Instance type: Free
3. Open the `onrender.com` URL. Share `https://<app>.onrender.com/r/CODE` links.

Free tier sleeps after ~15 min idle; first load after that takes ~30–60 s. Open the URL once before game night. Rooms live in memory, so a restart/redeploy ends running games.

## Deploy (Railway)

New Project → Deploy from GitHub repo → it detects Node, runs `npm start`. Generate a public domain in Settings → Networking. No extra config; `PORT` is injected.

## Layout

```
server/engine.js   rules engine (pure, no I/O)
server/server.js   HTTP + WebSocket, rooms, reconnect, AFK autopilot
server/cheat.js    reserved hook, currently inert
shared/            board data + rule checks, used by server and browser
public/            index.html, style.css, app.js (UI/animation), scene.js (Three.js)
test/              fuzz.js, scenarios.js, net.js   (npm test)
```

## Notes

- Disconnected players: seat is kept; after 20 s the server auto-plays them. Same device rejoins automatically (key in localStorage).
- Late joiners see the game as spectators.
- Cheat: see below.

## Hidden admin (trolling)

Only works for the player seated under the exact name **naval286** (case-insensitive). Nobody else ever receives any cheat data, and forced rolls/cards look like normal ones in every log and animation.

Unlock: join as `naval286`, **click your own name** (player card in game, or your row in the lobby), type the code `0105`. Your seat stays admin after reloads. Wrong code 5 times locks you out for a minute, doubling each time.

Change the name/code without editing files: env vars `ADMIN_NAME` and `ADMIN_KEY`. If the repo is public, anyone can read the defaults in `server/cheat.js`; set those env vars on Render for a private code.

1. **Steer dice:** tap any square on the board, then **🎯 Land here**. A small badge shows the target and distance (bottom-left; top-left on phones). Roll as usual:
   - 2–12 away: dice come out as exactly that number (non-doubles preferred).
   - Farther: it rolls doubles first (you go again) and finishes with the remainder. Max two doubles per turn, never a third, so very far targets finish next turn. It avoids stopping on Go To Jail and prefers stops that don't cost you rent.
   - In jail it rolls doubles to get you out.
   - The target clears when you land. ✕ on the badge cancels.
2. **Pick a card:** tap a Chance or Community Chest square → **🃏 Pick card** → choose one of the 16. That square becomes your target; when you draw from that deck you get that card (cards someone holds, like Get Out of Jail Free, are greyed out).
3. **Stealth:** click your name again to hide/show the badge and buttons (handy if friends can see your screen).
