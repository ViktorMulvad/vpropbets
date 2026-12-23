<?php
// Every rule of the app lives here, with no knowledge of HTTP.
declare(strict_types=1);

const SESSION_DAYS = 60; // without a visit; every visit in the last half renews it
const RESULTS = ['pending', 'won', 'lost', 'void'];

final class Refused extends Exception
{
}

function refuse(int $status, string $message): never
{
    throw new Refused($message, $status);
}

function text(mixed $v, int $max, string $label, bool $required = true): string
{
    $s = is_string($v) ? trimmed($v) : '';
    if ($required && $s === '') refuse(400, "$label is missing.");
    if (mb_strlen($s) > $max) refuse(400, "$label is too long ($max characters at most).");
    return $s;
}

function number(mixed $v, string $label, float $min = 0, float $max = 1e6, bool $above = false): int|float
{
    if (is_string($v)) $v = is_numeric($s = str_replace(',', '.', trimmed($v))) ? $s + 0 : null;
    if ((!is_int($v) && !is_float($v)) || !is_finite($v) || $v < $min || $v > $max || ($above && $v == $min)) {
        refuse(400, "$label must be a number " . ($above ? 'above ' : 'of at least ') . num($min) . '.');
    }
    return $v;
}

function email(mixed $v): string
{
    $s = mb_strtolower(text($v, 200, 'Email'));
    if (!preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/D', $s)) refuse(400, 'That email address does not look right.');
    return $s;
}

function password(mixed $v): string
{
    if (!is_string($v) || mb_strlen($v) < 8) refuse(400, 'Use a password of at least 8 characters.');
    if (mb_strlen($v) > 200) refuse(400, 'That password is too long.');
    return $v;
}

function safeLink(mixed $v, string $label, bool $required = false): string
{
    $s = text($v, 500, $label, $required);
    if ($s !== '' && !preg_match('~^https://\S+$~iD', $s)) refuse(400, "$label must start with https://");
    return $s;
}

function names(mixed $v): array
{
    $words = array_filter(is_array($v) ? $v : [], 'is_string');
    return array_slice(array_map(fn ($x) => mb_substr($x, 0, 80), array_values($words)), 0, 100);
}

function optional(mixed $v, string $label): int|float|null
{
    return $v === '' || $v === null ? null : number($v, $label);
}

// bcrypt reads no more than 72 bytes, so it gets a digest of fixed length instead.
function digestOf(string $password): string
{
    return base64_encode(hash('sha384', $password, true));
}

function hashPassword(string $password): string
{
    return password_hash(digestOf($password), PASSWORD_BCRYPT, ['cost' => 12]);
}

// With no stored hash it still does the work, so timing does not reveal who has an account.
function rightPassword(mixed $password, ?string $stored): bool
{
    $ok = password_verify(digestOf(is_string($password) ? $password : ''), $stored ?? '$2y$12$R1xIVn.Q7wa8Grjfsbd/iedW7WXs1fLcDZZcTMS5LU49.f8mFYQJ2');
    return $ok && $stored !== null;
}

function token(int $bytes): string
{
    return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
}

final class Api
{
    public array $alerts = []; // messages for Telegram, sent once the request is answered
    private array $routes = [];
    private ?array $settings = null;

    // `now` gives the time in milliseconds. `setup_code` and `reset_admin` come from config.php.
    public function __construct(private Store $store, private array $config, private Closure $now)
    {
        $this->openRoutes();
        $this->memberRoutes();
        $this->adminRoutes();
    }

    private function now(): int
    {
        return ($this->now)();
    }

    private function settings(): array
    {
        return $this->settings ??= ($this->store->get('meta', 'settings') ?? []) + DEFAULT_SETTINGS;
    }

    private function learned(): array
    {
        return $this->store->get('meta', 'teams')['leagues'] ?? [];
    }

    private function byEmail(string $email): ?array
    {
        foreach ($this->store->all('users') as $u) if ($u['email'] === $email) return $u;
        return null;
    }

    private function admins(): array
    {
        return array_filter($this->store->all('users'), fn ($u) => $u['role'] === 'admin');
    }

    private function publicUser(?array $u): ?array
    {
        if (!$u) return null;
        $filters = ($u['filters'] ?? []) + ['bookmakers' => [], 'leagues' => [], 'markets' => [], 'minEv' => $this->settings()['recommendedEv'], 'minOdds' => null, 'maxOdds' => null, 'minUnits' => 0];
        return ['id' => $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role'], 'status' => $u['status'], 'filters' => $filters];
    }

    private function publicSettings(?array $u): array
    {
        $open = ['siteName', 'tagline', 'contact', 'signup', 'timeZone'];
        $member = ['recommendedEv', 'telegramLink', 'tools', 'faq'];
        return array_intersect_key($this->settings(), array_flip($u && $u['status'] === 'active' ? [...$open, ...$member] : $open));
    }

    private function publicBet(array $b): array
    {
        $keys = ['id', 'board', 'home', 'away', 'kickoff', 'league', 'selection', 'side', 'line', 'market', 'legs', 'odds', 'units', 'bookmaker', 'modelOdds', 'minOdds', 'result'];
        return array_intersect_key($b, array_flip($keys));
    }

    // ---- sign-in -------------------------------------------------------------

    private function attempt(string $key, int $max): void
    {
        if ($this->store->attempt($key, $this->now(), 15 * 60000) > $max) refuse(429, 'Too many attempts. Wait 15 minutes and try again.');
    }

    private function startSession(array $user): array
    {
        $now = $this->now();
        foreach ($this->store->all('sessions') as $s) if ($s['expires'] < $now) $this->store->del('sessions', $s['id']);
        $token = token(32);
        $this->store->put('sessions', ['id' => hash('sha256', $token), 'userId' => $user['id'], 'expires' => $now + SESSION_DAYS * DAY]);
        return ['token' => $token, 'maxAge' => 400 * 86400];
    }

    private function endSessions(string $userId, ?string $exceptId = null): void
    {
        foreach ($this->store->all('sessions', $userId) as $s) if ($s['id'] !== $exceptId) $this->store->del('sessions', $s['id']);
    }

    private function userFor(?string $token): array
    {
        $now = $this->now();
        $s = $token ? $this->store->get('sessions', hash('sha256', $token)) : null;
        if (!$s || $s['expires'] < $now) return [null, null];
        $user = $this->store->get('users', $s['userId']);
        if (!$user || $user['status'] === 'blocked') return [null, null];
        if ($s['expires'] - $now < SESSION_DAYS / 2 * DAY) $this->store->change('sessions', ['expires' => $now + SESSION_DAYS * DAY] + $s);
        return [$user, $s['id']];
    }

    private function passwordLink(array $user): string
    {
        foreach ($this->store->all('resets') as $r) if ($r['userId'] === $user['id'] || $r['expires'] < $this->now()) $this->store->del('resets', $r['id']);
        $token = token(24);
        $this->store->put('resets', ['id' => hash('sha256', $token), 'userId' => $user['id'], 'expires' => $this->now() + 7 * DAY]);
        return "/set-password?token=$token";
    }

    private function session(?array $user): array
    {
        $unseen = 0;
        if (($user['status'] ?? '') === 'active') foreach ($this->store->all('events') as $e) if ($e['at'] > ($user['seenAt'] ?? 0)) $unseen++;
        return ['user' => $this->publicUser($user), 'settings' => $this->publicSettings($user), 'setupNeeded' => !$this->admins(), 'now' => $this->now(), 'unseen' => $unseen];
    }

    private function welcome(array $user): array
    {
        $start = $this->startSession($user);
        return $this->session($user) + ['$session' => $start];
    }

    private function newUser(array $body, string $role, string $status, bool $withPassword = true): array
    {
        return [
            'id' => token(9), 'name' => text($body['name'] ?? null, 80, 'Name'), 'email' => email($body['email'] ?? null),
            'hash' => $withPassword ? hashPassword(password($body['password'] ?? null)) : null,
            'role' => $role, 'status' => $status, 'createdAt' => $this->now(), 'seenAt' => $this->now(),
        ];
    }

    // ---- bets ----------------------------------------------------------------

    private function bets(?string $board = null): array
    {
        return array_values(array_filter($this->store->all('bets'), fn ($b) => empty($b['removed']) && ($board === null || $b['board'] === $board)));
    }

    // Two bets are the same when this matches and kickoff is less than 36 hours apart.
    private static function sameKey(array $b): string
    {
        return implode('|', [$b['board'], teamKey($b['home']), teamKey($b['away']), teamKey($b['bookmaker']), mb_strtolower(betTitle($b))]);
    }

    private function preview(array $body): array
    {
        $now = $this->now();
        $board = ($body['board'] ?? '') === 'markets' ? 'markets' : 'picks';
        $raw = is_string($body['text'] ?? null) ? $body['text'] : '';
        if (strlen($raw) > 200000) refuse(400, 'That is too much text for one go. Split it up.');
        $parsed = parseBets($raw, $now, $this->settings()['timeZone']);
        $learned = $this->learned();
        $known = [];
        $find = function (array $b, string $as) use (&$known) {
            foreach ($known[self::sameKey($b)] ?? [] as [$at, $what]) if ($what === $as && abs($at - $b['kickoff']) < 36 * HOUR) return true;
            return false;
        };
        $kickoffs = array_filter(array_column($parsed['matches'], 'kickoff'));
        if ($kickoffs) foreach ($this->bets() as $b) {
            if ($b['kickoff'] > min($kickoffs) - 36 * HOUR && $b['kickoff'] < max($kickoffs) + 36 * HOUR) $known[self::sameKey($b)][] = [$b['kickoff'], 'published'];
        }
        foreach ($parsed['matches'] as $i => &$m) {
            $chosen = is_array($body['leagues'] ?? null) ? $body['leagues'][$i] ?? null : null;
            $m['league'] = is_string($chosen) ? trimmed(mb_substr($chosen, 0, 80)) : guessLeague($m['home'], $m['away'], $learned);
            $m['started'] = $m['kickoff'] !== null && $m['kickoff'] <= $now;
            foreach ($m['bets'] as &$b) {
                $b['duplicate'] = null;
                if ($b['bookmaker'] === null || $m['kickoff'] === null) continue;
                $full = ['home' => $m['home'], 'away' => $m['away'], 'kickoff' => $m['kickoff'], 'board' => $board] + $b;
                $b['duplicate'] = $find($full, 'published') ? 'published' : ($find($full, 'repeated') ? 'repeated' : null);
                $known[self::sameKey($full)][] = [$m['kickoff'], 'repeated'];
            }
            unset($b);
        }
        unset($m);
        return $parsed + ['board' => $board];
    }

    private function saveBet(array $patch, array $bet): void
    {
        $this->store->put('bets', ['updatedAt' => $this->now()] + $patch + $bet);
    }

    private function touchBoard(string $board): void
    {
        $this->store->put('meta', [$board => $this->now()] + ($this->store->get('meta', 'boards') ?? ['id' => 'boards']));
    }

    private function events(): array
    {
        $all = $this->store->all('events');
        usort($all, fn ($a, $b) => $b['at'] <=> $a['at']);
        return $all;
    }

    private function event(string $type, string $message): void
    {
        $this->store->put('events', ['id' => token(9), 'type' => $type, 'message' => $message, 'at' => $this->now()]);
        foreach (array_slice($this->events(), 50) as $e) $this->store->del('events', $e['id']);
    }

    private function trackRow(array $t, array $b): array
    {
        return [
            'id' => $t['id'], 'betId' => $b['id'], 'bookmaker' => $t['bookmaker'], 'odds' => $t['odds'], 'line' => $t['line'], 'units' => $t['units'],
            'published' => ['bookmaker' => $b['bookmaker'], 'odds' => $b['odds'], 'line' => $b['line'], 'units' => $b['units']],
            'source' => $b['board'] === 'picks' ? 'Published picks' : 'Own picks',
            'override' => $t['result'], 'result' => trackResult($t, $b),
        ] + $this->publicBet($b);
    }

    private function trackFields(array $body, array $bet): array
    {
        return [
            'bookmaker' => text($body['bookmaker'] ?? null, 40, 'Bookmaker'),
            'odds' => number($body['odds'] ?? null, 'Odds', 1, 1000, true),
            'units' => number($body['units'] ?? null, 'Stake', 0, 1000, true),
            'line' => $bet['legs'] ? null : number($body['line'] ?? $bet['line'], 'Line', 0, 1000),
        ];
    }

    // ---- earlier results -------------------------------------------------------
    // Results from before the site, kept in documents of their own. An empty source means they
    // are the site's own picks; otherwise the Spread says where they come from.

    private function historyInfo(): ?array
    {
        $x = $this->store->get('history', 'info');
        return empty($x['count']) ? null : ['source' => $x['source'], 'version' => $x['version'], 'count' => $x['count']];
    }

    private function saveHistory(string $source, array $rows, ?array $notes): void
    {
        $this->store->put('history', ['id' => 'info', 'source' => $source, 'version' => token(9), 'count' => count($rows), 'notes' => $notes]);
        $this->store->put('history', ['id' => 'rows', 'rows' => $rows]);
    }

    private function importHistory(mixed $source, string $csv): ?array
    {
        ['rows' => $rows, 'errors' => $errors, 'notes' => $notes] = readHistory($csv);
        if ($errors) {
            $more = count($errors) - 1;
            refuse(400, "Row {$errors[0]['row']}: {$errors[0]['message']}" . ($more ? " $more more row" . ($more > 1 ? 's' : '') . ' cannot be read.' : ''));
        }
        $this->saveHistory(text($source, 60, 'Name', false), $rows, $notes);
        return $this->historyInfo();
    }

    // Read in once, when the site is new. After that it is looked after under Results.
    public function firstHistory(string $csv): void
    {
        $this->store->tx(fn () => $this->store->get('history', 'info') || $this->importHistory('', $csv));
    }

    // ---- routes --------------------------------------------------------------
    // access: 'open' anyone, 'member' signed in and approved, 'admin'.
    // how: 'read', 'write' (runs alone, all of it or nothing) or 'own' (looks after its own writes,
    // because working out a password takes a while and nobody else should wait for that).

    private function on(string $access, string $method, string $pattern, string $how, Closure $run): void
    {
        $this->routes[] = [$access, $method, '#^' . preg_replace('/:(\w+)/', '(?<$1>[\w-]+)', $pattern) . '$#D', $how, $run];
    }

    public function handle(string $method, string $path, array $body, ?string $token, string $ip): array
    {
        try {
            foreach ($this->routes as [$access, $verb, $pattern, $how, $run]) {
                if ($verb !== $method || !preg_match($pattern, $path, $params)) continue;
                $answer = function () use ($access, $run, $body, $token, $ip, $params) {
                    [$user, $sessionId] = $this->userFor($token);
                    if ($access !== 'open') {
                        if (!$user) refuse(401, 'Log in to continue.');
                        if ($user['status'] !== 'active') refuse(403, 'Your account is waiting for approval.');
                        if ($access === 'admin' && $user['role'] !== 'admin') refuse(403, 'Only an admin can do that.');
                    }
                    return $run((object) ['user' => $user, 'sessionId' => $sessionId, 'body' => $body, 'id' => $params['id'] ?? '', 'ip' => $ip]);
                };
                $out = $how === 'write' ? $this->store->tx($answer) : $answer();
                $reply = ['status' => 200, 'data' => array_diff_key($out, ['$session' => 1])];
                return array_key_exists('$session', $out) ? $reply + ['session' => $out['$session']] : $reply;
            }
            refuse(404, 'Not found.');
        } catch (Refused $e) {
            $this->alerts = [];
            return ['status' => $e->getCode(), 'data' => ['error' => $e->getMessage()]];
        }
    }

    private function openRoutes(): void
    {
        $this->on('open', 'GET', '/api/session', 'read', fn ($r) => $this->session($r->user));

        $this->on('open', 'POST', '/api/setup', 'own', function ($r) {
            $taken = 'This site already has an admin. Log in instead.';
            if ($this->admins()) refuse(409, $taken);
            $code = trim((string) ($this->config['setup_code'] ?? ''));
            if (strlen($code) < 8) refuse(409, 'Write a setup_code of at least 8 characters in app/config.php first.');
            $this->attempt("setup:$r->ip", 10);
            if (!hash_equals($code, text($r->body['code'] ?? null, 200, 'Setup code'))) refuse(403, 'That setup code is not right. It is the setup_code in app/config.php.');
            $u = $this->newUser($r->body, 'admin', 'active');
            $siteName = text($r->body['siteName'] ?? null, 40, 'Site name');
            return $this->store->tx(function () use ($u, $siteName, $taken) {
                if ($this->admins()) refuse(409, $taken);
                $this->store->put('users', $u);
                $this->store->put('meta', ['id' => 'settings', 'siteName' => $siteName] + ($this->store->get('meta', 'settings') ?? []));
                $this->settings = null;
                return $this->welcome($u);
            });
        });

        $this->on('open', 'POST', '/api/signup', 'own', function ($r) {
            if (!$this->admins()) refuse(409, 'The site is not set up yet.');
            if ($this->settings()['signup'] === 'closed') refuse(403, 'Sign up is closed. Ask for an invite.');
            $this->attempt("signup:$r->ip", 10);
            $u = $this->newUser($r->body, 'staker', 'pending');
            return $this->store->tx(function () use ($u) {
                if ($this->byEmail($u['email'])) refuse(409, 'There is already an account with that email. Log in instead.');
                $this->store->put('users', $u);
                return $this->welcome($u);
            });
        });

        $this->on('open', 'POST', '/api/login', 'own', function ($r) {
            $mail = email($r->body['email'] ?? null);
            $this->attempt("login:$r->ip:$mail", 10);
            $this->attempt("login:$r->ip", 60);
            $u = $this->byEmail($mail);
            if (!rightPassword($r->body['password'] ?? null, $u['hash'] ?? null)) refuse(401, 'Wrong email or password.');
            $this->store->forgive($this->now(), "login:$r->ip:$mail", "login:$r->ip");
            return $this->store->tx(function () use ($u) {
                $now = $this->store->get('users', $u['id']);
                if (!$now || $now['status'] === 'blocked') refuse(403, 'This account no longer has access.');
                if ($now['hash'] !== $u['hash']) refuse(401, 'Wrong email or password.');
                return $this->welcome($now);
            });
        });

        $this->on('open', 'POST', '/api/logout', 'write', function ($r) {
            if ($r->sessionId) $this->store->del('sessions', $r->sessionId);
            return ['ok' => true, '$session' => null];
        });

        $this->on('open', 'POST', '/api/forgot', 'own', function ($r) {
            $mail = email($r->body['email'] ?? null);
            $this->attempt("forgot:$r->ip", 10);
            $this->store->tx(function () use ($mail) {
                if ($u = $this->byEmail($mail)) $this->store->put('users', ['resetAskedAt' => $this->now()] + $u);
            });
            return ['ok' => true]; // same answer whether or not the account exists
        });

        $this->on('open', 'POST', '/api/set-password', 'own', function ($r) {
            $gone = 'This link has expired or was already used. Ask for a new one.';
            $token = is_string($r->body['token'] ?? null) ? $r->body['token'] : '';
            // Locked out: with reset_admin in config.php the setup code works as that admin's link.
            $code = trim((string) ($this->config['setup_code'] ?? ''));
            $locked = trim((string) ($this->config['reset_admin'] ?? ''));
            if ($locked !== '') $this->attempt("reset:$r->ip", 20);
            $byCode = $locked !== '' && strlen($code) >= 8 && hash_equals($code, $token);
            $find = function () use ($byCode, $locked, $token) {
                if ($byCode) return $this->byEmail(mb_strtolower($locked));
                $link = $this->store->get('resets', hash('sha256', $token));
                return $link && $link['expires'] > $this->now() ? $this->store->get('users', $link['userId']) : null;
            };
            $u = $find();
            if (!$u || $u['status'] === 'blocked') refuse(400, $gone);
            $hash = hashPassword(password($r->body['password'] ?? null));
            return $this->store->tx(function () use ($find, $gone, $token, $hash) {
                $u = $find(); // again, in case the link was used in the meantime
                if (!$u || $u['status'] === 'blocked') refuse(400, $gone);
                $this->store->del('resets', hash('sha256', $token));
                $this->endSessions($u['id']);
                $u = ['hash' => $hash, 'resetAskedAt' => null] + $u;
                $this->store->put('users', $u);
                return $this->welcome($u);
            });
        });

        $this->on('open', 'POST', '/api/me/password', 'own', function ($r) {
            if (!$r->user) refuse(401, 'Log in first.');
            $key = "pw:$r->ip:{$r->user['id']}";
            $this->attempt($key, 10);
            if (!rightPassword($r->body['current'] ?? null, $r->user['hash'])) refuse(403, 'Your current password is not right.');
            $this->store->forgive($this->now(), $key);
            $hash = hashPassword(password($r->body['password'] ?? null));
            $this->store->tx(function () use ($r, $hash) {
                $u = $this->store->get('users', $r->user['id']) ?? refuse(401, 'Log in first.');
                $this->store->put('users', ['hash' => $hash] + $u);
                $this->endSessions($u['id'], $r->sessionId);
            });
            return ['ok' => true];
        });
    }

    private function memberRoutes(): void
    {
        $this->on('member', 'GET', '/api/feed', 'read', function ($r) {
            $mine = array_column($this->store->all('tracks', $r->user['id']), null, 'betId');
            $all = $this->bets();
            $live = array_values(array_filter($all, fn ($b) => $b['kickoff'] > $this->now()));
            usort($live, fn ($a, $b) => $a['kickoff'] <=> $b['kickoff'] ?: byName($a['home'], $b['home']) ?: $a['order'] <=> $b['order']);
            $distinct = function (string $key) use ($all) {
                $names = array_values(array_unique(array_filter(array_column($all, $key))));
                usort($names, 'byName');
                return $names;
            };
            return [
                'bets' => array_map(function ($b) use ($mine) {
                    $t = $mine[$b['id']] ?? null;
                    return $this->publicBet($b) + ['track' => $t ? array_intersect_key($t, ['id' => 1, 'bookmaker' => 1, 'odds' => 1, 'line' => 1, 'units' => 1]) : null];
                }, $live),
                'updated' => $this->store->get('meta', 'boards') ?? (object) [],
                'options' => ['bookmakers' => $distinct('bookmaker'), 'leagues' => $distinct('league'), 'markets' => $distinct('market')],
                'now' => $this->now(),
            ];
        });

        $this->on('member', 'GET', '/api/history', 'read', function ($r) {
            $info = $this->store->get('history', 'info');
            $out = ['source' => $info['source'] ?? '', 'rows' => $this->store->get('history', 'rows')['rows'] ?? []];
            return $r->user['role'] === 'admin' ? $out + ['notes' => $info['notes'] ?? null] : $out;
        });

        $this->on('member', 'GET', '/api/spread', 'read', function () {
            $bets = $this->bets('picks');
            usort($bets, fn ($a, $b) => $b['kickoff'] <=> $a['kickoff'] ?: $b['publishedAt'] <=> $a['publishedAt'] ?: $a['order'] <=> $b['order']);
            return ['history' => $this->historyInfo(), 'bets' => array_map($this->publicBet(...), $bets)];
        });

        $this->on('member', 'GET', '/api/tracks', 'read', function ($r) {
            $bets = $this->store->betsTrackedBy($r->user['id']);
            $rows = array_map(fn ($t) => $this->trackRow($t, $bets[$t['betId']]), $this->store->all('tracks', $r->user['id']));
            usort($rows, fn ($a, $b) => $b['kickoff'] <=> $a['kickoff'] ?: byName($a['home'], $b['home']));
            return ['bets' => $rows];
        });

        $this->on('member', 'POST', '/api/tracks', 'write', function ($r) {
            $betId = is_string($r->body['betId'] ?? null) ? $r->body['betId'] : '';
            $bet = $this->store->get('bets', $betId);
            if (!$bet || !empty($bet['removed'])) refuse(404, 'That bet is no longer on the feed.');
            if ($bet['kickoff'] <= $this->now()) refuse(409, 'That match has kicked off, so the bet can no longer be tracked.');
            if (in_array($betId, array_column($this->store->all('tracks', $r->user['id']), 'betId'), true)) refuse(409, 'You already track this bet.');
            $t = ['id' => token(9), 'userId' => $r->user['id'], 'betId' => $betId] + $this->trackFields($r->body, $bet) + ['result' => null, 'createdAt' => $this->now()];
            $this->store->put('tracks', $t);
            return $this->trackRow($t, $bet);
        });

        $mine = function ($r) {
            $t = $this->store->get('tracks', $r->id);
            return $t && $t['userId'] === $r->user['id'] ? $t : refuse(404, 'That tracked bet no longer exists.');
        };
        $this->on('member', 'PATCH', '/api/tracks/:id', 'write', function ($r) use ($mine) {
            $t = $mine($r);
            $bet = $this->store->get('bets', $t['betId']);
            if (array_key_exists('result', $r->body)) {
                $result = $r->body['result'];
                if ($result !== null && !in_array($result, RESULTS, true)) refuse(400, 'Unknown result.');
                $t['result'] = $result === 'pending' ? null : $result;
            }
            if (array_key_exists('odds', $r->body)) $t = $this->trackFields($r->body, $bet) + $t;
            $this->store->put('tracks', $t);
            return $this->trackRow($t, $bet);
        });
        $this->on('member', 'DELETE', '/api/tracks/:id', 'write', function ($r) use ($mine) {
            $this->store->del('tracks', $mine($r)['id']);
            return ['ok' => true];
        });

        $this->on('member', 'GET', '/api/events', 'write', function ($r) {
            $seenAt = $r->user['seenAt'] ?? 0;
            $this->store->put('users', ['seenAt' => $this->now()] + $r->user);
            return ['events' => array_map(fn ($e) => $e + ['fresh' => $e['at'] > $seenAt], array_slice($this->events(), 0, 12))];
        });

        $this->on('member', 'POST', '/api/feedback', 'write', function ($r) {
            $this->store->put('feedback', ['id' => token(9), 'userId' => $r->user['id'], 'name' => $r->user['name'], 'email' => $r->user['email'], 'message' => text($r->body['message'] ?? null, 4000, 'Your feedback'), 'at' => $this->now(), 'done' => false]);
            return ['ok' => true];
        });

        $this->on('member', 'PATCH', '/api/me/filters', 'write', function ($r) {
            $b = $r->body;
            $saved = ['filters' => [
                'bookmakers' => names($b['bookmakers'] ?? null), 'leagues' => names($b['leagues'] ?? null), 'markets' => names($b['markets'] ?? null),
                'minEv' => optional($b['minEv'] ?? null, 'Minimum EV') ?? 0,
                'minOdds' => optional($b['minOdds'] ?? null, 'Lowest odds'), 'maxOdds' => optional($b['maxOdds'] ?? null, 'Highest odds'),
                'minUnits' => optional($b['minUnits'] ?? null, 'Minimum units') ?? 0,
            ]] + $r->user;
            $this->store->put('users', $saved);
            return $this->session($saved);
        });
    }

    // ---- admin ---------------------------------------------------------------

    private function leagueNames(): array
    {
        return array_values(array_unique(array_filter([...leagueList(), ...array_values($this->learned()), ...array_column($this->store->all('bets'), 'league')])));
    }

    private function find(string $coll, string $id, string $what): array
    {
        return $this->store->get($coll, $id) ?? refuse(404, "That $what no longer exists.");
    }

    private function adminRoutes(): void
    {
        $this->on('admin', 'POST', '/api/admin/history', 'write', fn ($r) => $this->importHistory($r->body['source'] ?? '', is_string($r->body['csv'] ?? null) ? $r->body['csv'] : ''));
        $this->on('admin', 'PATCH', '/api/admin/history', 'write', function ($r) {
            if (!$this->historyInfo()) refuse(404, 'There are no earlier results.');
            $this->store->put('history', ['source' => text($r->body['source'] ?? null, 60, 'Name', false)] + $this->store->get('history', 'info'));
            return $this->historyInfo();
        });
        $this->on('admin', 'DELETE', '/api/admin/history', 'write', function () {
            $this->saveHistory('', [], null);
            return [];
        });

        $this->on('admin', 'GET', '/api/admin/counts', 'read', function () {
            $now = $this->now();
            $count = fn ($coll, $test) => count(array_filter($this->store->all($coll), $test));
            return [
                'live' => $count('bets', fn ($b) => empty($b['removed']) && $b['kickoff'] > $now),
                'toSettle' => $count('bets', fn ($b) => empty($b['removed']) && $b['result'] === 'pending' && $b['kickoff'] <= $now),
                'waiting' => $count('users', fn ($u) => $u['status'] === 'pending' || (!empty($u['resetAskedAt']) && $u['status'] === 'active')),
                'feedback' => $count('feedback', fn ($f) => !$f['done']),
            ];
        });

        $this->on('admin', 'POST', '/api/admin/preview', 'read', fn ($r) => $this->preview($r->body) + ['leagueNames' => $this->leagueNames()]);

        $this->on('admin', 'POST', '/api/admin/publish', 'write', function ($r) {
            $p = $this->preview($r->body);
            if ($p['errors']) refuse(400, "Line {$p['errors'][0]['line']}: {$p['errors'][0]['message']}");
            $now = $this->now();
            $remember = $this->learned();
            $order = count($this->store->all('bets'));
            $added = $upcoming = $total = $written = 0;
            foreach ($p['matches'] as $m) {
                if ($m['league'] !== '' && !in_array($m['league'], CUPS, true)) {
                    foreach ([$m['home'], $m['away']] as $t) if (guessLeague($t, $t, $remember) !== $m['league']) $remember[teamKey($t)] = $m['league'];
                }
                foreach ($m['bets'] as $b) {
                    $written++;
                    if ($b['duplicate']) continue;
                    $bet = [
                        'id' => token(9), 'board' => $p['board'], 'home' => $m['home'], 'away' => $m['away'], 'kickoff' => $m['kickoff'], 'league' => $m['league'],
                        'selection' => $b['selection'], 'side' => $b['side'], 'line' => $b['line'], 'market' => $b['market'], 'legs' => $b['legs'],
                        'odds' => $b['odds'], 'units' => $b['units'], 'bookmaker' => $b['bookmaker'], 'modelOdds' => $b['modelOdds'], 'minOdds' => $b['minOdds'],
                        'result' => 'pending', 'actual' => null, 'order' => $order + $added, 'publishedAt' => $now,
                    ];
                    $this->store->put('bets', $bet);
                    $added++;
                    if ($bet['kickoff'] > $now) { $upcoming++; $total += $bet['units']; }
                    if ($b['tracked']) {
                        $this->store->put('tracks', ['id' => token(9), 'userId' => $r->user['id'], 'betId' => $bet['id'], 'bookmaker' => $b['bookmaker'], 'odds' => $b['odds'], 'line' => $b['line'], 'units' => $b['units'], 'result' => null, 'createdAt' => $now]);
                    }
                }
            }
            if (!$added) refuse(409, 'All of these bets are already published.');
            $this->store->put('meta', ['id' => 'teams', 'leagues' => $remember]);
            $this->touchBoard($p['board']);
            if ($upcoming) {
                $picks = $p['board'] === 'picks';
                $message = "$upcoming new " . ($picks ? 'pick' : 'market') . ($upcoming === 1 ? '' : 's') . ' published' . ($picks ? ', ' . units($total) . ' in total' : '');
                $this->event('publish', $message);
                if ($picks) $this->alerts[] = $message;
            }
            return ['added' => $added, 'upcoming' => $upcoming, 'skipped' => $written - $added];
        });

        $this->on('admin', 'GET', '/api/admin/bets', 'read', function () {
            $followers = $this->store->trackedPer('bet_id');
            $bets = $this->store->all('bets');
            usort($bets, fn ($a, $b) => $a['order'] <=> $b['order']);
            return [
                'bets' => array_map(fn ($b) => $this->publicBet($b) + ['actual' => $b['actual'], 'removed' => !empty($b['removed']), 'publishedAt' => $b['publishedAt'], 'order' => $b['order'], 'trackedBy' => (int) ($followers[$b['id']] ?? 0)], $bets),
                'now' => $this->now(), 'leagueNames' => $this->leagueNames(), 'history' => $this->historyInfo(),
            ];
        });

        // results: { betId: 'won' | 'lost' | 'void' | 'pending' }, actuals: { betId: number }
        $this->on('admin', 'POST', '/api/admin/settle', 'write', function ($r) {
            $now = $this->now();
            $changes = [];
            $pairs = fn ($key) => is_array($r->body[$key] ?? null) ? $r->body[$key] : [];
            foreach ($pairs('actuals') as $betId => $value) {
                $bet = $this->find('bets', (string) $betId, 'bet');
                $actual = number($value, 'Final count', 0, 5000);
                if ($bet['legs']) refuse(400, 'A bet builder has no single final count. Mark it won, lost or void.');
                if ($bet['kickoff'] > $now) refuse(409, 'That match has not kicked off yet.');
                $changes[$betId] = [$bet, ['result' => judge($bet['side'], $bet['line'], $actual), 'actual' => $actual]];
            }
            foreach ($pairs('results') as $betId => $result) {
                if (!in_array($result, RESULTS, true)) refuse(400, 'Unknown result.');
                $bet = $this->find('bets', (string) $betId, 'bet');
                // Before kickoff only a void makes sense, for a match that is called off.
                if ($bet['kickoff'] > $now && ($result === 'won' || $result === 'lost')) refuse(409, 'That match has not kicked off yet.');
                $changes[$betId] = [$bet, ['result' => $result, 'actual' => null]];
            }
            if (!$changes) refuse(400, 'Nothing to settle.');
            $fresh = false;
            foreach ($changes as [$bet, $patch]) {
                $fresh = $fresh || ($bet['result'] === 'pending' && $patch['result'] !== 'pending' && $bet['board'] === 'picks');
                $this->saveBet($patch + ['settledAt' => $patch['result'] === 'pending' ? null : $now], $bet);
            }
            if ($fresh) {
                $last = $this->events()[0] ?? null;
                // Settling match by match should read as one notice, not ten.
                if ($last && $last['type'] === 'settle' && $now - $last['at'] < HOUR) $this->store->del('events', $last['id']);
                $this->event('settle', 'New results are in the Spread');
            }
            return ['settled' => count($changes)];
        });

        $this->on('admin', 'PATCH', '/api/admin/bets/:id', 'write', function ($r) {
            $bet = $this->find('bets', $r->id, 'bet');
            $b = $r->body;
            $patch = [];
            if (array_key_exists('removed', $b)) $patch['removed'] = $b['removed'] === true;
            if (array_key_exists('odds', $b)) {
                $patch += [
                    'odds' => number($b['odds'], 'Odds', 1, 1000, true),
                    'units' => number($b['units'] ?? null, 'Stake', 0, 1000, true),
                    'modelOdds' => number($b['modelOdds'] ?? null, 'Model odds', 1, 1000, true),
                    'minOdds' => number($b['minOdds'] ?? null, 'Min odds', 1, 1000),
                    'bookmaker' => text($b['bookmaker'] ?? null, 40, 'Bookmaker'),
                    'league' => text($b['league'] ?? null, 60, 'League', false),
                    'kickoff' => (int) number($b['kickoff'] ?? null, 'Kickoff', 0, 1e14),
                ];
                if (!$bet['legs']) {
                    $patch['line'] = number($b['line'] ?? null, 'Line', 0, 1000);
                    if ($bet['actual'] !== null) $patch['result'] = judge($bet['side'], $patch['line'], $bet['actual']);
                }
                // Kickoff and league belong to the match, so they follow to its other bets.
                foreach ($this->store->all('bets') as $x) {
                    if ($x['id'] !== $bet['id'] && $x['home'] === $bet['home'] && $x['away'] === $bet['away'] && $x['kickoff'] === $bet['kickoff']) {
                        $this->saveBet(['kickoff' => $patch['kickoff'], 'league' => $patch['league']], $x);
                    }
                }
            }
            $this->saveBet($patch, $bet);
            if (max($bet['kickoff'], $patch['kickoff'] ?? 0) > $this->now()) $this->touchBoard($bet['board']);
            return ['ok' => true];
        });

        $this->on('admin', 'GET', '/api/admin/users', 'read', function () {
            $tracked = $this->store->trackedPer('user_id');
            $users = array_map(fn ($u) => [
                'id' => $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role'], 'status' => $u['status'], 'createdAt' => $u['createdAt'],
                'invited' => !$u['hash'], 'resetAsked' => !empty($u['resetAskedAt']), 'tracked' => (int) ($tracked[$u['id']] ?? 0),
            ], $this->store->all('users'));
            usort($users, fn ($a, $b) => ($b['status'] === 'pending') <=> ($a['status'] === 'pending') ?: byName($a['name'], $b['name']));
            return ['users' => $users];
        });
        $this->on('admin', 'POST', '/api/admin/users', 'write', function ($r) {
            $u = $this->newUser($r->body, 'staker', 'active', false);
            if ($this->byEmail($u['email'])) refuse(409, 'There is already an account with that email.');
            $this->store->put('users', $u);
            return ['link' => $this->passwordLink($u)];
        });
        $this->on('admin', 'POST', '/api/admin/users/:id/link', 'write', function ($r) {
            $u = $this->find('users', $r->id, 'account');
            if ($u['status'] === 'blocked') refuse(409, 'Give this account access again first.');
            $this->store->put('users', ['resetAskedAt' => null] + $u);
            return ['link' => $this->passwordLink($u)];
        });
        $this->on('admin', 'PATCH', '/api/admin/users/:id', 'write', function ($r) {
            $u = $this->find('users', $r->id, 'account');
            $next = $u;
            foreach (['status' => ['active', 'blocked'], 'role' => ['admin', 'staker']] as $key => $allowed) {
                if (empty($r->body[$key])) continue;
                if (!in_array($r->body[$key], $allowed, true)) refuse(400, "Unknown $key.");
                $next[$key] = $r->body[$key];
            }
            if ($u['id'] === $r->user['id']) refuse(409, 'You cannot change your own access.');
            $this->store->put('users', $next);
            if ($next['status'] === 'blocked') $this->endSessions($u['id']);
            return ['ok' => true];
        });
        $this->on('admin', 'DELETE', '/api/admin/users/:id', 'write', function ($r) {
            $u = $this->find('users', $r->id, 'account');
            if ($u['id'] === $r->user['id']) refuse(409, 'You cannot delete your own account.');
            foreach (['sessions', 'tracks', 'resets'] as $coll) foreach ($this->store->all($coll, $u['id']) as $x) $this->store->del($coll, $x['id']);
            $this->store->del('users', $u['id']);
            return ['ok' => true];
        });

        $this->on('admin', 'GET', '/api/admin/feedback', 'read', function () {
            $all = $this->store->all('feedback');
            usort($all, fn ($a, $b) => $a['done'] <=> $b['done'] ?: $b['at'] <=> $a['at']);
            return ['feedback' => $all];
        });
        $this->on('admin', 'PATCH', '/api/admin/feedback/:id', 'write', function ($r) {
            $this->store->put('feedback', ['done' => ($r->body['done'] ?? null) === true] + $this->find('feedback', $r->id, 'message'));
            return ['ok' => true];
        });

        $this->on('admin', 'GET', '/api/admin/settings', 'read', fn () => $this->settings());
        $this->on('admin', 'PUT', '/api/admin/settings', 'write', function ($r) {
            $b = $r->body;
            $list = fn ($key, $max, $each) => array_map(fn ($x) => $each(is_array($x) ? $x : []), array_slice(array_values(is_array($b[$key] ?? null) ? $b[$key] : []), 0, $max));
            if (!validZone($b['timeZone'] ?? null)) refuse(400, 'Unknown time zone. Use a name like Europe/Copenhagen.');
            $this->store->put('meta', [
                'id' => 'settings',
                'siteName' => text($b['siteName'] ?? null, 40, 'Site name'),
                'tagline' => text($b['tagline'] ?? null, 200, 'Tagline', false),
                'contact' => text($b['contact'] ?? null, 200, 'Contact', false),
                'timeZone' => $b['timeZone'],
                'recommendedEv' => number($b['recommendedEv'] ?? null, 'Recommended EV', 0, 500),
                'signup' => ($b['signup'] ?? '') === 'closed' ? 'closed' : 'approval',
                'telegramLink' => safeLink($b['telegramLink'] ?? null, 'Telegram link'),
                'tools' => $list('tools', 12, fn ($t) => ['title' => text($t['title'] ?? null, 60, 'Tool title'), 'text' => text($t['text'] ?? null, 160, 'Tool text', false), 'url' => safeLink($t['url'] ?? null, 'Tool link', true)]),
                'faq' => $list('faq', 40, fn ($f) => ['q' => text($f['q'] ?? null, 160, 'Question'), 'a' => text($f['a'] ?? null, 2000, 'Answer')]),
            ]);
            $this->settings = null;
            return $this->settings();
        });
    }
}
