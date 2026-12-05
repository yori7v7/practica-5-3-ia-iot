# Campo de prueba para Caddy. No usa credenciales ni despacha movimientos.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Baseline', 'Verify')]
    [string]$Phase,
    [Parameter(Mandatory)]
    [string]$Snapshot,
    [switch]$ResolveToLoopback
)

$ErrorActionPreference = 'Stop'
$apiName = '100-30-4-62.nip.io'
$pagesOrigin = 'https://yori7v7.github.io'

function Invoke-RouteProbe {
    param([string]$Route, [string]$Method = 'GET', [string[]]$Headers = @())

    $bodyFile = New-TemporaryFile
    $headersFile = New-TemporaryFile
    try {
        $curlArgs = @('--silent', '--show-error', '--connect-timeout', '5', '--max-time', '12',
                      '--request', $Method, '--output', $bodyFile.FullName, '--dump-header', $headersFile.FullName,
                      '--write-out', '%{http_code}')
        if ($ResolveToLoopback) {
            $curlArgs += @('--noproxy', '*', '--resolve', ("${apiName}:443:127.0.0.1"))
        }
        foreach ($header in $Headers) { $curlArgs += @('--header', $header) }
        $curlArgs += "https://$apiName$Route"
        $status = & curl.exe @curlArgs
        if ($LASTEXITCODE -ne 0) { throw "Falló la conexión HTTPS para $Method $Route." }
        [pscustomobject]@{
            Status = [int]$status
            Headers = Get-Content -LiteralPath $headersFile.FullName -Raw
            Body = Get-Content -LiteralPath $bodyFile.FullName -Raw -Encoding UTF8
            SHA256 = (Get-FileHash -LiteralPath $bodyFile.FullName -Algorithm SHA256).Hash
        }
    } finally {
        Remove-Item -LiteralPath $bodyFile.FullName, $headersFile.FullName
    }
}

$expected = [ordered]@{
    '/' = 200
    '/health/database' = 200
    '/docs' = 200
    '/openapi.json' = 200
    '/plataforma/perfil' = 401
}

if ($Phase -eq 'Verify') {
    $previous = Get-Content -LiteralPath $Snapshot -Raw -Encoding UTF8 | ConvertFrom-Json
}

$records = foreach ($route in $expected.Keys) {
    $response = Invoke-RouteProbe -Route $route
    if ($response.Status -ne $expected[$route]) { throw "$route devolvió HTTP $($response.Status)." }
    $record = [pscustomobject]@{ Route = $route; Status = $response.Status; OpenApiSHA256 = $null }
    if ($route -eq '/openapi.json') { $record.OpenApiSHA256 = $response.SHA256 }
    if ($Phase -eq 'Verify') {
        $before = @($previous.Routes | Where-Object { $_.Route -eq $route })
        if ($before.Count -ne 1 -or $before[0].Status -ne $record.Status -or
            $before[0].OpenApiSHA256 -ne $record.OpenApiSHA256) {
            throw "La respuesta de $route difiere de la línea base."
        }
    }
    Write-Host "$($record.Status) GET $($record.Route)"
    $record
}

if ($Phase -eq 'Baseline') {
    if (Test-Path -LiteralPath $Snapshot) { throw 'Usa un archivo de línea base nuevo.' }
    [pscustomobject]@{ Routes = @($records) } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Snapshot -Encoding UTF8
    return
}

$health = Invoke-RouteProbe -Route '/voice/health' -Headers @("Origin: $pagesOrigin")
if ($health.Status -ne 200 -or $health.Headers -notmatch "(?im)^Access-Control-Allow-Origin:\s*$([regex]::Escape($pagesOrigin))\r?$") {
    throw 'Falló GET /voice/health o su CORS.'
}
$state = $health.Body | ConvertFrom-Json
if ($state.status -ne 'ok' -or $state.providers.groq.configurado -ne $true) {
    throw 'El diagnóstico HTTPS no confirma que Groq esté configurado.'
}

$preflightHeaders = @('Access-Control-Request-Method: POST', 'Access-Control-Request-Headers: authorization,content-type')
$allowed = Invoke-RouteProbe -Route '/voice/interpret' -Method OPTIONS -Headers (@("Origin: $pagesOrigin") + $preflightHeaders)
if ($allowed.Status -ne 200 -or $allowed.Headers -notmatch "(?im)^Access-Control-Allow-Origin:\s*$([regex]::Escape($pagesOrigin))\r?$") {
    throw 'Falló el preflight de Pages.'
}
$denied = Invoke-RouteProbe -Route '/voice/interpret' -Method OPTIONS -Headers (@('Origin: https://example.invalid') + $preflightHeaders)
if ($denied.Status -notin 400,403 -or $denied.Headers -match '(?im)^Access-Control-Allow-Origin:') {
    throw 'El preflight de origen ajeno no se rechazó.'
}
$anonymous = Invoke-RouteProbe -Route '/voice/interpret' -Method POST -Headers @("Origin: $pagesOrigin")
if ($anonymous.Status -ne 401) { throw 'El POST de voz anónimo no devolvió 401.' }
foreach ($route in '/voice/lab/health', '/voice/docs', '/voice/openapi.json') {
    $private = Invoke-RouteProbe -Route $route
    if ($private.Status -ne 404) { throw "$route debe permanecer fuera del proxy de voz." }
}
Write-Host 'Rutas existentes conservadas. HTTPS, CORS y autenticación del auxiliar verificados.'
Write-Host 'Sin laboratorio ni documentación auxiliar publicados. No se usó Groq.'
