<?php
// Everything in one file: upload it to the web folder, open it in the browser, and it puts the
// site in place, connects it to the database and deletes itself. tools/make-installer.php adds
// the files at the end. Kept in plain old PHP, so an old version can still run it and say so.
error_reporting(0);
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');
header('Referrer-Policy: no-referrer');

define('CODE', '{{code}}'); // a digest, not the code itself
define('ROOT', dirname(__FILE__));
$fields = array(
    'db_host' => array('Server', 'Kaldes også host eller værtsnavn.'),
    'db_name' => array('Databasens navn', ''),
    'db_user' => array('Brugernavn', ''),
    'db_password' => array('Adgangskode til databasen', ''),
);
$old = null;
ob_start(); // a settings file saved in Notepad can begin with invisible characters
try { if (is_file(ROOT . '/app/config.php')) $old = include ROOT . '/app/config.php'; } catch (ParseError $x) { $old = null; }
ob_end_clean();
$update = is_array($old) && !empty($old['db_name']) && !empty($old['setup_code']);

function e($s) { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
function sent($key) { return isset($_POST[$key]) && is_string($_POST[$key]) ? trim($_POST[$key]) : ''; }

function connect($c)
{
    $host = $c['db_host'];
    $port = '';
    if (preg_match('/^(.+):(\d+)$/', $host, $m)) { $host = $m[1]; $port = ';port=' . $m[2]; }
    try {
        new PDO("mysql:host=$host$port;dbname={$c['db_name']};charset=utf8mb4", $c['db_user'], $c['db_password'], array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 8));
        return '';
    } catch (Exception $x) {
        $no = (int) $x->getCode();
        if ($no === 1045) return 'Databasen siger nej til brugernavnet eller adgangskoden. Kopiér dem igen fra kontrolpanelet.';
        if ($no === 1044 || $no === 1049) return 'Serveren svarer, men databasen findes ikke, eller brugeren må ikke åbne den. Tjek databasens navn.';
        if ($no === 2002) return 'Der er ingen databaseserver på den adresse. Tjek feltet Server.';
        return 'Databasen kunne ikke åbnes: ' . $x->getMessage();
    }
}

function put($path, $content)
{
    $dir = dirname(ROOT . "/$path");
    if (!is_dir($dir) && !mkdir($dir, 0755, true)) return false;
    return file_put_contents(ROOT . "/$path", $content) === strlen($content);
}

function install($config)
{
    $all = file_get_contents(__FILE__, false, null, __COMPILER_HALT_OFFSET__);
    $files = unserialize(gzdecode(base64_decode($all)));
    if (!is_array($files) || count($files) < 10) return 'Filen er ikke kommet helt med. Upload install.php igen.';
    if ($config) {
        $text = $files['app/config.example.php'];
        foreach ($config as $key => $value) $text = str_replace("'$key' => ''", "'$key' => " . var_export($value, true), $text);
        $files['app/config.php'] = $text;
    }
    // The app folder is closed before anything is put in it, and the rules for the whole site come last.
    $last = $files['.htaccess'];
    unset($files['.htaccess']);
    $files = array('app/.htaccess' => $files['app/.htaccess']) + $files + array('.htaccess' => $last);
    foreach ($files as $path => $content) if (!put($path, $content)) return "Filen $path kunne ikke gemmes på webhotellet. Kopiér denne besked til Claude.";
    if (function_exists('opcache_reset')) opcache_reset();
    return '';
}

$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');
$host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : '';
$stop = $error = '';
$done = false;
$missing = array();
foreach (array('pdo_mysql', 'mbstring', 'zlib') as $x) if (!extension_loaded($x)) $missing[] = $x;
if (PHP_VERSION_ID < 80100) $stop = 'Webhotellet bruger PHP ' . PHP_VERSION . ', og siden kræver 8.1 eller nyere. Vælg den nyeste version i kontrolpanelet under Website > Sæt PHP-version, og åbn siden her igen.';
elseif ($missing) $stop = 'Webhotellets PHP mangler ' . implode(', ', $missing) . '. Kopiér denne besked til Claude.';
elseif (!is_writable(ROOT)) $stop = 'Siden må ikke gemme filer i mappen ' . basename(ROOT) . '. Kopiér denne besked til Claude.';

