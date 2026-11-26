<#
.SYNOPSIS
  Cria a instância do WhatsApp na Evolution API, aponta o webhook para o n8n
  e gera o QR Code (ou código de pareamento) para conectar o celular.

.EXAMPLE
  .\scripts\setup-evolution.ps1                      # QR Code em qrcode.png
  .\scripts\setup-evolution.ps1 -Phone 5511999999999 # código de pareamento
#>
param(
  [string]$Phone = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

# Lê o .env
$envFile = Join-Path $root ".env"
if (-not (Test-Path $envFile)) { throw "Arquivo .env não encontrado. Copie .env.example para .env primeiro." }
$cfg = @{}
Get-Content $envFile | Where-Object { $_ -match '^\s*[A-Z_]+=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2
  $cfg[$k.Trim()] = $v.Trim()
}
$port = if ($cfg.EVOLUTION_PORT) { $cfg.EVOLUTION_PORT } else { "8080" }
$base = "http://localhost:$port"
$instance = $cfg.EVOLUTION_INSTANCE
$headers = @{ apikey = $cfg.EVOLUTION_API_KEY }
$webhookUrl = "http://n8n:5678/webhook/whatsapp-in"   # endereço interno da rede Docker

Write-Host "Evolution API: $base | instância: $instance"

$existing = Invoke-RestMethod -Uri "$base/instance/fetchInstances" -Headers $headers
if (-not ($existing | Where-Object { $_.name -eq $instance })) {
  Write-Host "Criando instância '$instance'..."
  $body = @{
    instanceName = $instance
    integration  = "WHATSAPP-BAILEYS"
    qrcode       = $true
    groupsIgnore = $true
    alwaysOnline = $false
    readMessages = $false
  } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "$base/instance/create" -Headers $headers -ContentType "application/json" -Body $body | Out-Null
} else {
  Write-Host "Instância '$instance' já existe."
}

Write-Host "Configurando webhook -> $webhookUrl"
$wh = @{
  webhook = @{
    enabled         = $true
    url             = $webhookUrl
    webhookByEvents = $false
    webhookBase64   = $false
    events          = @("MESSAGES_UPSERT")
  }
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "$base/webhook/set/$instance" -Headers $headers -ContentType "application/json" -Body $wh | Out-Null

$state = (Invoke-RestMethod -Uri "$base/instance/connectionState/$instance" -Headers $headers).instance.state
if ($state -eq "open") {
  Write-Host "WhatsApp já está conectado. Nada mais a fazer." -ForegroundColor Green
  exit 0
}

$url = "$base/instance/connect/$instance"
if ($Phone) {
  $url += "?number=$Phone"
  # Uma sessão pendente iniciada por QR Code não gera código de pareamento: reinicia antes
  if ($state -eq "connecting") {
    Invoke-RestMethod -Method Delete -Uri "$base/instance/logout/$instance" -Headers $headers | Out-Null
  }
}
$conn = Invoke-RestMethod -Uri $url -Headers $headers

if ($Phone -and $conn.pairingCode) {
  Write-Host ""
  Write-Host "Código de pareamento: $($conn.pairingCode)" -ForegroundColor Yellow
  Write-Host "No celular: WhatsApp > Dispositivos conectados > Conectar dispositivo > Conectar com número de telefone."
} elseif ($conn.base64) {
  $png = Join-Path $root "qrcode.png"
  $b64 = $conn.base64 -replace '^data:image/png;base64,', ''
  [IO.File]::WriteAllBytes($png, [Convert]::FromBase64String($b64))
  Write-Host ""
  Write-Host "QR Code salvo em $png (válido por ~40 s; rode o script de novo se expirar)." -ForegroundColor Yellow
  Write-Host "No celular: WhatsApp > Dispositivos conectados > Conectar dispositivo."
  Start-Process $png
} else {
  Write-Host "Não recebi QR Code. Use o painel: $base/manager (login com a EVOLUTION_API_KEY)."
}
Write-Host "Confira depois com: Invoke-RestMethod $base/instance/connectionState/$instance -Headers @{apikey='...'}"
