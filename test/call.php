<?php
// Runs one function with arguments from the tests, or makes and removes a test database.
error_reporting(E_ALL);
set_error_handler(function ($no, $message, $file, $line) { throw new ErrorException($message, 0, $no, $file, $line); });
require __DIR__ . '/../public_html/app/site.php';

function database(array $c, bool $make): bool
{
    $db = new PDO('mysql:host=' . strtr($c['db_host'], [':' => ';port=']), $c['db_user'], $c['db_password']);
    $db->exec(($make ? 'CREATE DATABASE ' : 'DROP DATABASE IF EXISTS ') . "`{$c['db_name']}`");
    return true;
}

[$name, $args] = json_decode(stream_get_contents(STDIN), true);
echo json_encode($name(...$args));
