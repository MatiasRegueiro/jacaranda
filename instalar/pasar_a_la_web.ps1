# Pasa Jacarandá a la versión web (una sola vez).
#
# 1. Copia tu base de avisos a %LOCALAPPDATA%\Jacaranda\datos (fuera de
#    OneDrive, que no se lleva bien con una base que cambia seguido).
# 2. Pasa tus perfiles (filtros, favoritos y notas) a la carpeta "perfiles".
# 3. Saca el ícono y la búsqueda diaria de la versión vieja.
# 4. Instala el "runner" de GitHub: el programa que recibe las búsquedas
#    que se piden desde jacaranda.dev.ar y las hace en esta PC. Arranca
#    solo al prender la compu, sin ventana.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest baja mucho más rápido

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo     = 'https://github.com/MatiasRegueiro/jacaranda-datos'
$Version  = '2.338.2'
$Sha256   = 'a1f17aa987fc8158bc7521d284912267a0d01b7c2c4684b33c86783b5e8221cc'
$Base     = Join-Path $env:LOCALAPPDATA 'Jacaranda'
$Datos    = Join-Path $Base 'datos'
$Runner   = Join-Path $Base 'runner'
$Aca      = $PSScriptRoot

function Paso($texto) { Write-Host ''; Write-Host "  $texto" -ForegroundColor Cyan }

try {
    New-Item -ItemType Directory -Force -Path $Datos, $Runner | Out-Null

    Paso '1/4  Copiando tu base de avisos...'
    $db = Join-Path $Aca 'data\buscador.db'
    if (Test-Path (Join-Path $Datos 'buscador.db')) {
        Write-Host '       Ya estaba copiada.'
    } elseif (Test-Path $db) {
        Copy-Item $db $Datos
        $geo = Join-Path $Aca 'data\geo'
        if (Test-Path $geo) { Copy-Item $geo $Datos -Recurse -Force }
        Write-Host "       Lista: $Datos"
    } else {
        Write-Host '       No encontré data\buscador.db: la primera búsqueda baja todo.'
    }

    Paso '2/4  Pasando tus perfiles (filtros, favoritos y notas)...'
    if (Test-Path $db) {
        & py -3 -I (Join-Path $Aca 'pasar_a_la_web.py') $db (Join-Path $Aca 'perfiles')
        if ($LASTEXITCODE -ne 0) { throw 'No se pudieron leer los perfiles.' }
    }

    Paso '3/4  Sacando el ícono y la búsqueda diaria de la versión vieja...'
    Unregister-ScheduledTask -TaskName 'Jacaranda' -Confirm:$false -ErrorAction SilentlyContinue
    $icono = Join-Path ([Environment]::GetFolderPath('Desktop')) ('Jacarand' + [char]0xE1 + '.lnk')
    Remove-Item -LiteralPath $icono -ErrorAction SilentlyContinue

    Paso '4/4  Instalando el programa que busca en esta PC (runner de GitHub)...'
    if (Test-Path (Join-Path $Runner '.runner')) {
        Write-Host '       Ya estaba instalado.'
    } else {
        $zip = Join-Path $Base "actions-runner-win-x64-$Version.zip"
        if (-not (Test-Path $zip)) {
            Write-Host '       Bajando (100 MB)...'
            Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/actions/runner/releases/download/v$Version/actions-runner-win-x64-$Version.zip" -OutFile $zip
        }
        if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $Sha256) {
            Remove-Item $zip
            throw 'El archivo bajado no es el original de GitHub (no coincide su huella). Probá de nuevo.'
        }
        Expand-Archive -Path $zip -DestinationPath $Runner -Force
        Remove-Item $zip

        Write-Host ''
        Write-Host '       Se abre una página de GitHub. Buscá la línea que empieza con' -ForegroundColor Yellow
        Write-Host '       ./config.cmd --url ... --token  y copiá lo que sigue a --token' -ForegroundColor Yellow
        Write-Host '       (letras y números, sin espacios). Vale por una hora.' -ForegroundColor Yellow
        Start-Process "$Repo/settings/actions/runners/new?arch=x64&os=win"
        $token = (Read-Host '       Pegalo acá y apretá Enter').Trim()
        if ($token -notmatch '^[A-Za-z0-9]{20,}$') { throw 'Eso no parece el código de GitHub.' }
        Push-Location $Runner
        try {
            & .\config.cmd --unattended --url $Repo --token $token --name "$env:COMPUTERNAME" --labels jacaranda --work _work --replace
            if ($LASTEXITCODE -ne 0) { throw 'GitHub no aceptó el código (¿venció?). Volvé a abrir este archivo.' }
        } finally { Pop-Location }
    }
    # dónde guarda la base cada búsqueda
    Set-Content -Path (Join-Path $Runner '.env') -Value "JACARANDA_DATA=$Datos" -Encoding ASCII

    # arranca solo al prender la compu, sin ventana
    # si el runner se cierra (por ejemplo, después de suspender la PC), vuelve a arrancar solo
    $vigilar = Join-Path $Runner 'vigilar.cmd'
    Set-Content -Path $vigilar -Encoding ASCII -Value @(
        '@echo off',
        'rem Mantiene andando el runner de Jacaranda: si se cierra, lo vuelve a abrir.',
        'cd /d "%~dp0"',
        ':otra',
        'call run.cmd',
        'ping -n 31 127.0.0.1 >nul',
        'goto otra'
    )
    $vbs = Join-Path $Runner 'iniciar-oculto.vbs'
    Set-Content -Path $vbs -Encoding ASCII -Value ('CreateObject("WScript.Shell").Run """' + $vigilar + '""", 0, False')
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Jacaranda (buscador).lnk'))
    $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $lnk.Arguments = '"' + $vbs + '"'
    $lnk.WorkingDirectory = $Runner
    $lnk.Description = 'Recibe las búsquedas de jacaranda.dev.ar'
    $lnk.Save()
    if (-not (Get-Process -Name 'Runner.Listener' -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList ('"' + $vbs + '"')
    }

    Write-Host ''
    Write-Host '  Listo. Esta PC ya recibe las búsquedas de jacaranda.dev.ar.' -ForegroundColor Green
    Write-Host '  Avisale a Claude.'
    exit 0
} catch {
    Write-Host ''
    Write-Host "  Algo falló: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host '  Copiá lo que aparece arriba y mandáselo a Claude.'
    exit 1
}
