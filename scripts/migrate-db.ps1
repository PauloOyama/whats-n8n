# Aplica no banco existente as atualizações de schema (db/init/02-*.sql em diante).
# Seguro para rodar várias vezes.
$ErrorActionPreference = "Stop"
$OutputEncoding = New-Object System.Text.UTF8Encoding $false  # envia UTF-8 para o psql
Set-Location (Split-Path -Parent $PSScriptRoot)
$user = ((Get-Content .env | Where-Object { $_ -match '^POSTGRES_USER=' }) -split '=', 2)[1].Trim()
Get-ChildItem db\init\*.sql | Where-Object { $_.Name -notlike '01-*' } | Sort-Object Name | ForEach-Object {
  Write-Host "Aplicando $($_.Name)..."
  Get-Content $_.FullName -Raw -Encoding UTF8 | docker exec -i whats-postgres psql -v ON_ERROR_STOP=1 -q -U $user -d postgres
  if ($LASTEXITCODE -ne 0) { throw "Falha ao aplicar $($_.Name)" }
}
Write-Host "Banco atualizado."
