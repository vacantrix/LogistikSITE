# ensure-platform-schema.ps1 — безопасно дополнить общую базу платформы.
#
# Зачем: платформа и диспетчерская используют одну SQLite-базу (db/combat.db,
# диспетчерские таблицы с префиксом Dispatch). `prisma db push` синхронизирует
# базу под ОДНУ схему и удаляет таблицы другой — на рабочей базе это недопустимо.
#
# Скрипт создаёт две временные пустые базы (по prisma/schema.prisma и
# prisma/kontur.prisma), берёт из них DDL только недостающих таблиц, колонок и
# индексов и добавляет их в рабочую базу. Перед изменениями делается
# консистентный бэкап. Существующие таблицы и данные не изменяются.
#
# Запуск:
#   powershell -ExecutionPolicy Bypass -File .\publish\ensure-platform-schema.ps1

param(
    [string]$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'config.ps1')

if (-not (Test-Path $DbPath)) {
    Write-Output "ERROR: база платформы не найдена: $DbPath"
    Write-Output 'Сначала создайте её: npm run db:push (только на чистой базе)'
    exit 1
}

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
    Write-Output 'ERROR: не найден python (нужен для безопасного обновления схемы)'
    exit 1
}

$prismaBin = Join-Path $RepoRoot 'node_modules\.bin\prisma.cmd'
if (-not (Test-Path $prismaBin)) {
    Write-Output "ERROR: не найден локальный Prisma CLI: $prismaBin"
    exit 1
}

# Платформа держит базу открытой; останавливаем её, чтобы бэкап и DDL не
# конфликтовали с WAL-блокировками.
$platformPid = Get-PortOwner $PlatformPort
if ($platformPid -gt 0) {
    Write-Output "Stopping platform (pid=$platformPid) to release the database..."
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stop-platform.ps1')
    if ($LASTEXITCODE -ne 0) {
        Write-Output 'ERROR: не удалось остановить платформу.'
        exit 1
    }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $RepoRoot ("db\combat.backup-{0}-before-schema.db" -f $stamp)
$tmpPlatform = Join-Path $ProjectDir ("db\.platform-schema-tmp-{0}.db" -f $PID)
$tmpKontur = Join-Path $ProjectDir ("db\.kontur-schema-tmp-{0}.db" -f $PID)
$oldUrl = $env:DATABASE_URL
$prevEap = $ErrorActionPreference

function Invoke-PrismaPush {
    param([string]$Schema, [string]$TempDb, [string]$LogName)
    $env:DATABASE_URL = 'file:' + ($TempDb -replace '\\', '/')
    $log = Join-Path $LogDir $LogName
    # Prisma пишет служебные строки в stderr; при ErrorActionPreference=Stop
    # PowerShell 5.1 считает это ошибкой, хотя push успешен.
    $ErrorActionPreference = 'Continue'
    Push-Location $RepoRoot
    try {
        & $prismaBin db push --schema $Schema --skip-generate --accept-data-loss *> $log
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
        $ErrorActionPreference = $prevEap
    }
    if ($code -ne 0) {
        Write-Output "ERROR: prisma db push ($Schema) failed. Log tail:"
        Get-LogTail $log 30
        return $false
    }
    return $true
}

try {
    Remove-Item -LiteralPath $tmpPlatform -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tmpKontur -ErrorAction SilentlyContinue

    Write-Output '=== Временная схема платформы (только для DDL) ==='
    if (-not (Invoke-PrismaPush -Schema 'prisma/schema.prisma' -TempDb $tmpPlatform -LogName 'schema-platform-tmp.log')) {
        exit 1
    }

    Write-Output '=== Временная схема диспетчерской (только для DDL) ==='
    if (-not (Invoke-PrismaPush -Schema 'prisma/kontur.prisma' -TempDb $tmpKontur -LogName 'schema-kontur-tmp.log')) {
        exit 1
    }

    Write-Output '=== Добавляем недостающие таблицы/колонки/индексы в рабочую базу ==='
    & $python.Source (Join-Path $PSScriptRoot 'sync-platform-schema.py') `
        --platform $tmpPlatform `
        --kontur $tmpKontur `
        --target $DbPath `
        --backup $backup
    if ($LASTEXITCODE -ne 0) {
        Write-Output 'ERROR: схема платформы не обновлена.'
        exit 1
    }
} finally {
    if ($null -ne $oldUrl) { $env:DATABASE_URL = $oldUrl }
    else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    $ErrorActionPreference = $prevEap
    Remove-Item -LiteralPath $tmpPlatform -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tmpKontur -ErrorAction SilentlyContinue
}

Write-Output '=== Проверяем итоговую схему ==='
& $python.Source (Join-Path $PSScriptRoot 'check-platform-schema.py') $DbPath
if ($LASTEXITCODE -ne 0) {
    Write-Output 'ERROR: после миграции схема всё ещё неполная.'
    exit 1
}

Write-Output "SCHEMA_READY: $DbPath"
Write-Output "BACKUP: $backup"
exit 0
