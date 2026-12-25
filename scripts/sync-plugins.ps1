<#
.SYNOPSIS
  将本仓库中的独立插件同步到 Antigravity 全局插件目录（~/.gemini/config/plugins/）。
  默认保留本地运行态偏好文件（如 hoshimi-pet/data/settings.json），避免覆盖个人设置。
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [ValidateSet('all', 'gemini-constructivism', 'hoshimi-pet')]
  [string]$Plugin = 'all',

  [string]$TargetRoot = (Join-Path $HOME '.gemini\config\plugins')
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$pluginsRoot = Join-Path $repoRoot 'plugins'

$targets = if ($Plugin -eq 'all') {
  @('gemini-constructivism', 'hoshimi-pet')
} else {
  @($Plugin)
}

if (-not (Test-Path $TargetRoot)) {
  if ($PSCmdlet.ShouldProcess($TargetRoot, 'Create Antigravity plugins directory')) {
    New-Item -ItemType Directory -Force -Path $TargetRoot | Out-Null
  }
}

foreach ($name in $targets) {
  $src = Join-Path $pluginsRoot $name
  $dst = Join-Path $TargetRoot $name
  if (-not (Test-Path $src)) {
    throw "未找到源插件目录：$src"
  }

  # 保留已有本地个人设置文件
  $savedSettings = $null
  $settingsPath = Join-Path $dst 'data\settings.json'
  if ($name -eq 'hoshimi-pet' -and (Test-Path $settingsPath)) {
    $savedSettings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8
  }

  if ($PSCmdlet.ShouldProcess($dst, "Sync plugin '$name' from $src")) {
    New-Item -ItemType Directory -Force -Path $dst | Out-Null

    Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object {
      $rel = [System.IO.Path]::GetRelativePath($src, $_.FullName)
      if ($rel -ieq 'data\settings.example.json') { return }
      $outFile = Join-Path $dst $rel
      $outDir = Split-Path -Parent $outFile
      if (-not (Test-Path $outDir)) {
        New-Item -ItemType Directory -Force -Path $outDir | Out-Null
      }
      Copy-Item -LiteralPath $_.FullName -Destination $outFile -Force
    }

    if ($null -ne $savedSettings) {
      $settingsDir = Split-Path -Parent $settingsPath
      if (-not (Test-Path $settingsDir)) {
        New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
      }
      Set-Content -LiteralPath $settingsPath -Value $savedSettings -Encoding UTF8 -NoNewline
    }

    Write-Host "[synced] $name -> $dst" -ForegroundColor Green
  }
}

Write-Host "`n同步完成。如更新了 hoshimi-pet 后端文件，请在 Antigravity 插件页关闭再开启插件以重载进程。" -ForegroundColor Cyan
