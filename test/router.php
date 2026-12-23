<?php
// The site as the tests see it: settings and clock come from files, and every warning counts as an error.
error_reporting(E_ALL);
set_error_handler(function ($no, $message, $file, $line) { throw new ErrorException($message, 0, $no, $file, $line); });
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('/\.(css|js|svg|woff2)$/', $path) && is_file(__DIR__ . '/../public_html' . $path)) return false;
require __DIR__ . '/../public_html/app/site.php';
$dir = getenv('TEST_DIR');
serve(json_decode(file_get_contents("$dir/config.json"), true), fn () => (int) file_get_contents("$dir/clock"));
