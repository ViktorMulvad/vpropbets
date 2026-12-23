<?php
// Reads the fixed bet format:
//
//   Frosinone - Lecce
//   Thu 29 Oct, 18:30
//
//   Frosinone under 12.5 Fouls @ 1.95 (1.25u)
//   Betano · Model odds: 1.55 · Min odds: 1.78
//   Tracked                                        (optional)
//
// Anything that does not fit is reported with its line number, never guessed at.
declare(strict_types=1);

const NUMBER = '(\d+(?:[.,]\d+)?)';
const DATE_LINE = '/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:\s+(\d{4}))?,?\s+(\d{1,2}):(\d{2})$/iD';
const BET_LINE = '/^(.+?)\s*@\s*' . NUMBER . '\s*\(' . NUMBER . '\s*u\)$/iuD';
const LEG = '/^(.+?)\s+(over|under)\s+' . NUMBER . '\s+(.+)$/iuD';
const DETAIL_LINE = '/^(.+?)\s*[·•|]\s*(?:Bet builder\s*[·•|]\s*)?Model odds:\s*' . NUMBER . '\s*[·•|]\s*Min odds:\s*' . NUMBER . '$/iuD';
const MATCH_LINE = '/^(.+?)\s+[-–—]\s+(.+)$/uD';

function decimal(string $s): float
{
    return (float) str_replace(',', '.', $s);
}

function readLegs(string $text): ?array
{
    // Split on " & ", but keep an "&" that belongs to a team name.
    $legs = [];
    $held = '';
    foreach (explode(' & ', $text) as $piece) {
        $held = $held !== '' ? "$held & $piece" : $piece;
        if (preg_match(LEG, $held, $m)) {
            $market = trim($m[4]);
            $legs[] = ['selection' => trim($m[1]), 'side' => strtolower($m[2]), 'line' => decimal($m[3]), 'market' => mb_strtoupper(mb_substr($market, 0, 1)) . mb_substr($market, 1)];
            $held = '';
        }
    }
    return $held !== '' || !$legs ? null : $legs;
}

// The format has no year. The weekday decides it: of last, this and next year,
// take the closest date that falls on the weekday that was written. A date more
// than half a year off is a mistyped weekday. Older matches can be written with
// the year: Wed 29 Oct 2025, 20:45.
function resolveKickoff(string $line, int $now, string $tz): array
{
    preg_match(DATE_LINE, $line, $m);
    $weekday = array_search(ucfirst(strtolower(substr($m[1], 0, 3))), DAYS, true);
    $month = array_search(ucfirst(strtolower(substr($m[3], 0, 3))), MONTHS, true) + 1;
    [$day, $hour, $minute] = [(int) $m[2], (int) $m[5], (int) $m[6]];
    if ($hour > 23 || $minute > 59) return ['error' => 'That time does not exist.'];
    $year = yearAt($now, $tz);
    $dates = [];
    foreach ($m[4] !== '' ? [(int) $m[4]] : [$year - 1, $year, $year + 1] as $y) {
        if (!checkdate($month, $day, $y)) continue;
        $dates[] = ['y' => $y, 'weekday' => (int) gmdate('w', gmmktime(0, 0, 0, $month, $day, $y)), 'at' => toUtc($y, $month, $day, $hour, $minute, $tz)];
    }
    usort($dates, fn ($a, $b) => abs($a['at'] - $now) <=> abs($b['at'] - $now));
    if (!$dates) return ['error' => 'That date does not exist.'];
    foreach ($dates as $d) {
        if ($d['weekday'] === $weekday && ($m[4] !== '' || abs($d['at'] - $now) < 200 * DAY)) return ['kickoff' => $d['at']];
    }
    return ['error' => "$day " . MONTHS[$month - 1] . " {$dates[0]['y']} is a " . DAYS[$dates[0]['weekday']] . ', not a ' . DAYS[$weekday] . '.'];
}

