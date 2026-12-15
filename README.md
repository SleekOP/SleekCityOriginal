<div align="center">

# 🏙️ SLEEK CITY

**A free 3D open-world driving game that runs in your browser — with online multiplayer.**

Drive the city, race your friends, beat checkpoint challenges and deliver cargo. Works on PC and on phones.

</div>

---

## ✨ Features

- 🚘 **Car Meet**: a relaxed online room (up to 20 players): real player names, no traffic, no races. Show off your car, park together, take photos
- 📸 **Photo mode** (`C` / 📸 button): hides the HUD, orbit or free camera, lens and zoom, saves a high-resolution screenshot with a small *SLEEK CITY / A game by Sleek.* watermark (works on desktop, Android and iPhone)
- 🎨 **Customization**: primary colour, secondary colour (side skirts and splitter), rim colour and a custom number plate, bought with credits. Live preview, price list, purchase confirmation, saved per car and shown to other players online
- 👍 **Car Meet extras**: 20 marked parking bays (you spawn parked in one), likes with a most-liked list, and a *photo moment* call that prompts everyone to take pictures
- 🏪 **Dealership**: sort by top speed or price, spec bars (speed, acceleration, handling), fuel type, clear prices
- 💰 **Earn while you drive**: 0.1 credits per second of real driving in free roam (never while stopped), shown in the HUD and saved
- 🧑‍✈️ **NPC drivers** sit in the traffic cars
- 🌍 **Online multiplayer**: public lobbies (up to 20 players) and private lobbies with a room code (up to 8)
- 🏁 **Races**: circuits with laps and sprints, shared countdown, live positions, results for everybody
- 🧭 **Route preview**: the glowing road line runs through the next gates, signs and a banner tell you *left / right / straight* **before** you reach a checkpoint
- ⏱️ **Checkpoint challenges** with lobby and global top-10 times
- 📦 **Delivery jobs** that pay cash
- 🚗 **15 cars** to buy and customise (colours, driver outfit), drift, headlights, boost, horn
- 💬 **Chat**, other players' cars, drivers and lights are synced
- 🎵 **Radio**: built-in stations, online radio, your own stream and LITT Live
- 🎮 **Gamepad support**: Xbox / PlayStation / Switch Pro and most controllers (analog steering, triggers, menus with the D-pad)
- ⛽ **Fuel & EV charging**: every car has a tank (petrol, diesel or electric). Park in the glowing bays at **Sleek Fuel** to refill, EV cars charge on the EV bays. Races and challenges don't use fuel
- 🛟 **Respawn on road**: `R` (phone: ↻ button, controller: D-pad up) puts you on the nearest road without touching your race, challenge or job progress
- 🚗 **15 cars** and **9 races**; test drives are offline only, online you drive the car you own
- 📈 FPS counter (Settings), night mode with enhanced graphics by default
- 🧍 Lively city: pedestrians queue at crossings and chat (70+ lines)
- 📱 **Made for phones**: two-thumb controls (steering pad + gas / brake / boost pad you can slide on), big readable radio panel, installable as an app (PWA)
- ⚡ **Fast start**: loading screen, self-hosted 3D engine, offline cache for repeat visits
- 🚫 No traffic during online races, so every race is fair

## 🎮 Controls

| | PC | Phone (landscape) |
|---|---|---|
| Drive | `W A S D` / arrow keys | left thumb: steer pad · right thumb: gas / brake |
| Boost | boost key (see in-game help) | ⚡ button above gas (slide up from gas) |
| Chat | `/` | chat button |
| Lobby & activities | `T` | 🌐 button |
| Player list | `L` | |
| Respawn on road | `R` | ↻ button |
| Photo mode | `C` | 📸 button |
| Next radio station | `N` | radio panel |
| Radio volume | `[` and `]` | radio panel |

**Controller:** left stick / D-pad steer · `RT` gas · `LT` brake · `A` boost · `B` handbrake · `X` horn · `Y` headlights · `LB` camera · `RB` next station · `Start` pause · `Back` map · right stick look · `L3` online panel · `R3` player list. Menus: D-pad + `A` / `B`.

The full list is in the game: **Menu → How to play & controls**.

## ▶️ Play locally (1 minute)

