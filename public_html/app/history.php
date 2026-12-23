<?php
// Earlier results from a spreadsheet, saved as CSV. They are kept apart from the bets
// published here. Result is the profit in units, and that number is used as it stands,
// so the totals follow the sheet even where a result was typed by hand.
declare(strict_types=1);

const COLUMNS = ['Match', 'League', 'Date', 'Bet', 'Odds', 'Stake', 'Bookmaker', 'Result'];

function readCsv(string $text): array
{
    $text = preg_replace('/^\x{feff}/u', '', str_replace("\r", '', $text));
    $head = strtok($text, "\n") ?: '';
    $cut = "\t";
    foreach ([';', ','] as $c) if (substr_count($head, $c) > substr_count($head, $cut)) $cut = $c;
    $file = fopen('php://temp', 'r+');
    fwrite($file, $text);
    rewind($file);
    $rows = [];
    while (($row = fgetcsv($file, null, $cut, '"', '')) !== false) $rows[] = $row;
    return $rows;
}

function sheetNumber(string $s): ?float
{
    return preg_match('/^[+-]?\d+(?:[.,]\d+)?$/D', $s) ? decimal($s) : null;
}

function realDate(string $s): bool
{
    return preg_match('/^(\d{4})-(\d\d)-(\d\d)$/D', $s, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
}

// Row numbers are the ones shown in the sheet, with the headings in row 1.
function readHistory(string $csv): array
{
    $notes = ['comma' => [], 'odd' => [], 'twice' => [], 'open' => []];
    if (!mb_check_encoding($csv, 'UTF-8')) return ['rows' => [], 'notes' => $notes, 'errors' => [['row' => 1, 'message' => 'Save the file as CSV with UTF-8 text.']]];
    $lines = readCsv($csv);
    $names = array_map(fn ($x) => mb_strtolower(squeeze($x ?? '')), array_shift($lines) ?? []);
    $at = array_map(fn ($c) => array_search(strtolower($c), $names, true), COLUMNS);
    $missing = array_values(array_filter(COLUMNS, fn ($c, $i) => $at[$i] === false, ARRAY_FILTER_USE_BOTH));
    if ($missing) return ['rows' => [], 'notes' => $notes, 'errors' => [['row' => 1, 'message' => 'The first row must hold the headings ' . implode(', ', COLUMNS) . '. Missing: ' . implode(', ', $missing) . '.']]];
    $rows = $errors = $seen = [];
    foreach ($lines as $i => $cells) {
        $row = $i + 2;
        $v = array_map(fn ($k) => squeeze($cells[$k] ?? ''), $at);
        if (implode('', $v) === '') continue;
        [$match, $league, $date, $bet, $o, $s, $bookmaker, $r] = $v;
        if ($r === '') { $notes['open'][] = $row; continue; }
        [$odds, $stake, $result] = [sheetNumber($o), sheetNumber($s), sheetNumber($r)];
        $wrong = match (true) {
            !preg_match('/^(.+?)(?:\s+[-–—]\s*|\s*[-–—]\s+)(.+)$/uD', $match) => "Match should look like \"Lens - Lyon\", not \"$match\".",
            !realDate($date) => "Date should look like 2026-06-01, not \"$date\".",
            $bet === '' => 'The bet is missing.',
            $bookmaker === '' => 'The bookmaker is missing.',
            !($odds > 1) => "Odds \"$o\" is not a number above 1.",
            !($stake > 0) => "Stake \"$s\" is not a number above 0.",
            $result === null => "Result \"$r\" is not a number.",
            default => '',
        };
        if ($wrong !== '') { $errors[] = ['row' => $row, 'message' => $wrong]; continue; }
        // The same match, date, bet, price, stake, bookmaker and result again is the same bet, pasted twice.
        $key = json_encode([$match, $date, $bet, $odds, $stake, $bookmaker, $result]);
        if (isset($seen[$key])) { $notes['twice'][] = $row; continue; }
        $seen[$key] = true;
        if (str_contains($o . $s . $r, ',')) $notes['comma'][] = $row;
        if ($result != 0 && abs($result + $stake) > 1e-9 && abs($result - $stake * ($odds - 1)) > 0.0051) $notes['odd'][] = $row;
        $rows[] = [$match, $league, $date, $bet, $odds, $stake, $bookmaker, $result];
    }
    if (!$rows && !$errors) $errors[] = ['row' => 2, 'message' => 'There are no bets with a result in this file.'];
    return ['rows' => $rows, 'errors' => $errors, 'notes' => $notes];
}