function parseBets(string $text, int $now, string $tz): array
{
    $lines = [];
    foreach (explode("\n", str_replace(["\r\n", "\r"], "\n", $text)) as $i => $t) {
        $t = squeeze(preg_replace('/[\x{200b}\x{feff}]/u', '', $t));
        if ($t !== '') $lines[] = ['no' => $i + 1, 'text' => $t];
    }
    $matches = $errors = [];
    $match = $bet = null; // objects, so they can be filled in after they are added to the list
    $skip = false;        // a bet line was already reported, so its details line is not reported too

    $fail = function (array $line, string $message) use (&$errors) { $errors[] = ['line' => $line['no'], 'text' => $line['text'], 'message' => $message]; };
    $failBet = function (array $line, string $message) use ($fail, &$skip, &$match) { $fail($line, $message); $skip = true; if ($match) $match->bad = true; };
    $closeBet = function () use ($fail, &$bet) {
        if ($bet && $bet->modelOdds === null && !$bet->broken) $fail($bet->src, 'The "Bookmaker · Model odds · Min odds" line is missing under this bet.');
        $bet = null;
    };
    $closeMatch = function () use ($closeBet, $fail, &$match) {
        $closeBet();
        if ($match && !$match->bets && !$match->bad) $fail($match->src, 'No bets found under this match.');
    };

    for ($i = 0; $i < count($lines); $i++) {
        $line = $lines[$i];
        $next = $lines[$i + 1] ?? null;
        $t = $line['text'];
        if (preg_match(BET_LINE, $t, $m)) {
            $closeBet();
            $skip = false;
            $legs = readLegs($m[1]);
            if (!$legs) { $failBet($line, 'Expected "Team over/under line market" before the @.'); continue; }
            [$odds, $stake] = [decimal($m[2]), decimal($m[3])];
            if (!$match) { $failBet($line, 'This bet has no match above it.'); continue; }
            if (!($odds > 1)) { $failBet($line, 'Odds must be above 1.'); continue; }
            if (!($stake > 0)) { $failBet($line, 'The stake must be above 0u.'); continue; }
            $bet = (object) ((count($legs) === 1 ? $legs[0] + ['legs' => null] : ['selection' => null, 'side' => null, 'line' => null, 'market' => 'Bet builder', 'legs' => $legs]) + [
                'odds' => $odds, 'units' => $stake, 'bookmaker' => null, 'modelOdds' => null, 'minOdds' => null, 'tracked' => false, 'warnings' => [], 'src' => $line, 'broken' => false,
            ]);
            $teams = array_map('mb_strtolower', [$match->home, $match->away, 'Total']);
            foreach ($legs as $leg) {
                if (!in_array(mb_strtolower($leg['selection']), $teams, true)) $bet->warnings[] = "\"{$leg['selection']}\" is not one of the two teams.";
            }
            $match->bets[] = $bet;
        } elseif (preg_match(DETAIL_LINE, $t, $m)) {
            if ($skip) continue;
            if (!$bet || $bet->modelOdds !== null) { $fail($line, 'This line has no bet directly above it.'); continue; }
            [$bet->bookmaker, $bet->modelOdds, $bet->minOdds] = [trim($m[1]), decimal($m[2]), decimal($m[3])];
            if (!($bet->modelOdds > 1)) $fail($line, 'Model odds must be above 1.');
            if ($bet->odds < $bet->minOdds) $bet->warnings[] = 'Published at ' . num($bet->odds) . ', below its min odds of ' . num($bet->minOdds) . '.';
        } elseif (strtolower($t) === 'tracked') {
            if ($bet) $bet->tracked = true; elseif (!$skip) $fail($line, '"Tracked" has no bet above it.');
        } elseif ($next && preg_match(DATE_LINE, $next['text']) && preg_match(MATCH_LINE, $t, $m)) {
            $closeMatch();
            $skip = false;
            $match = (object) ['home' => trim($m[1]), 'away' => trim($m[2]), 'kickoff' => null, 'bets' => [], 'warning' => null, 'src' => $line, 'bad' => false];
            $matches[] = $match;
            $when = resolveKickoff($next['text'], $now, $tz);
            $i++;
            if (isset($when['error'])) { $fail($next, $when['error']); $match->bad = true; } else $match->kickoff = $when['kickoff'];
        } elseif (preg_match(DATE_LINE, $t)) {
            $fail($line, 'Expected "Home - Away" on the line above the date.');
        } elseif (str_contains($t, '@')) {
            $closeBet();
            $failBet($line, 'Expected "Team over/under line market @ odds (units)", like "… @ 1.95 (1.25u)".');
        } elseif ($bet && $bet->modelOdds === null && !$bet->broken) {
            $bet->broken = true;
            $fail($line, 'Expected "Bookmaker · Model odds: 1.55 · Min odds: 1.78" under the bet.');
        } else {
            $fail($line, preg_match(MATCH_LINE, $t) ? 'Expected the date on the next line, like "Thu 29 Oct, 18:30".' : 'This line does not fit the bet format.');
        }
    }
    $closeMatch();
    if (!$lines) $errors[] = ['line' => 0, 'text' => '', 'message' => 'Paste your bets first.'];
    usort($errors, fn ($a, $b) => $a['line'] <=> $b['line']);

    $matches = array_map(function ($m) use ($now) {
        if ($m->kickoff !== null && abs($m->kickoff - $now) > 120 * DAY) $m->warning = 'This date is more than four months away. Check the day and weekday.';
        $bets = array_map(fn ($b) => ['lineNo' => $b->src['no']] + array_diff_key((array) $b, ['src' => 1, 'broken' => 1]), $m->bets);
        return ['bets' => $bets] + array_diff_key((array) $m, ['src' => 1, 'bad' => 1]);
    }, $matches);
    return ['matches' => $matches, 'errors' => $errors];
}

function betTitle(array $b): string
{
    return implode(' & ', array_map(fn ($l) => "{$l['selection']} {$l['side']} " . num($l['line']) . " {$l['market']}", ($b['legs'] ?? null) ?: [$b]));
}

function judge(string $side, float $line, float $actual): string
{
    if ($actual === $line) return 'void';
    return ($actual > $line) === ($side === 'over') ? 'won' : 'lost';
}

// A staker can take another line than the published one, so the published
// verdict only carries over when it also decides the staker's line.
function trackResult(array $track, array $bet): string
{
    if ($track['result']) return $track['result'];
    if ($bet['result'] === 'pending') return 'pending';
    if (($bet['legs'] ?? null) || $track['line'] === null || $track['line'] == $bet['line']) return $bet['result'];
    if ($bet['actual'] !== null) return judge($bet['side'], $track['line'], $bet['actual']);
    if ($bet['result'] === 'void') return 'void';
    $easier = $bet['side'] === 'under' ? $track['line'] > $bet['line'] : $track['line'] < $bet['line'];
    return ($bet['result'] === 'won') === $easier ? $bet['result'] : 'pending';
}
