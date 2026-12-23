# vpropbets

A site for sharing bets with your stakers. You publish and settle in the admin panel (`/admin`), they follow along on the staker page (`/feed`).

## Put it on a web host

Any ordinary web host with PHP 8.1 or newer, MySQL and `.htaccess` works, for example Simply.com. There is nothing to install or build.

1. Copy `public_html/app/config.example.php` to `public_html/app/config.php`. Fill in the four database details from the control panel of the host, and a `setup_code` of your own.
2. Upload everything inside `public_html` to the folder of the same name on the host. The site needs a domain or a subdomain to itself. If the domain already has a site, make a subdomain with its own folder and upload to that folder.
3. Turn on https, and forced https, in the control panel.
4. Open `/setup` on your domain, enter the setup code and choose your site name and admin login.

The tables are made on the first visit. They are named `vpropbets_…`, so the database can be shared with another site.

**When you update the site**, upload the new files over the old ones, but keep your own `app/config.php`.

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

`public_html/app/spread.csv.php` holds your results from before the site: 24315 rows, of which 100 repeat an earlier row and are left out. The other 24215 bets are read in on the first visit and are part of the Spread. Under **Results → Earlier** you can check the totals, replace them with a new CSV file or remove them.

A file needs the columns Match, League, Date, Bet, Odds, Stake, Bookmaker and Result (the profit in units). To start without earlier results, delete the file before the first visit.

## Good to know

- No emails are sent. Invites and new passwords are links that you copy and send yourself. When a staker presses Forgot password, it shows up under Stakers.
- Locked out as admin? Write your email as `reset_admin` in `app/config.php` and open `/set-password?token=` followed by your setup code. Empty `reset_admin` again afterwards.
- To ping a Telegram channel when picks are published, create a bot with @BotFather, make it an admin of the channel, and fill in `telegram_bot_token`, `telegram_chat_id` and `site_url` in `app/config.php`.
- Everything is in the database. To back up, export it from the control panel of the host.

## For developers

No dependencies and no build step. `app/api.php` holds every rule, `app/bets.php` the bet format, `app/store.php` the database, `js/` and `shared/` the pages.

The tests need Node.js 22, PHP and a MySQL server where the user may create databases named `vpb_…`:

```bash
TEST_DB='user:password@127.0.0.1:3306' npm test
```

Without `TEST_DB` only the tests that need no database are run.
