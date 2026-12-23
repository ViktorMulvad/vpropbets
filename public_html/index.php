<?php
// Every page and every /api/ address comes through here. The rest is in the app folder.
// This file is kept simple, so that an old PHP version can still run it and say what is wrong.
ini_set('display_errors', '0');
ob_start();

$problem = '';
if (PHP_VERSION_ID < 80100) {
    $problem = 'This site needs PHP 8.1 or newer, and the web host uses PHP ' . PHP_VERSION . '. Choose a newer version in the control panel of the web host.';
} elseif (!extension_loaded('pdo_mysql') || !extension_loaded('mbstring')) {
    $problem = 'PHP is missing pdo_mysql or mbstring. Turn them on in the control panel of the web host.';
} elseif (!is_file(__DIR__ . '/app/config.php')) {
    $problem = 'app/config.php is missing. Copy app/config.example.php to app/config.php and fill it in.';
}
if ($problem === '') {
    try {
        $config = require __DIR__ . '/app/config.php';
        if (!is_array($config)) $problem = 'app/config.php is not filled in the right way. Compare it with app/config.example.php.';
    } catch (ParseError $e) {
        $problem = 'app/config.php cannot be read. Look at line ' . $e->getLine() . ' and the one above it. Often a quote or a comma is missing.';
    }
}
if ($problem !== '') {
    http_response_code(503);
    header('Content-Type: text/plain; charset=utf-8');
    exit($problem);
}

require __DIR__ . '/app/site.php';
serve($config);
