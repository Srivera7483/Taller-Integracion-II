$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..\..")
$GatewayDir = Join-Path $RepoRoot "api gateway"
$RunTestsScript = Join-Path $ScriptDir "run-load-tests.ps1"
$HealthUrl = "http://localhost:3000/health"

function Wait-GatewayHealthy {
    param([int]$TimeoutSeconds = 30)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2
            if ($resp) { return $resp }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    throw "El API Gateway no respondio en $HealthUrl tras $TimeoutSeconds s."
}

function Stop-GatewayOnPort3000 {
    $conns = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $conns) {
        Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
    }
}

$gatewayEstabaActivo = [bool](Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
Stop-GatewayOnPort3000
Start-Sleep -Seconds 1

# Limite global elevado SOLO para esta prueba (el default productivo es 300 req / 15 min)
$env:RATE_LIMIT_GLOBAL_MAX = "100000"
$tmpGw = Start-Process -FilePath "node" -ArgumentList "index.js" -WorkingDirectory $GatewayDir -PassThru -WindowStyle Minimized
$exitCode = 0

try {
    Wait-GatewayHealthy | Out-Null
    powershell -ExecutionPolicy Bypass -File $RunTestsScript
    $exitCode = $LASTEXITCODE
}
finally {
    Stop-Process -Id $tmpGw.Id -Force -ErrorAction SilentlyContinue
    Stop-GatewayOnPort3000
    Remove-Item Env:RATE_LIMIT_GLOBAL_MAX -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1

    if ($gatewayEstabaActivo) {
        # Se restaura el Gateway que estaba corriendo, en una ventana minimizada visible (no oculta) y con limites por defecto
        $restaurado = Start-Process -FilePath "node" -ArgumentList "index.js" -WorkingDirectory $GatewayDir -PassThru -WindowStyle Minimized
        try {
            Wait-GatewayHealthy | ConvertTo-Json -Compress | Write-Host
            Write-Host "API Gateway restaurado (PID $($restaurado.Id)). Cierre su ventana minimizada o use Stop-Process -Id $($restaurado.Id) para detenerlo." -ForegroundColor Yellow
        } catch {
            Write-Warning $_.Exception.Message
        }
    }
}

if ($exitCode -ne 0) { exit $exitCode }
