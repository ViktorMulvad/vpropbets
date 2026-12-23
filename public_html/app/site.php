<?php
// Requests in, answers out. Files such as styles.css are served by the web server itself.
declare(strict_types=1);

foreach (['text', 'time', 'bets', 'leagues', 'history', 'settings', 'store', 'api'] as $part) require __DIR__ . "/$part.php";

const HEADERS = [
    'Content-Security-Policy' => "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options' => 'nosniff',
    'Referrer-Policy' => 'no-referrer',
    'X-Robots-Tag' => 'noindex',
];

function send(int $status, string $type, string $body, array $headers = []): void
{
    if (strlen($body) > 1400 && str_contains($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip')) {
        ini_set('zlib.output_compression', '0');
        $body = gzencode($body, 5);
        $headers['Content-Encoding'] = 'gzip';
    }
    while (ob_get_level()) ob_end_clean();
    http_response_code($status);
    header_remove('X-Powered-By');
    foreach (HEADERS + $headers + ['Content-Type' => $type, 'Cache-Control' => 'no-store', 'Vary' => 'Accept-Encoding', 'Content-Length' => strlen($body)] as $k => $v) header("$k: $v");
    if ($_SERVER['REQUEST_METHOD'] !== 'HEAD') echo $body;
}

function sendJson(int $status, array $data, array $headers = []): void
{
    send($status, 'application/json', json_encode($data ?: (object) [], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $headers);
}

function openStore(array $config): Store
{
    if (trim($config['db_host'] ?? '') === '' || trim($config['db_name'] ?? '') === '') refuse(503, 'The site is not connected to a database yet. Fill in the database details in app/config.php.');
    try {
        return Store::open($config);
    } catch (PDOException $e) {
        error_log('vpropbets: ' . $e->getMessage());
        refuse(503, match ((int) $e->getCode()) {
            1045 => 'The database did not accept the user name or password in app/config.php.',
            1044, 1049 => 'The database in app/config.php was not found, or the user may not open it.',
            default => 'The site cannot reach its database right now. Try again in a moment. If the site is new, check db_host in app/config.php.',
        });
    }
}

function serveApi(array $config, string $path, Closure $now): void
{
    $method = $_SERVER['REQUEST_METHOD'];
    // Some web hosts only let GET and POST through, so the page sends the others as a POST with ?as=.
    if ($method === 'POST' && in_array($_GET['as'] ?? '', ['PUT', 'PATCH', 'DELETE'], true)) $method = $_GET['as'];
    // Browsers do not send this header across sites without permission, so other sites cannot post here.
    if ($method !== 'GET' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'app') refuse(403, 'Bad request.');
    $body = [];
    if ($method !== 'GET') {
        $max = $path === '/api/admin/history' ? 20000000 : 1000000; // a sheet with years of bets is large
        $raw = file_get_contents('php://input', false, null, 0, $max + 1);
        $body = $raw === '' ? [] : json_decode($raw, true, 32);
        if (strlen($raw) > $max || !is_array($body)) refuse(400, 'Bad request.');
    }
    $token = is_string($_COOKIE['sid'] ?? null) ? $_COOKIE['sid'] : null;
    $store = openStore($config);
    $api = new Api($store, $config, $now);
    $run = fn () => $api->handle($method, $path, $body, $token, $_SERVER['REMOTE_ADDR'] ?? '');
    try {
        $out = $run();
    } catch (PDOException $e) {
        if ($e->getCode() !== '42S02') throw $e; // only when the tables are not there yet
        $store->install();
        $sheet = $config['history'] ?? __DIR__ . '/spread.csv.php';
        try {
            // The first line only keeps the file from being shown in a browser.
            if (is_file($sheet)) $api->firstHistory(preg_replace('/^<\?php[^\n]*\n/', '', file_get_contents($sheet)));
        } catch (Refused | PDOException $e) {
            error_log('vpropbets: earlier results were not read in. ' . $e->getMessage());
        }
        $out = $run();
    }
    $headers = [];
    if (array_key_exists('session', $out)) {
        $s = $out['session'];
        $secure = (($_SERVER['HTTPS'] ?? '') !== '' && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https' || str_starts_with($config['site_url'] ?? '', 'https:');
        $headers['Set-Cookie'] = 'sid=' . ($s['token'] ?? '') . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' . ($s['maxAge'] ?? 0) . ($secure ? '; Secure' : '');
    }
    sendJson($out['status'], $out['data'], $headers);
    if ($api->alerts) alert($config, $api->alerts);
}

// Optional: pings a Telegram channel when picks are published. It says how many picks
// are out and links to the site. It never contains the picks themselves.
function alert(array $config, array $messages): void
{
    if (empty($config['telegram_bot_token']) || empty($config['telegram_chat_id']) || !function_exists('curl_init')) return;
    // The admin already has the answer, so nobody waits for Telegram.
    ignore_user_abort(true);
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request(); elseif (function_exists('litespeed_finish_request')) litespeed_finish_request(); else flush();
    $site = rtrim($config['site_url'] ?? '', '/');
    foreach ($messages as $m) {
        $c = curl_init(($config['telegram_base'] ?? 'https://api.telegram.org') . "/bot{$config['telegram_bot_token']}/sendMessage");
        curl_setopt_array($c, [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode(['chat_id' => $config['telegram_chat_id'], 'text' => $site ? "$m\n$site" : $m]),
        ]);
        $answer = curl_exec($c);
        if ($answer === false || curl_getinfo($c, CURLINFO_RESPONSE_CODE) !== 200) error_log('vpropbets: the Telegram alert failed. ' . ($answer ?: curl_error($c)));
    }
}

function serve(array $config, ?Closure $now = null): void
{
    $path = explode('?', $_SERVER['REQUEST_URI'], 2)[0];
    try {
        if (str_starts_with($path, '/api/')) {
            serveApi($config, $path, $now ?? fn () => (int) (microtime(true) * 1000));
        } elseif (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)) {
            send(405, 'text/plain', 'Not allowed');
        } elseif (preg_match('/\.\w+$/D', $path) && $path !== '/index.php') {
            send(404, 'text/plain', 'Not found'); // files that exist never get this far
        } else {
            send(200, 'text/html; charset=utf-8', file_get_contents(__DIR__ . '/page.html'), ['Cache-Control' => 'no-cache']);
        }
    } catch (Refused $e) {
        sendJson($e->getCode(), ['error' => $e->getMessage()]);
    } catch (Throwable $e) {
        error_log("vpropbets: $e");
        sendJson(500, ['error' => 'Something went wrong on the server. Try again.']);
    }
}
