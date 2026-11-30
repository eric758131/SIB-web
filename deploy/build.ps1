<#
  Arma el ZIP de despliegue para cPanel (ver deploy\plantilla\LEEME-DESPLIEGUE.txt).

  Primera instalación:
    powershell -ExecutionPolicy Bypass -File deploy\build.ps1
  Actualización (sin .env, sin base de datos, sin imágenes subidas):
    powershell -ExecutionPolicy Bypass -File deploy\build.ps1 -Actualizacion

  Parámetros:
    -BaseLocal     base de XAMPP que se exporta           (por defecto sib_lapaz_web)
    -BaseServidor  nombre de la base en cPanel (.env)      (por defecto siblpzor_web)
    -Url           dirección pública del sitio             (por defecto https://web.siblpz.org.bo)
    -Carpeta       carpeta del sitio en el servidor        (por defecto /home/USUARIO/web.siblpz.org.bo)
    -SinCompilar   reutiliza el último build de Angular
#>
param(
    [switch]$Actualizacion,
    [switch]$SinCompilar,
    [string]$BaseLocal = 'sib_lapaz_web',
    [string]$BaseServidor = 'siblpzor_web',
    [string]$Url = 'https://web.siblpz.org.bo',
    [string]$Carpeta = '/home/USUARIO/web.siblpz.org.bo',
    # Optional: fill the database login in the .env (otherwise it is edited on the server)
    [string]$DbUsuario = '',
    [string]$DbClave = '',
    [string]$MysqlBin = 'C:\xampp\mysql\bin'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tpl = Join-Path $PSScriptRoot 'plantilla'
$build = Get-Date -Format 'yyyyMMdd-HHmmss'
$name = if ($Actualizacion) { "sib-actualizacion-$build" } else { "sib-deploy-$build" }
$out = Join-Path $PSScriptRoot 'salida'
$stage = Join-Path $out $name
$zip = "$stage.zip"

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Run($exe, [string[]]$arguments, $dir) {
    Push-Location $dir
    try {
        & $exe @arguments
        if ($LASTEXITCODE -ne 0) { throw "Falló: $exe $($arguments -join ' ')" }
    } finally { Pop-Location }
}
function Copy-Tree($from, $to, [string[]]$excludeDirs = @(), [string[]]$excludeFiles = @()) {
    $robo = @($from, $to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1')
    if ($excludeDirs) { $robo += '/XD'; $robo += $excludeDirs }
    if ($excludeFiles) { $robo += '/XF'; $robo += $excludeFiles }
    robocopy @robo | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy falló copiando $from" }
    $global:LASTEXITCODE = 0
}

New-Item -ItemType Directory -Force $stage | Out-Null
$app = Join-Path $stage 'sib_app'
$web = Join-Path $stage 'public_html'

# ------------------------------------------------------------------ Angular
$browser = Join-Path $root 'angular\dist\angular\browser'
if (-not $SinCompilar) {
    Step 'Compilando Angular (producción)'
    Run 'npm.cmd' @('run', 'build', '--', '--configuration', 'production') (Join-Path $root 'angular')
}
if (-not (Test-Path (Join-Path $browser 'index.csr.html'))) { throw "No se encontró $browser\index.csr.html" }
Step 'Copiando sitio a public_html'
Copy-Tree $browser $web
Copy-Tree (Join-Path $tpl 'public_html') $web
Copy-Item (Join-Path $root 'laravel\public\robots.txt') $web -ErrorAction SilentlyContinue
Copy-Item (Join-Path $root 'laravel\public\favicon.ico') $web -ErrorAction SilentlyContinue
if (-not $Actualizacion -and (Test-Path (Join-Path $root 'laravel\public\wp-content\uploads'))) {
    Step 'Copiando imágenes subidas desde el panel (wp-content/uploads)'
    Copy-Tree (Join-Path $root 'laravel\public\wp-content\uploads') (Join-Path $web 'wp-content\uploads')
}

# ------------------------------------------------------------------ Laravel
Step 'Copiando Laravel a sib_app'
$lv = Join-Path $root 'laravel'
Copy-Tree $lv $app `
    -excludeDirs @((Join-Path $lv 'vendor'), (Join-Path $lv 'node_modules'), (Join-Path $lv 'public\wp-content'), (Join-Path $lv 'tests'), (Join-Path $lv '.git')) `
    -excludeFiles @('.env', '.env.backup', '.env.production', '*.log', '.phpunit.result.cache')
# Runtime folders go empty (only the folder skeleton and .gitignore files)
foreach ($d in 'storage\logs', 'storage\framework\cache\data', 'storage\framework\sessions', 'storage\framework\views', 'storage\app\private', 'bootstrap\cache') {
    $p = Join-Path $app $d
    New-Item -ItemType Directory -Force $p | Out-Null
    Get-ChildItem $p -File -Force | Where-Object Name -ne '.gitignore' | Remove-Item -Force
}
Remove-Item (Join-Path $app 'storage\app\instalado.txt') -ErrorAction SilentlyContinue

Step 'Instalando dependencias PHP de producción (composer --no-dev)'
Run 'composer.bat' @('install', '--no-dev', '--optimize-autoloader', '--no-interaction', '--no-progress', '--no-scripts') $app
Run 'php' @('artisan', 'package:discover', '--ansi') $app
Get-ChildItem (Join-Path $app 'bootstrap\cache') -Filter '*.php' | Where-Object Name -notin 'packages.php', 'services.php' | Remove-Item -Force

Copy-Item (Join-Path $tpl 'sib_app\instalar.php') $app
Set-Content (Join-Path $app 'BUILD') $build -NoNewline -Encoding ascii

if (-not $Actualizacion) {
    Step 'Generando .env de producción'
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $env = (Get-Content (Join-Path $tpl 'env.produccion') -Raw -Encoding UTF8) `
        -replace '(?m)^APP_KEY=\s*$', ('APP_KEY=base64:' + [Convert]::ToBase64String($bytes)) `
        -replace '__DB_DATABASE__', $BaseServidor -replace '__APP_URL__', $Url
    # String Replace (not -replace) so characters like $ + * in the password are kept as typed
    if ($DbUsuario) { $env = $env.Replace('DB_USERNAME=CAMBIAR_USUARIO_BD', "DB_USERNAME=$DbUsuario") }
    if ($DbClave) { $env = $env.Replace('DB_PASSWORD=CAMBIAR_CONTRASENA_BD', 'DB_PASSWORD="' + $DbClave.Replace('\', '\\').Replace('"', '\"') + '"') }
    [IO.File]::WriteAllText((Join-Path $app '.env'), $env, (New-Object Text.UTF8Encoding $false))

    Step "Exportando base de datos local '$BaseLocal'"
    $db = Join-Path $stage 'database'
    New-Item -ItemType Directory -Force $db | Out-Null
    $sqlFile = Join-Path $db "$BaseServidor.sql"
    & (Join-Path $MysqlBin 'mysqldump.exe') -uroot --single-transaction --routines --default-character-set=utf8mb4 `
        --skip-add-locks --no-create-db "--result-file=$sqlFile" $BaseLocal
    if ($LASTEXITCODE -ne 0) { throw 'mysqldump falló (¿está MySQL encendido en XAMPP?)' }
    # Panel sessions from this PC are not valid on the server
    Add-Content $sqlFile "`nDELETE FROM wp8t_usermeta WHERE meta_key = 'sib_panel_token';`n" -Encoding utf8
}

$readme = (Get-Content (Join-Path $tpl 'LEEME-DESPLIEGUE.txt') -Raw -Encoding UTF8) `
    -replace '__BUILD__', $build -replace '__DB_DATABASE__', $BaseServidor -replace '__DB_FILE__', "$BaseServidor.sql" `
    -replace '__APP_URL__', $Url -replace '__CARPETA_CORTA__', ($Carpeta -replace '^/home/[^/]+/', '') -replace '__CARPETA__', $Carpeta
[IO.File]::WriteAllText((Join-Path $stage 'LEEME-DESPLIEGUE.txt'), $readme, (New-Object Text.UTF8Encoding $false))
# Protects sib_app/ and database/ when the domain's document root is this folder instead of public_html/
Copy-Item (Join-Path $tpl 'raiz.htaccess') (Join-Path $stage '.htaccess')

# ------------------------------------------------------------------ ZIP
# tar (bsdtar) writes "/" separators; Compress-Archive in Windows PowerShell writes "\" and breaks on Linux.
Step 'Comprimiendo'
$items = Get-ChildItem $stage -Force | ForEach-Object Name
Run 'tar.exe' (@('-a', '-c', '-f', $zip) + $items) $stage
Remove-Item $stage -Recurse -Force

$mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "`nListo: $zip ($mb MB)" -ForegroundColor Green
Write-Host 'Sigue las instrucciones de LEEME-DESPLIEGUE.txt (dentro del ZIP).'
