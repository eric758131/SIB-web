<?php

/*
 * Instalador / actualizador de SIB La Paz para cPanel (sin Terminal).
 *
 * Se ejecuta con un Cron Job, por ejemplo cada 5 minutos:
 *     /usr/local/bin/ea-php82 /home/USUARIO/sib_app/instalar.php
 *
 * Solo trabaja cuando el archivo BUILD (viene en cada ZIP) es distinto de la última
 * versión instalada, así que el cron puede quedarse activo: al subir un ZIP nuevo,
 * en el siguiente minuto programado se instala solo. El resultado queda en
 * sib_app/storage/logs/instalacion.log
 */

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

date_default_timezone_set('America/La_Paz');

$base = __DIR__;
$publicHtml = dirname($base).'/public_html';
$logFile = $base.'/storage/logs/instalacion.log';
$doneFile = $base.'/storage/app/instalado.txt';
$build = trim((string) @file_get_contents($base.'/BUILD'));

function logLine(string $text): void
{
    global $logFile;
    $line = '['.date('Y-m-d H:i:s').'] '.$text.PHP_EOL;
    echo $line;
    @file_put_contents($logFile, $line, FILE_APPEND);
}

function fail(string $text): never
{
    logLine('ERROR: '.$text);
    logLine('La instalación NO terminó. Corrige el problema; el cron lo volverá a intentar.');
    exit(1);
}

// Nothing new to install: exit silently so the cron does not fill the log.
if ($build !== '' && trim((string) @file_get_contents($doneFile)) === $build && ! in_array('--forzar', $argv ?? [], true)) {
    exit(0);
}

logLine(str_repeat('=', 60));
logLine("Instalando versión {$build}");

// 1. Server requirements
if (PHP_VERSION_ID < 80200) {
    fail('Se necesita PHP 8.2 o superior y el cron usa PHP '.PHP_VERSION.'. '
        .'Cambia el comando del cron a /usr/local/bin/ea-php82 (o ea-php83 / ea-php84) y en '
        .'"MultiPHP Manager" elige PHP 8.2+ para el dominio.');
}
$missing = array_filter(['pdo_mysql', 'mbstring', 'openssl', 'tokenizer', 'xml', 'ctype', 'fileinfo', 'curl'], fn ($e) => ! extension_loaded($e));
if ($missing) {
    fail('Faltan extensiones de PHP: '.implode(', ', $missing).'. Actívalas en cPanel > "Select PHP Version" / "MultiPHP INI Editor".');
}
logLine('PHP '.PHP_VERSION.' OK');

// 2. .env
$envFile = $base.'/.env';
if (! is_file($envFile)) {
    fail('No existe sib_app/.env.');
}
$env = file_get_contents($envFile);
if (str_contains($env, 'CAMBIAR_USUARIO_BD') || str_contains($env, 'CAMBIAR_CONTRASENA_BD')) {
    fail('Edita sib_app/.env y escribe DB_USERNAME y DB_PASSWORD de la base de datos creada en cPanel.');
}
if (preg_match('/^UPLOADS_PATH=\s*$/m', $env)) {
    $uploads = $publicHtml.'/wp-content/uploads';
    $env = preg_replace_callback('/^UPLOADS_PATH=\s*$/m', fn () => 'UPLOADS_PATH='.$uploads, $env);
    file_put_contents($envFile, $env);
    logLine("UPLOADS_PATH = {$uploads}");
}

// 3. Writable folders
preg_match('/^UPLOADS_PATH=(.+)$/m', $env, $m);
$uploads = trim($m[1] ?? $publicHtml.'/wp-content/uploads');
@mkdir($uploads, 0755, true);
foreach ([$base.'/storage', $base.'/storage/app', $base.'/storage/framework/cache', $base.'/storage/framework/sessions',
    $base.'/storage/framework/views', $base.'/storage/logs', $base.'/bootstrap/cache', $uploads] as $dir) {
    @mkdir($dir, 0755, true);
    if (! is_writable($dir)) {
        fail("La carpeta {$dir} no tiene permisos de escritura (ponle 755 en el Administrador de archivos).");
    }
}
logLine('Permisos de carpetas OK');

// 4. Boot Laravel. Stale caches from a previous version are removed first.
foreach (glob($base.'/bootstrap/cache/*.php') as $cached) {
    @unlink($cached);
}
require $base.'/vendor/autoload.php';
$app = require $base.'/bootstrap/app.php';
$app->usePublicPath($publicHtml);
$app->make(Kernel::class)->bootstrap();

$artisan = function (string $command, array $params = []) {
    $code = Artisan::call($command, $params);
    foreach (array_filter(array_map('trim', explode("\n", Artisan::output()))) as $line) {
        logLine("   {$line}");
    }
    if ($code !== 0) {
        fail("Falló 'php artisan {$command}'.");
    }
};

try {
    // 5. Database
    try {
        DB::connection()->getPdo();
    } catch (Throwable $e) {
        fail('No se pudo conectar a la base de datos: '.$e->getMessage().' — revisa DB_DATABASE, DB_USERNAME y DB_PASSWORD en .env, y que el usuario tenga TODOS los privilegios sobre la base.');
    }
    if (! Schema::hasTable('posts') || ! Schema::hasTable('users')) {
        fail('La base "'.DB::getDatabaseName().'" no tiene las tablas '.DB::getTablePrefix().'posts / '.DB::getTablePrefix().'users. '
            .'Importa el archivo database/*.sql con phpMyAdmin.');
    }
    logLine('Base de datos "'.DB::getDatabaseName().'" OK');

    if (! config('app.key')) {
        $artisan('key:generate', ['--force' => true]);
    }

    // 6. New tables (roles/permissions and activity log only; WordPress tables are not touched)
    logLine('Migraciones:');
    $artisan('migrate', ['--force' => true]);

    logLine('Roles del panel:');
    $artisan('sib:sync-roles');

    // 7. Caches for production
    logLine('Optimizando:');
    $artisan('optimize:clear');
    $artisan('optimize');
} catch (Throwable $e) {
    fail(get_class($e).': '.$e->getMessage());
}

file_put_contents($doneFile, $build);
logLine("INSTALACIÓN COMPLETA (versión {$build}). Abre ".config('app.url'));
