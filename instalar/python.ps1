# Prepara el Python del buscador en esta PC (lo corre cada flujo antes de buscar).
#
# Usa uv (de Astral) para tener la versión de Python que usa Jacarandá sin
# instalar nada en Windows: uv y ese Python quedan en la carpeta de
# herramientas del runner. uv también instala los paquetes (mucho más rápido
# que pip), con la lista exacta y sus huellas (requirements.txt). Si la
# versión cambia, arma el entorno de nuevo; si algo falla, sigue con el que
# había (el programa anda también con 3.12, la mínima, con la que también se
# prueba en GitHub).
param([string]$Codigo = 'codigo')
# (los programas como uv escriben avisos en stderr: no son errores; se mira el
# código de salida de cada uno)
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest baja mucho más rápido
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Python    = '3.15'
$UvVersion = '0.14.0'
$UvUrl     = 'https://files.pythonhosted.org/packages/bf/58/06a44d31faa6c149eb8ff52b5f8788a1a7ab49a99600d648c49c96d0f53d/uv-0.14.0-py3-none-win_amd64.whl'
$UvSha256  = 'bf2aa77b0798ddc74520593c4a89f37deca603761eec08a792587a934f42ecb3'

$Tools = $env:RUNNER_TOOL_CACHE
$Venv  = Join-Path $Tools 'jacaranda'
$UvDir = Join-Path $Tools "uv-$UvVersion"
$Uv    = Join-Path $UvDir 'uv.exe'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Tools 'python-uv'
$env:UV_CACHE_DIR = Join-Path $Tools 'uv-cache'
$env:UV_NO_PROGRESS = '1'

$Requisitos = Join-Path $Codigo 'requirements.txt'

# Instala los paquetes de la lista, en sus versiones y con sus huellas (con
# uv; si uv no está, con pip, como antes)
function Install-Paquetes($venv) {
    if (Test-Path $Uv) {
        & $Uv pip install -q --python "$venv\Scripts\python.exe" --require-hashes -r $Requisitos
    } else {
        & "$venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q --require-hashes -r $Requisitos
    }
}

function Get-PyVersion($python) {
    if (Test-Path $python) { (& $python -c "import sys; print('%d.%d' % sys.version_info[:2])") }
}

if ((Get-PyVersion "$Venv\Scripts\python.exe") -ne $Python) {
    try {
        if (-not (Test-Path $Uv)) {
            Write-Host "Bajando uv $UvVersion..."
            $zip = Join-Path $Tools "uv-$UvVersion.zip"  # (el .whl es un .zip)
            Invoke-WebRequest -UseBasicParsing -Uri $UvUrl -OutFile $zip -ErrorAction Stop
            if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $UvSha256) {
                Remove-Item $zip
                throw 'el archivo de uv no coincide con su huella'
            }
            $tmp = Join-Path $Tools "uv-$UvVersion-tmp"
            Expand-Archive -Path $zip -DestinationPath $tmp -Force -ErrorAction Stop
            New-Item -ItemType Directory -Force -Path $UvDir -ErrorAction Stop | Out-Null
            Copy-Item (Join-Path $tmp "uv-$UvVersion.data\scripts\uv.exe") $Uv -ErrorAction Stop
            Remove-Item -Recurse -Force $tmp, $zip
        }
        Write-Host "Preparando Python $Python..."
        & $Uv python install $Python
        if ($LASTEXITCODE) { throw "no pude bajar Python $Python" }
        $new = "$Venv-nuevo"
        if (Test-Path $new) { Remove-Item -Recurse -Force $new }
        & $Uv venv --python $Python --seed $new
        if ($LASTEXITCODE) { throw 'no pude armar el entorno' }
        # los paquetes, antes de cambiar el entorno: si no se instalan, queda el de antes
        Install-Paquetes $new
        if ($LASTEXITCODE) { throw 'no pude instalar los paquetes' }
        # el cambio, con nombres (si algo está trabado, vuelve el de antes)
        $old = "$Venv-viejo"
        if (Test-Path $old) { Remove-Item -Recurse -Force $old -ErrorAction SilentlyContinue }
        if (Test-Path $Venv) { Rename-Item $Venv (Split-Path $old -Leaf) -ErrorAction Stop }
        try { Rename-Item $new (Split-Path $Venv -Leaf) -ErrorAction Stop }
        catch { if (Test-Path $old) { Rename-Item $old (Split-Path $Venv -Leaf) }; throw }
        Remove-Item -Recurse -Force $old -ErrorAction SilentlyContinue
        Write-Host "Listo: Python $Python."
    } catch {
        Write-Host "No pude pasar a Python ${Python}: $($_.Exception.Message). Sigue con el de antes."
        if (-not (Test-Path "$Venv\Scripts\python.exe")) { py -3 -m venv $Venv }
    }
}
Install-Paquetes $Venv
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& "$Venv\Scripts\python.exe" --version
