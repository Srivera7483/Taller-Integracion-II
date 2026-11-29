param(
    [string]$GatewayUrl = "http://localhost:3000",
    [string]$RabbitApiUrl = "http://127.0.0.1:15672/api",
    [string]$RabbitUser = "inframanager",
    [string]$RabbitPass = "inframanager-local",
    [string]$SeedEmail = "",
    [string]$SeedPassword = "",
    [switch]$CleanAfter
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..\..")

if (-not $SeedPassword) {
    $envPath = Join-Path $RepoRoot ".env"
    if (Test-Path $envPath) {
        Get-Content $envPath | ForEach-Object {
            if ($_ -match "^\s*SEED_DEFAULT_PASSWORD\s*=\s*(.+)$") {
                $SeedPassword = $matches[1].Trim().Trim('"').Trim("'")
            }
        }
    }
}
if (-not $SeedPassword) {
    throw "No se proporciono -SeedPassword ni existe SEED_DEFAULT_PASSWORD en .env."
}

if (-not $SeedEmail) {
    $seedJsonPath = Join-Path $RepoRoot "seed.local.json"
    if (-not (Test-Path $seedJsonPath)) {
        $seedJsonPath = Join-Path $RepoRoot "seed.example.json"
    }
    if (Test-Path $seedJsonPath) {
        $seedData = Get-Content $seedJsonPath -Raw | ConvertFrom-Json
        $rep = $seedData.usuarios | Where-Object { $_.rol -eq "REPORTANTE" } | Select-Object -First 1
        if ($rep) { $SeedEmail = $rep.email }
    }
    if (-not $SeedEmail) { $SeedEmail = "reportante.demo@ejemplo.local" }
}
# Colas AMQP relevantes: criticas + eventos de notificacion/auditoria (TAL-178) + dead letters
$ColasMonitoreadas = @("incidencias_criticas", "incidencias_criticas.dlq", "notificaciones.queue", "auditoria.queue", "dead-letter.queue")
$ReportsDir = Join-Path $ScriptDir "reports"
New-Item -ItemType Directory -Force -Path $ReportsDir | Out-Null

function Get-RabbitQueueStatus {
    param([string]$QueueName)
    try {
        $pair = "${RabbitUser}:${RabbitPass}"
        $bytes = [System.Text.Encoding]::ASCII.GetBytes($pair)
        $base64 = [System.Convert]::ToBase64String($bytes)
        $headers = @{ Authorization = "Basic $base64" }
        $uri = "$RabbitApiUrl/queues/%2F/$QueueName"
        $q = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 5
        return [PSCustomObject]@{
            Queue              = $QueueName
            Messages           = $q.messages
            MessagesReady      = $q.messages_ready
            MessagesUnacked    = $q.messages_unacknowledged
            Consumers          = $q.consumers
            State              = $q.state
        }
    } catch {
        return [PSCustomObject]@{
            Queue   = $QueueName
            Error   = $_.Exception.Message
        }
    }
}

Write-Host "=== 1. Verificando salud del API Gateway ($GatewayUrl/health) ===" -ForegroundColor Cyan
$health = Invoke-RestMethod -Uri "$GatewayUrl/health" -TimeoutSec 5
if (-not $health) { throw "El API Gateway no responde en $GatewayUrl/health" }
$health | ConvertTo-Json -Compress | Write-Host

Write-Host "`n=== 2. Capturando metricas Docker y RabbitMQ (ANTES) ===" -ForegroundColor Cyan
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}" | Out-File -FilePath (Join-Path $ReportsDir "docker-stats-before.txt") -Encoding utf8
Get-Content (Join-Path $ReportsDir "docker-stats-before.txt")

$rabbitBefore = $ColasMonitoreadas | ForEach-Object { Get-RabbitQueueStatus -QueueName $_ }
$rabbitBefore | Format-Table -AutoSize
$rabbitBefore | ConvertTo-Json | Out-File -FilePath (Join-Path $ReportsDir "rabbitmq-before.json") -Encoding utf8

