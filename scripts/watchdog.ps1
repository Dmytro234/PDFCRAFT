# Flask watchdog — restarts backend if it dies or stops responding.
# Usage: .\scripts\watchdog.ps1
# Runs until manually stopped (Ctrl+C).

param(
    [int]$Port    = 5000,
    [int]$CheckSec = 15   # health-check interval
)

$BackendDir = "$PSScriptRoot\..\backend"
$PythonExe  = "python"

function Start-Flask {
    Write-Host "[watchdog] Starting Flask on port $Port..." -ForegroundColor Cyan
    $proc = Start-Process $PythonExe `
        -ArgumentList "app.py" `
        -WorkingDirectory $BackendDir `
        -PassThru `
        -NoNewWindow
    return $proc
}

function Test-Flask {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" `
             -TimeoutSec 5 -UseBasicParsing -ErrorAction Stop
        return $r.StatusCode -eq 200
    } catch {
        return $false
    }
}

$proc = Start-Flask
Start-Sleep -Seconds 3

Write-Host "[watchdog] Monitoring Flask (PID $($proc.Id)). Press Ctrl+C to stop." -ForegroundColor Green

while ($true) {
    Start-Sleep -Seconds $CheckSec

    $alive = $false
    if (-not $proc.HasExited) {
        $alive = Test-Flask
    }

    if (-not $alive) {
        Write-Host "[watchdog $(Get-Date -Format 'HH:mm:ss')] Flask is down — restarting..." -ForegroundColor Yellow
        if (-not $proc.HasExited) {
            try { $proc.Kill() } catch {}
        }
        Start-Sleep -Seconds 2
        $proc = Start-Flask
        Start-Sleep -Seconds 3
        Write-Host "[watchdog] Flask restarted (PID $($proc.Id))" -ForegroundColor Green
    }
}
