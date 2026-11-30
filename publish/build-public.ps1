param(
    [switch]$KeepRunning
)

. "$PSScriptRoot\config.ps1"

$envPath = Join-Path $RepoRoot '.env.local'
if (-not (Test-Path $envPath)) {
    Write-Output "ERROR: .env.local not found: $envPath"
    exit 1
}

Write-Output "=== Build public LogistikSITE bundle ==="
Write-Output "Stopping the local platform before replacing .next ..."
& (Join-Path $PublishDir 'stop-platform.ps1')
if ((Get-PortOwner $PlatformPort) -gt 0) {
    Write-Output "ERROR: could not stop the platform"
    exit 1
}

$bak = "$envPath.bak-public-build"
Copy-Item $envPath $bak -Force
$buildLog = Join-Path $LogDir 'build.log'
$buildOk = $false

try {
    $lines = [System.IO.File]::ReadAllLines($envPath)
    $new = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        if ($line -match '^\s*NEXT_PUBLIC_WS_URL\s*=') {
            $new.Add('NEXT_PUBLIC_WS_URL=')
        } else {
            $new.Add($line)
        }
    }
    [System.IO.File]::WriteAllLines($envPath, $new, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output "Public vars prepared for the build: NEXT_PUBLIC_WS_URL blanked, NEXT_PUBLIC_DEMO_PASSWORD kept (demo login button)."

    # Google Fonts на стенде недоступен: Turbopack берёт уже скачанные шрифты из .next/cache.
    # Чистая сборка удаляет .next целиком, поэтому кэш сохраняем и возвращаем до next build.
    $cache = Join-Path $RepoRoot '.next\cache'
    $cacheBak = Join-Path $env:TEMP "logistiksite-next-cache-$PID"
    if (Test-Path $cache) {
        Remove-Item $cacheBak -Recurse -Force -ErrorAction SilentlyContinue
        Copy-Item $cache $cacheBak -Recurse -Force
        Write-Output "Preserved .next/cache for offline font resolution."
    }
    Remove-Item (Join-Path $RepoRoot '.next') -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path $cacheBak) {
        New-Item -ItemType Directory -Force -Path (Join-Path $RepoRoot '.next') | Out-Null
        Copy-Item $cacheBak (Join-Path $RepoRoot '.next\cache') -Recurse -Force
        Remove-Item $cacheBak -Recurse -Force
    }
    $env:NODE_ENV = 'production'
    $env:NEXT_TELEMETRY_DISABLED = '1'

    # Оба Prisma-клиента генерируем перед сборкой: платформенный
    # (prisma/schema.prisma) и диспетчерский (prisma/kontur.prisma). Иначе
    # после обновления схемы Next.js собирается со старым клиентом и падает
    # на новых моделях/полях.
    $prevPrismaEap = $ErrorActionPreference
    # Локальный Prisma, а не npx: из чужого cwd npx скачивает Prisma 8,
    # где команды generate уже нет. Скрипт может запускаться из любого каталога.
    $prismaBin = Join-Path $RepoRoot 'node_modules\.bin\prisma.cmd'
    if (-not (Test-Path $prismaBin)) {
        Write-Output "ERROR: local Prisma CLI not found: $prismaBin"
        exit 1
    }
    try {
        # Prisma пишет служебные строки в stderr; при ErrorActionPreference=Stop
        # PowerShell 5.1 считает это ошибкой, хотя генерация успешна.
        $ErrorActionPreference = 'Continue'
        Push-Location $RepoRoot
        try {
            Write-Output "Generating platform Prisma client ..."
            & $prismaBin generate --schema prisma/schema.prisma *> (Join-Path $LogDir 'build-platform-prisma.log')
            if ($LASTEXITCODE -ne 0) {
                Write-Output "ERROR: prisma generate (platform) failed. Log tail:"
                Get-LogTail (Join-Path $LogDir 'build-platform-prisma.log') 30
                exit 1
            }
            Write-Output "Generating dispatcher Prisma client ..."
            & $prismaBin generate --schema prisma/kontur.prisma *> (Join-Path $LogDir 'build-kontur-prisma.log')
            if ($LASTEXITCODE -ne 0) {
                Write-Output "ERROR: prisma generate (kontur) failed. Log tail:"
                Get-LogTail (Join-Path $LogDir 'build-kontur-prisma.log') 30
                exit 1
            }
        } finally {
            Pop-Location
        }
    } finally {
        $ErrorActionPreference = $prevPrismaEap
    }

    Push-Location $RepoRoot
    $prevEap = $ErrorActionPreference
    try {
        # Next.js пишет предупреждения Turbopack в stderr; при ErrorActionPreference=Stop
        # PowerShell 5.1 превращает их в terminating error, хотя сборка успешна.
        $ErrorActionPreference = 'Continue'
        & npx next build *> $buildLog
        $buildOk = ($LASTEXITCODE -eq 0)
    } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
    }

    if (-not $buildOk) {
        Write-Output "ERROR: next build failed. Log tail:"
        Get-LogTail $buildLog 40
        exit 1
    }

    $standalone = Join-Path $RepoRoot '.next\standalone'
    $staticDest = Join-Path $standalone '.next\static'
    $publicDest = Join-Path $standalone 'public'
    New-Item -ItemType Directory -Force -Path (Join-Path $standalone '.next') | Out-Null
    if (Test-Path $staticDest) { Remove-Item $staticDest -Recurse -Force }
    if (Test-Path $publicDest) { Remove-Item $publicDest -Recurse -Force }
    Copy-Item (Join-Path $RepoRoot '.next\static') $staticDest -Recurse -Force
    Copy-Item (Join-Path $RepoRoot 'public') $publicDest -Recurse -Force
    Write-Output "Standalone static and public assets copied."
} finally {
    Copy-Item $bak $envPath -Force
    Remove-Item $bak -Force -ErrorAction SilentlyContinue
}

$map = Import-DotEnv $envPath
$pw = $map['NEXT_PUBLIC_DEMO_PASSWORD']
if ($pw) {
    # Пароль намеренно присутствует в публичной сборке: на экране входа
    # должна быть кнопка «Демо-доступы» с логинами и паролем стенда.
    Write-Output "Demo access button enabled: NEXT_PUBLIC_DEMO_PASSWORD is embedded in the public build."
} else {
    Write-Output "WARNING: NEXT_PUBLIC_DEMO_PASSWORD is empty; the demo access button will be hidden."
}

Write-Output "Build complete: $(Join-Path $RepoRoot '.next\standalone\server.js')"

# Integrity manifest: hashes of build inputs and artifacts, checked by
# start-all.ps1 and status.ps1 before the site is considered healthy.
. (Join-Path $PublishDir 'build-manifest.ps1')
$manifest = Write-BuildManifest
if (-not $manifest.Ok) {
    Write-Output "ERROR: failed to write the build manifest"
    $manifest.Errors | ForEach-Object { Write-Output "  $_" }
    exit 1
}
Write-Output "Build manifest: $($manifest.Path) (BUILD_ID=$($manifest.BuildId), source=$($manifest.SourceFiles) files, artifacts=$($manifest.ArtifactFiles) files)"
Write-Output "Start: powershell -NoProfile -ExecutionPolicy Bypass -File `"$PublishDir\start-all.ps1`""
exit 0