You only need [Node.js](https://nodejs.org) (LTS).

```bash
node dev-server.js
```

Open <http://localhost:8787>. Open it in **two tabs** to test multiplayer (each tab is one player). Friends on your Wi-Fi can join with `http://<your-computer-ip>:8787`.

## ☁️ Put it online (Cloudflare, free plan)

The game files **and** the multiplayer server run together as one Cloudflare Worker.

### Option A — from your computer (no GitHub needed)

```bash
npx wrangler@latest login
npx wrangler@latest deploy
```

Wrangler prints your link, e.g. `https://sleek-city-online.YOURNAME.workers.dev`.

### Option B — from GitHub (auto-deploys on every push)

1. Put this repository on GitHub.
2. Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → pick the repo.
3. Build command: *(leave empty)* · Deploy command: `npx wrangler deploy` → **Save and Deploy**.

### Your own domain

Cloudflare dashboard → your Worker → **Settings → Domains & Routes → Add → Custom domain**.
Then open `wrangler.jsonc` and put your address in `ALLOWED_ORIGINS` (for example `"https://yourdomain.com"`) so only your site can open game connections. Leaving it empty allows every site.

### Production does not need any dev server

The game always talks to the server it is hosted on (`wss://your-worker/ws/...`). A remembered `?server=` address is only used on GitHub Pages / local files, so an old test address can never hijack your Cloudflare site. Add `?server=reset` to the address to clear one.
The Worker was tested locally with `wrangler dev` (real Workers runtime): public lobbies, private lobbies, Car Meet and the lobby list all work without `dev-server.js`.

### Only want the game, no multiplayer?

The `public/` folder is a plain static website. You can host it anywhere (GitHub Pages, Cloudflare Pages, Netlify). Online play then needs a deployed Worker: open the game once with `?server=https://YOUR-WORKER.workers.dev` at the end of the address and it remembers it.

## 🗂️ What's in this repo

```
public/            the game (index.html, icons are built into it), self-hosted three.js, manifest.json, service worker, Cloudflare cache rules
src/worker.js      Cloudflare Worker + Durable Objects entry point
src/room.js        lobbies, races, challenges, deliveries (the server decides all results)
src/directory.js   public lobby list + global leaderboards
src/data.js        routes, depots, spawn points and limits (tune the game here)
dev-server.js      local test server (no dependencies)
wrangler.jsonc     Cloudflare configuration (free plan compatible)
```


## 👤 Accounts, cloud saves and developer mode (v3)

- **Login screen**: Continue as Guest, Continue with Google, Sign in with Email, Create Account. Registration is optional.
- **Guests** get a temporary name (`Guest_xxxxx`). When a guest creates an account it becomes the **same account**, so cars, money, mods, achievements and badges are kept (nothing is duplicated).
- **Usernames** are unique (case-insensitive), 3-16 letters / numbers / `_`, some names are reserved. You can change yours in the account panel (tap your name in the menu). Account IDs (`user_...`) never change.
- **Passwords** are hashed (PBKDF2-SHA256, per-user salt). Sessions use secure HTTP-only cookies. Login attempts are rate limited.
- **The server owns your progress** (Cloudflare D1): wallet, cars, customization, achievements, badges, statistics. The browser cannot set them. Money is stored as whole cents, so there are no rounding errors, and every amount on screen shows exactly two decimals.
- **Passive income**: 0.10 per second of real driving. The server measures the time, the browser only reports distance and seconds driven, replayed or too-early requests are refused, and standing still earns nothing.
- **Online jobs** are paid by the game server itself. Purchases and customization are priced and charged by the server.
- **Achievements / badges** (checked from server data): First Ride, Collector (5 cars), Full Garage (all cars), Fully Customised, Getting Paid (earn 10,000.00), Big Spender (spend 100,000.00), Millionaire (earn 1,000,000.00), Delivery Pro (deliver goods worth 50,000.00 through online jobs). Pick a badge in the account panel; it shows next to your name in the Car Meet list.
- **Without a database** (for example when you run `node dev-server.js`) the game falls back to the old local save in your browser.

## 🚀 Deploy step by step (no terminal needed)

You need a free GitHub account and a free Cloudflare account.

### 1. Put the files on GitHub
1. github.com → **New repository** → name it `sleek-city-online` → **Create repository**.
2. Click **uploading an existing file**. Open the unzipped folder and drag in everything **inside** it (`public`, `src`, `wrangler.jsonc`, `package.json`, `dev-server.js`, `README.md`). `package.json` must end up at the top of the repository, not inside another folder.
3. **Commit changes**.

### 2. Connect it to Cloudflare
1. dash.cloudflare.com → **Workers & Pages** → **Create** → **Import a repository** (connect GitHub, pick the repository).
2. Project name: `sleek-city-online`. Build command: leave **empty**. Deploy command: `npx wrangler deploy`. Click **Save and Deploy**.
3. The first deploy **creates the D1 database `sleek-city-db` automatically** (it is declared in `wrangler.jsonc`) and the Worker creates its own tables on first use. There is no migration to run.
4. When it finishes you get a link like `https://sleek-city-online.YOURNAME.workers.dev`. Open it: you should see the login screen.

*If the deploy log complains about the D1 database:* in Cloudflare go to **Storage & databases → D1 SQL database → Create database**, name it `sleek-city-db`, copy its ID, then on GitHub edit `wrangler.jsonc` and change the D1 line to `{ "binding": "DB", "database_name": "sleek-city-db", "database_id": "PASTE-THE-ID-HERE" }`.

### 3. Register your own account and find your ID
1. Open your game link → **Create Account** (choose your username, email, password).
2. Tap your name at the top right of the menu. The panel shows **Your permanent account ID** (`user_...`) with a **Copy** button.

### 4. Make that account the Developer
1. Cloudflare → **Workers & Pages** → your Worker → **Settings** → **Variables and Secrets** → **Add**.
2. Type: **Secret**. Name `DEVELOPER_USER_ID`, value = the account ID you copied. Save.
3. Add another **Secret**: name `DEVELOPER_SECRET`, value = your private activation code (type it yourself here; it is never stored in the game files). Save, then **Deploy** the changes.
4. Log out and in again. Join any lobby (or a Car Meet), open chat (`/`), type your activation code as a normal message and press Enter. The message is checked by the server, is **not** shown to other players and is **not** sent to chat. You get Developer Mode and a one-time **5,000,000.00** reward.
5. The **Developer panel** opens (and from your account panel any time Developer Mode is on): pick a connected player or type a username, pick a car, **Gift**, confirm. Everyone in that server sees the 🎁 **DEVELOPER GIFT** announcement and the recipient gets the car permanently.
6. Logging out ends Developer Mode. Only the account whose ID is in `DEVELOPER_USER_ID` can ever activate it, and the code alone is not enough.

### 5. Optional: Sign in with Google
1. console.cloud.google.com → create a project → **APIs & Services → OAuth consent screen** (External, fill the basic fields) → **Credentials → Create credentials → OAuth client ID → Web application**.
2. **Authorized redirect URI**: `https://YOUR-WORKER-LINK/api/auth/google/callback` (exactly, with your real link or custom domain).
3. Copy the Client ID and Client secret into two Cloudflare **Secrets**: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then deploy.
4. Test: log out, press **Continue with Google**. Without these secrets the button tells you Google sign-in is not configured.

### 6. Optional: password reset emails
Reset needs an email sender. The code supports [Resend](https://resend.com) (free tier): create an API key and verify a sender address, then add Secrets `RESEND_API_KEY` and `RESET_FROM` (for example `Sleek City <no-reply@yourdomain.com>`). Without them, "Forgot password?" answers that email is not configured.

### 7. Your own domain (optional)
Worker → **Settings → Domains & Routes → Add → Custom domain**. Then put it in `ALLOWED_ORIGINS` in `wrangler.jsonc` (for example `"https://yourdomain.com"`) to stop other sites from opening game connections.

## ✅ What was tested, and what was not

Tested (automatically, on the real Workers runtime with a local D1 database, and in a real headless browser):
registration, guest to account upgrade keeping the same ID, duplicate / reserved username refusal, login / logout, wrong-password refusal, versioned cloud saves (a stale device cannot overwrite newer data), the browser being unable to set money or cars, server pricing for cars and customization, three simultaneous purchases of one car (only one succeeds, charged once), passive earning rules and replay refusal, developer activation (wrong code, wrong account, right code), the one-time 5,000,000.00 reward, gifting, no duplicate ownership, the server-wide gift announcement reaching other players, players being unable to fake announcements, logout ending Developer Mode, the activation code never appearing in chat or in the page, public lobbies, private lobbies and Car Meet.

**Not tested live** (needs your credentials): Google sign-in and password-reset emails. They are implemented against the official APIs but have never been run against Google or an email provider.

**Known limits**: single-player pickup-mode delivery rewards and crash fines are reported by the browser and only capped by the server (the server cannot see single-player driving); online job rewards are fully server-paid. Races and challenges award score, not money. Achievements for races and single-player deliveries are not included because the server cannot verify them. The earlier open issues (challenge waypoint glitch, dealership floor circle) are still unresolved. NPC face models, black patches on some vehicles and NPC collision were not changed. Not tested on real phones, iPhone or gamepads.

## 🛡️ Fair play

The server checks checkpoint order, laps, finish order, times, deliveries and rewards, and rejects teleports and impossible speeds. It does not simulate full physics, so this is friends-and-fun level protection, not esports anti-cheat.

## 💡 Good to know

- Free-plan limits are set by Cloudflare and can change: see the [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) pages.
- Driving on a phone needs landscape. The game asks you to rotate when you start.
- 3D engine: [three.js](https://threejs.org) r128 (MIT licence), included in `public/vendor/`.

## 🙌 Credits

Game created by **Sleek**. Multiplayer, phone controls and polish added in v2.
