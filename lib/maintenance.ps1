param([ValidateSet('status','restore')][string]$Action='status')
$ErrorActionPreference='Stop'
try {
  $moduleRoot=Split-Path $PSScriptRoot
  $toolboxRoot=Split-Path (Split-Path $moduleRoot)
  $manifest=Join-Path $toolboxRoot 'runtime.json'
  if(Test-Path -LiteralPath $manifest){
    $runtime=Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if($runtime.installPath -notmatch '^runtime[/\\]electron-\d+\.\d+\.\d+(?:-nightly\.\d{8})?-win32-x64\z'){throw 'Unsupported Toolbox runtime path.'}
    $exe=Join-Path (Join-Path $toolboxRoot $runtime.installPath) 'electron.exe'
    if((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $runtime.executableSHA256){throw 'Toolbox runtime integrity check failed.'}
  }else{$exe=Join-Path $toolboxRoot 'node_modules/electron/dist/electron.exe'}
  $env:ELECTRON_RUN_AS_NODE='1'
  & $exe (Join-Path $PSScriptRoot 'manage.js') $Action
  exit $LASTEXITCODE
}catch{Write-Error $_;exit 1}