Write-Host "`n=== 3. Obteniendo JWT unico para escenario de concurrencia ===" -ForegroundColor Cyan
$loginBody = @{ email = $SeedEmail; password = $SeedPassword } | ConvertTo-Json
$loginResp = Invoke-RestMethod -Uri "$GatewayUrl/api/v1/auth/login" -Method POST -ContentType "application/json" -Body $loginBody
$env:LOAD_TEST_JWT = if ($loginResp.token) { $loginResp.token } elseif ($loginResp.accessToken) { $loginResp.accessToken } else { $loginResp.access_token }
if (-not $env:LOAD_TEST_JWT) { throw "No se pudo obtener JWT del usuario seed." }
Write-Host "JWT obtenido correctamente (longitud: $($env:LOAD_TEST_JWT.Length) chars)"

Write-Host "`n=== 4. Ejecutando escenario de concurrencia 50 req/s ===" -ForegroundColor Cyan
$concurrenciaReport = Join-Path $ReportsDir "concurrencia-50rps.json"
$concurrenciaYml = Join-Path $ScriptDir "artillery-concurrencia-50rps.yml"
# AGENTS.md: se usa pnpm (no npx). El plugin ensure falla (exit != 0) ante 5xx o tasa de error alta.
pnpm dlx artillery run --output $concurrenciaReport $concurrenciaYml
$concurrenciaExit = $LASTEXITCODE

Write-Host "`n=== 5. Ejecutando escenario de Rate Limit anti-fuerza bruta ===" -ForegroundColor Cyan
$rateLimitReport = Join-Path $ReportsDir "rate-limit.json"
$rateLimitYml = Join-Path $ScriptDir "artillery-rate-limit.yml"
pnpm dlx artillery run --output $rateLimitReport $rateLimitYml
$rateLimitExit = $LASTEXITCODE

Write-Host "`n=== 6. Capturando metricas Docker y RabbitMQ (DESPUES) ===" -ForegroundColor Cyan
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}" | Out-File -FilePath (Join-Path $ReportsDir "docker-stats-after.txt") -Encoding utf8
Get-Content (Join-Path $ReportsDir "docker-stats-after.txt")

$rabbitAfter = $ColasMonitoreadas | ForEach-Object { Get-RabbitQueueStatus -QueueName $_ }
$rabbitAfter | Format-Table -AutoSize
$rabbitAfter | ConvertTo-Json | Out-File -FilePath (Join-Path $ReportsDir "rabbitmq-after.json") -Encoding utf8

Write-Host "`n=== Pruebas de estres TAL-10 finalizadas. Reportes en $ReportsDir ===" -ForegroundColor Green
if ($CleanAfter) {
    Write-Host "Limpiando incidencias de prueba ('Prueba estres TAL-10%') en incidencias_db..." -ForegroundColor Cyan
    try {
        docker exec scgi-incidencias-db psql -U postgres -d incidencias_db -c "DELETE FROM \"INCIDENCIAS\" WHERE titulo LIKE 'Prueba estres TAL-10%';" | Out-Null
        Write-Host "Limpieza completada en incidencias_db." -ForegroundColor Green
    } catch {
        Write-Warning "No se pudo ejecutar la limpieza automatica en incidencias_db: $($_.Exception.Message)"
    }
} else {
    Write-Host "Nota: cada corrida inserta incidencias tituladas 'Prueba estres TAL-10 #N'; ejecute con -CleanAfter para eliminarlas automaticamente." -ForegroundColor Yellow
}
if ($concurrenciaExit -ne 0) {
    Write-Host "FALLO: el escenario de concurrencia supero los umbrales (errores 5xx / tasa de error). Codigo: $concurrenciaExit" -ForegroundColor Red
    exit $concurrenciaExit
}
if ($rateLimitExit -ne 0) {
    Write-Host "FALLO: el escenario de Rate Limit devolvio respuestas inesperadas. Codigo: $rateLimitExit" -ForegroundColor Red
    exit $rateLimitExit
}