if (!$stop && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $code = sent('code');
    if ($update ? !hash_equals($old['setup_code'], $code) : !hash_equals(CODE, hash('sha256', $code))) {
        sleep(1);
        $error = 'Koden passer ikke.' . ($update ? ' Det er setup_code i app/config.php.' : '');
    } else {
        $config = null;
        if (!$update) {
            $config = array('setup_code' => $code);
            foreach ($fields as $key => $x) {
                $config[$key] = sent($key);
                if ($config[$key] === '' && !$error) $error = "Udfyld feltet {$x[0]}.";
            }
            if (!$error) $error = connect($config);
        }
        if (!$error) $error = install($config);
        if (!$error) $done = true;
    }
}
$left = $done && !unlink(__FILE__);
$next = $update ? '/' : '/setup?code=' . rawurlencode(sent('code'));
?>
<!DOCTYPE html>
<html lang="da">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Installer vpropbets</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:40px 16px 64px;background:#a3d5f7;color:#0b1b33;font:17px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:480px;margin:0 auto}h1{display:flex;align-items:center;gap:12px;margin:0 0 24px;font-size:36px;letter-spacing:-.02em;line-height:1}
.panel{background:#fff;border-radius:6px;padding:24px}h2{margin:0 0 4px;font-size:24px;line-height:1.2}p{margin:0 0 16px}.soft{color:#4d5b73}
label{display:block;margin:0 0 16px;font-weight:600}input{display:block;width:100%;margin-top:4px;padding:10px 12px;border:1px solid #0b1b33;border-radius:6px;font:inherit;font-weight:400;color:inherit;background:#fff}
label small{display:block;margin-top:4px;color:#4d5b73;font-weight:400}input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #1769c2;outline-offset:2px}
button,.btn{display:block;width:100%;padding:12px;border:0;border-radius:6px;background:#0b1b33;color:#fff;font:inherit;font-weight:700;text-align:center;text-decoration:none;cursor:pointer}
.bad,.note{margin:0 0 16px;padding:12px;border-radius:6px;overflow-wrap:anywhere}.bad{background:#fde8e9;color:#9b0f22;font-weight:600}.note{background:#ffd21f}a{color:inherit}
</style>
</head>
<body><main>
<h1><svg width="37" height="50" viewBox="0 0 25 34" aria-hidden="true"><rect x="1" y="1" width="23" height="32" rx="3" fill="#ffd21f" stroke="#0b1b33" stroke-width="2"/><path d="M4.3 15.8h4.9l2.5 4.9L16.5 9h4.7l-7.7 16.5H9.6z" fill="#0b1b33"/></svg>vpropbets</h1>
<div class="panel">
<?php if ($stop) { ?>
<h2>Siden kan ikke installeres endnu</h2><p class="bad" role="alert"><?php echo e($stop); ?></p>
<?php } elseif ($done) { ?>
<h2 id="title">Filerne er på plads</h2><p id="text" role="status">Prøver, om siden svarer…</p>
<?php if ($left) { ?><p class="note">Slet install.php i filhåndteringen. Den kunne ikke slette sig selv.</p><?php } ?>
<a class="btn" id="go" href="<?php echo e($next); ?>"><?php echo $update ? 'Åbn siden' : 'Opret dig som admin'; ?></a>
<script>
fetch('/api/session').then(function (r) { return r.text().then(function (t) { return [r.status, t]; }); }).catch(function (x) { return [0, String(x)]; }).then(function (a) {
  var ok = a[0] === 200 && a[1].indexOf('"settings"') > 0, text = document.getElementById('text');
  if (ok) { text.textContent = 'Siden svarer, og databasen er klar.'; return; }
  document.getElementById('title').textContent = 'Filerne er på plads, men siden svarer ikke';
  text.className = 'bad'; text.textContent = 'Kopiér denne besked til Claude: svar ' + a[0] + '. ' + a[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 300);
});
</script>
<?php } else { ?>
<h2><?php echo $update ? 'Opdater siden' : 'Installer siden'; ?></h2>
<p class="soft"><?php echo $update ? 'Du beholder alle bets, stakers og indstillinger.' : 'Du finder databaseoplysningerne i Simplys kontrolpanel under MySQL.'; ?></p>
<?php if (!$https) { ?><p class="note">Siden er åbnet uden https, så det, du skriver, bliver ikke beskyttet. Slå https til i kontrolpanelet, og <a href="https://<?php echo e($host); ?>/install.php">åbn siden med https</a>.</p><?php } ?>
<form method="post" autocomplete="off">
<label>Kode<input name="code" value="<?php echo e(sent('code')); ?>" required><small><?php echo $update ? 'Din setup_code i app/config.php.' : 'Koden, du har fået sammen med filen.'; ?></small></label>
<?php if (!$update) foreach ($fields as $key => $x) { ?>
<label><?php echo e($x[0]); ?><input name="<?php echo $key; ?>"<?php echo $key === 'db_password' ? ' type="password" autocomplete="new-password"' : ' value="' . e(sent($key)) . '" autocapitalize="off" spellcheck="false"'; ?> required><?php if ($x[1]) { ?><small><?php echo e($x[1]); ?></small><?php } ?></label>
<?php } ?>
<?php if ($error) { ?><p class="bad" role="alert"><?php echo e($error); ?></p><?php } ?>
<button><?php echo $update ? 'Opdater' : 'Installer'; ?></button>
</form>
<?php } ?>
</div></main></body></html>
<?php exit; __halt_compiler();
