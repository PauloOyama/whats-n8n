<#
.SYNOPSIS
  Lista seus grupos do WhatsApp (nome e ID) a partir da tabela whatsapp_groups.

.EXAMPLE
  .\scripts\list-groups.ps1                 # todos os grupos
  .\scripts\list-groups.ps1 familia         # filtra pelo nome (sem diferenciar maiúsculas)
  .\scripts\list-groups.ps1 -Sync           # atualiza a lista antes (demora 1-2 min)
#>
param(
  [string]$Filter = "",
  [switch]$Sync
)
$ErrorActionPreference = "Stop"
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Set-Location (Split-Path -Parent $PSScriptRoot)

$cfg = @{}
Get-Content .env | Where-Object { $_ -match '^\s*[A-Z_]+=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2; $cfg[$k.Trim()] = $v.Trim()
}
$user = $cfg.POSTGRES_USER
$n8nPort = if ($cfg.N8N_PORT) { $cfg.N8N_PORT } else { "5678" }

$count = [int](docker exec whats-postgres psql -U $user -d app -tAc "SELECT count(*) FROM whatsapp_groups")
if ($Sync -or $count -eq 0) {
  Write-Host "Sincronizando grupos com o WhatsApp (pode levar 1-2 minutos)..."
  $r = Invoke-RestMethod -Uri "http://localhost:$n8nPort/webhook/sincronizar-grupos" -TimeoutSec 400
  Write-Host "Grupos sincronizados: $($r.grupos) (removidos: $($r.removidos))"
}

$sql = "SELECT subject AS grupo, id, size AS membros FROM whatsapp_groups " +
       "WHERE subject ILIKE '%' || :'f' || '%' ORDER BY lower(subject);"
$sql | docker exec -i whats-postgres psql -U $user -d app -v "f=$Filter"
