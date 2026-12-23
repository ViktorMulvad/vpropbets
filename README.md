# vpropbets

A site for sharing bets with your stakers. You publish and settle in the admin panel (`/admin`), they follow along on the staker page (`/feed`).

## Start it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is nothing else to install.

```bash
npm start
```

The first time, the terminal prints a setup code. Open `http://localhost:3000/setup`, enter the code and choose your site name and admin login.

## Daily use

1. **Publish**: paste the list, check the preview, press Publish. If a line does not fit the format, nothing is published and you are told which line it is.
2. **Results**: after the match, type the final count (for example 11 fouls). Every bet on that count is settled, including for stakers who took another line. You can also press Won, Lost or Void.
3. **Stakers**: approve people who signed up, or create an invite link and send it to them.

### The bet format

```
Frosinone - Lecce
Thu 29 Oct, 18:30

Frosinone under 12.5 Fouls @ 1.95 (1.25u)
Betano · Model odds: 1.55 · Min odds: 1.78
Tracked
```

- `Tracked` is optional. It puts the bet on your own My bets. Your stakers only see Tracked on bets they track themselves.
- The year is worked out from the weekday. For matches more than half a year old, write it: `Wed 29 Oct 2025, 18:30`.
- The format does not name the league, so it is guessed from the teams. If it is wrong or empty, set it in the preview. It is remembered for those teams.
- Bet builders are written with `&`: `Athletic Club over 15.5 Shots & Real Betis under 11.5 Shots @ 3.4 (1u)`.

## Earlier results

`history/spread.csv` holds your results from before the site: 24315 rows, of which 100 repeat an earlier row and are left out. The other 24215 bets are read in the first time the site starts and are part of the Spread. Under **Results → Earlier** you can check the totals, replace them with a new CSV file or remove them.

A file needs the columns Match, League, Date, Bet, Odds, Stake, Bookmaker and Result (the profit in units). To start without earlier results, delete the file before the first start.

## Put it online

Any host that runs one Node process (or the `Dockerfile`) and has a **persistent disk** works, for example Railway, Fly.io, Render or your own server. Hosts without a disk, such as Vercel or Netlify, do not.

| Setting | What it does |
| --- | --- |
| `SITE_URL` | The public address, like `https://tips.example.com`. Use https, so logins are protected. |
| `TRUST_PROXY=1` | Set this when the host puts its own proxy in front, which the ones above do. |
| `DB_FILE` | Where the data is kept. Default `data/vpropbets.db`. Must be on the persistent disk. |
| `PORT` | Default 3000. Most hosts set it themselves. |
| `SETUP_CODE` | Your own setup code in place of a random one. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Pings your Telegram channel when picks are published. Create a bot with @BotFather and make it an admin of the channel. |

For example on Railway:

1. Create a project from the GitHub repository. The `Dockerfile` is used as it is.
2. Add a volume to the service with the mount path `/app/data`.
3. Generate a domain, then set `SITE_URL` to it (with https) and `TRUST_PROXY` to `1`.
4. Open the log, copy the setup code, and go to `/setup` on your domain.

Run one copy at a time. Everything is in the database file (plus its `-wal` file while running): to back up, stop the site and copy the `data` folder.

## Good to know

- No emails are sent. Invites and new passwords are links that you copy and send yourself. When a staker presses Forgot password, it shows up under Stakers.
- Locked out as admin? Start once with `RESET_ADMIN=you@example.com npm start` and open the link it prints.

## For developers

No dependencies and no build step. `lib/api.js` holds every rule, `public/shared/` the bet format and the maths, `public/js/` the pages. Run the tests with `npm test`.
