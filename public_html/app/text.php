<?php
// Small helpers for text and numbers. No extension besides mbstring is needed.
declare(strict_types=1);

// Every kind of blank, also the ones that come along when text is pasted from a web page.
const BLANK = '[\s\x{00a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]';

const ACCENTS = [
    'a' => 'àáâãäåāăąǎǟǡǻȁȃȧḁạảấầẩẫậắằẳẵặ', 'b' => 'ḃḅḇ', 'c' => 'çćĉċčḉ', 'd' => 'ďḋḍḏḑḓ', 'e' => 'èéêëēĕėęěȅȇȩḕḗḙḛḝẹẻẽếềểễệ',
    'f' => 'ḟ', 'g' => 'ĝğġģǧǵḡ', 'h' => 'ĥȟḣḥḧḩḫẖ', 'i' => 'ìíîïĩīĭįǐȉȋḭḯỉị', 'j' => 'ĵǰ', 'k' => 'ķǩḱḳḵ', 'l' => 'ĺļľḷḹḻḽ',
    'm' => 'ḿṁṃ', 'n' => 'ñńņňǹṅṇṉṋ', 'o' => 'òóôõöōŏőơǒǫǭȍȏȫȭȯȱṍṏṑṓọỏốồổỗộớờởỡợøǿ', 'p' => 'ṕṗ', 'r' => 'ŕŗřȑȓṙṛṝṟ', 's' => 'śŝşšșṡṣṥṧṩ',
    't' => 'ţťțṫṭṯṱẗ', 'u' => 'ùúûüũūŭůűųưǔǖǘǚǜȕȗṳṵṷṹṻụủứừửữự', 'v' => 'ṽṿ', 'w' => 'ŵẁẃẅẇẉẘ', 'x' => 'ẋẍ', 'y' => 'ýÿŷȳẏẙỳỵỷỹ', 'z' => 'źżžẑẓẕ',
    'ae' => 'æǽǣ',
];

function squeeze(string $s): string
{
    return trim(preg_replace('/' . BLANK . '+/u', ' ', $s), ' ');
}

function trimmed(string $s): string
{
    return preg_replace('/^' . BLANK . '+|' . BLANK . '+$/uD', '', $s);
}

// Lower case without accents, so "Köln" and "koln" are the same.
function plain(string $s): string
{
    static $map = null;
    if ($map === null) {
        foreach (ACCENTS as $letter => $forms) foreach (mb_str_split($forms) as $f) $map[$f] = $letter;
    }
    return strtr(preg_replace('/[\x{0300}-\x{036f}]/u', '', mb_strtolower($s)), $map);
}

function teamKey(?string $name): string
{
    static $known = [];
    return $known[$name ?? ''] ??= trim(preg_replace('/[^a-z0-9]+/', ' ', plain($name ?? '')), ' ');
}

function byName(string $a, string $b): int
{
    return strcmp(plain($a), plain($b)) ?: strcmp($a, $b);
}

// 1.95 and 2, never 2.0.
function num(int|float $x): string
{
    return json_encode($x);
}

function units(float $x): string
{
    $r = floor(($x + ($x <=> 0) * 1e-9) * 100 + 0.5) / 100;
    return num($r == 0 ? 0 : $r) . 'u';
}
