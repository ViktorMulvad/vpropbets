<?php
// Times are stored as UTC milliseconds and read in the site's time zone.
declare(strict_types=1);

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = 3600000;
const DAY = 24 * HOUR;

function validZone(mixed $tz): bool
{
    return is_string($tz) && in_array($tz, DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC), true);
}

function offsetAt(int $ms, string $tz): int
{
    static $zones = [];
    $zone = $zones[$tz] ??= new DateTimeZone($tz);
    return $zone->getOffset(new DateTimeImmutable('@' . (int) floor($ms / 1000))) * 1000;
}

function yearAt(int $ms, string $tz): int
{
    return (int) gmdate('Y', (int) floor(($ms + offsetAt($ms, $tz)) / 1000));
}

function toUtc(int $y, int $m, int $d, int $h, int $min, string $tz): int
{
    $wall = gmmktime($h, $min, 0, $m, $d, $y) * 1000;
    // Two passes settle the offset on days when the clocks change.
    $guess = $wall - offsetAt($wall, $tz);
    return $wall - offsetAt($guess, $tz);
}
