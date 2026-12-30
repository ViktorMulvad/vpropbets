<?php
// Packs public_html into one file that installs or updates the site:
//   php tools/make-installer.php "a code of at least 8 characters" install.php
[, $code, $to] = $argv + [1 => '', 2 => 'install.php'];
if (strlen($code) < 8) exit("The code must have at least 8 characters.\n");
$root = dirname(__DIR__) . '/public_html/';
$files = [];
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS)) as $f) {
    $path = strtr(substr($f->getPathname(), strlen($root)), '\\', '/');
    if ($path !== 'app/config.php') $files[$path] = file_get_contents($f->getPathname());
}
ksort($files);
$page = str_replace('{{code}}', hash('sha256', $code), rtrim(file_get_contents(__DIR__ . '/install.php')));
file_put_contents($to, "$page\n" . chunk_split(base64_encode(gzencode(serialize($files), 9)), 120, "\n"));
echo count($files), " files in $to, ", round(filesize($to) / 1024), " KB\n";
