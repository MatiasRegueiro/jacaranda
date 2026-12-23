# Instala el buscador de Jacarandá en esta PC (una sola vez).
#
# Instala el "runner" de GitHub: el programa que recibe las búsquedas que
# se piden desde jacaranda.dev.ar y las hace en esta PC. Arranca solo al
# prender la compu, sin ventana. La base de avisos se guarda en
# %LOCALAPPDATA%\Jacaranda\datos (fuera de OneDrive, que no se lleva bien
# con una base que cambia seguido); en una PC nueva, la primera búsqueda
# trae la última copia guardada en GitHub.
#
# Con -Segundo instala otro runner en la misma PC: así lo que se pide
# desde la página (por ejemplo, conectar la cuenta de Zonaprop o leer los
# favoritos) no espera a que termine la búsqueda. Usan la misma base.
#
# Con -Probar baja el runner a una carpeta temporal y revisa que sea el
# original, sin instalar nada (lo corre la revisión del código en GitHub).
param([switch]$Segundo, [switch]$Probar)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest baja mucho más rápido

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo     = 'https://github.com/MatiasRegueiro/jacaranda-datos'
# el runner que se probó, por si no se puede saber cuál es el último
$Version  = '2.338.2'
$Sha256   = 'a1f17aa987fc8158bc7521d284912267a0d01b7c2c4684b33c86783b5e8221cc'
$Base     = if ($Probar) { Join-Path ([IO.Path]::GetTempPath()) 'jacaranda-prueba' } else { Join-Path $env:LOCALAPPDATA 'Jacaranda' }
$Datos    = Join-Path $Base 'datos'
$Runner   = Join-Path $Base $(if ($Segundo) { 'runner-2' } else { 'runner' })
$Nombre   = if ($Segundo) { "$env:COMPUTERNAME-2" } else { $env:COMPUTERNAME }
$Atajo    = if ($Segundo) { 'Jacaranda (buscador 2).lnk' } else { 'Jacaranda (buscador).lnk' }

function Paso($texto) { Write-Host ''; Write-Host "  $texto" -ForegroundColor Cyan }

# El último runner que publicó GitHub, con la huella que informa: uno viejo
# puede no dejar registrar la PC. $null si no contesta.
function UltimoRunner {
    try {
        $r = Invoke-RestMethod -UseBasicParsing -TimeoutSec 20 -Uri 'https://api.github.com/repos/actions/runner/releases/latest'
        foreach ($a in $r.assets) {
            if ([string]$a.name -match '^actions-runner-win-x64-(\d+\.\d+\.\d+)\.zip$') {
                $v = $Matches[1]
                if ([string]$a.digest -match '^sha256:([0-9a-fA-F]{64})$') { return @{ Version = $v; Sha256 = $Matches[1].ToLower() } }
            }
        }
    } catch { }
    return $null
}

try {
    New-Item -ItemType Directory -Force -Path $Datos, $Runner | Out-Null

    if ($Segundo -and -not (Test-Path (Join-Path $Base 'runner\.runner'))) {
        throw 'Primero instalá el buscador (Instalar en esta PC.bat).'
    }
    Paso $(if ($Segundo) { 'Instalando un segundo runner (para lo que se pide mientras busca)...' } else { 'Instalando el programa que busca en esta PC (runner de GitHub)...' })
    if (Test-Path (Join-Path $Runner '.runner')) {
        Write-Host '       Ya estaba instalado.'
    } else {
        $ultimo = UltimoRunner
        if ($ultimo) { $Version = $ultimo.Version; $Sha256 = $ultimo.Sha256 }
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
        if ($Probar) {
            if (-not (Test-Path (Join-Path $Runner 'config.cmd'))) { throw 'Al runner le falta config.cmd.' }
            Remove-Item $Base -Recurse -Force
            Write-Host "       Bien: el runner $Version es el original$(if ($ultimo) { ' y el último' })."
            exit 0
        }

        Write-Host ''
        Write-Host '       Se abre una página de GitHub. Buscá la línea que empieza con' -ForegroundColor Yellow
        Write-Host '       ./config.cmd --url ... --token  y copiá lo que sigue a --token' -ForegroundColor Yellow
        Write-Host '       (letras y números, sin espacios). Vale por una hora.' -ForegroundColor Yellow
        Start-Process "$Repo/settings/actions/runners/new?arch=x64&os=win"
        $token = (Read-Host '       Pegalo acá y apretá Enter').Trim()
        if ($token -notmatch '^[A-Za-z0-9]{20,}$') { throw 'Eso no parece el código de GitHub.' }
        Push-Location $Runner
        try {
            & .\config.cmd --unattended --url $Repo --token $token --name $Nombre --labels jacaranda --work _work --replace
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
    $lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) $Atajo))
    $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $lnk.Arguments = '"' + $vbs + '"'
    $lnk.WorkingDirectory = $Runner
    $lnk.Description = 'Recibe las búsquedas de jacaranda.dev.ar'
    $lnk.Save()
    $andando = Get-CimInstance Win32_Process -Filter "Name = 'Runner.Listener.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ExecutablePath -like "$Runner\*" }
    if (-not $andando) {
        Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList ('"' + $vbs + '"')
    }

    Write-Host ''
    if ($Segundo) {
        Write-Host '  Listo. Lo que se pide desde la página ya no espera a que termine la búsqueda.' -ForegroundColor Green
    } else {
        Write-Host '  Listo. Esta PC ya recibe las búsquedas de jacaranda.dev.ar.' -ForegroundColor Green
    }
    if (-not $Segundo) { Write-Host '  Ahora entrá a jacaranda.dev.ar y tocá «Buscar novedades»: en una PC nueva, primero trae la última copia de los datos.' }
    exit 0
} catch {
    Write-Host ''
    Write-Host "  Algo falló: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host '  Si no sabés qué pasó, copiá lo que aparece arriba para pedir ayuda.'
    exit 1
}
