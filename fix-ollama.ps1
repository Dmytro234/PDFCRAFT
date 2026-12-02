Write-Host "=== Виправлення Ollama: запуск ===" -ForegroundColor Cyan

# 1. Зупинка всіх процесів та служб Ollama
Write-Host "`n[1/4] Зупинка служби та процесів Ollama..." -ForegroundColor Yellow
try { Stop-Service "Ollama" -Force -ErrorAction Stop; Write-Host "  Службу 'Ollama' зупинено." -ForegroundColor Green }
catch { Write-Host "  Службу 'Ollama' не знайдено або вже зупинена (пропускаємо)." -ForegroundColor DarkGray }

try { taskkill /F /IM ollama.exe 2>$null | Out-Null; Write-Host "  Процеси ollama.exe завершено." -ForegroundColor Green }
catch { Write-Host "  Процесів ollama.exe не знайдено (пропускаємо)." -ForegroundColor DarkGray }

Write-Host "  Очікування 2 секунди..."
Start-Sleep -Seconds 2

# 2. Перевірка, чи звільнено порт 11435
Write-Host "`n[2/4] Перевірка порту 11435..." -ForegroundColor Yellow
$portLines = netstat -ano | findstr ":11435"

if ($portLines) {
    Write-Host "  Порт 11435 ще зайнятий. Завершуємо процеси, що його утримують..." -ForegroundColor Red
    $pids = $portLines | ForEach-Object {
        ($_ -split '\s+') | Select-Object -Last 1
    } | Sort-Object -Unique

    foreach ($procId in $pids) {
        if ($procId -match '^\d+$') {
            try {
                Stop-Process -Id $procId -Force -ErrorAction Stop
                Write-Host "  Процес з PID $procId завершено." -ForegroundColor Green
            } catch {
                Write-Host "  Не вдалося завершити процес з PID $procId (можливо, вже завершено)." -ForegroundColor DarkGray
            }
        }
    }
    Start-Sleep -Seconds 1
} else {
    Write-Host "  Порт 11435 вільний." -ForegroundColor Green
}

# 3. Встановлення змінних середовища та запуск Ollama
Write-Host "`n[3/4] Запуск Ollama з OLLAMA_ORIGINS=* на порту 11435..." -ForegroundColor Yellow
$env:OLLAMA_ORIGINS = "*"
$env:OLLAMA_HOST = "127.0.0.1:11435"
Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
Write-Host "  Очікування 3 секунди для запуску сервера..."
Start-Sleep -Seconds 3

# 4. Перевірка, чи Ollama працює
Write-Host "`n[4/4] Перевірка стану Ollama..." -ForegroundColor Yellow
try {
    $response = curl.exe -s http://localhost:11435/api/tags
    if ($LASTEXITCODE -eq 0 -and $response) {
        Write-Host "  УСПІХ: Ollama запущено і відповідає на http://localhost:11435" -ForegroundColor Green
        Write-Host "  Відповідь сервера: $response"
    } else {
        Write-Host "  ПОМИЛКА: Ollama не відповідає на http://localhost:11435" -ForegroundColor Red
    }
} catch {
    Write-Host "  ПОМИЛКА: не вдалося звернутися до Ollama (сервер не запущено?)." -ForegroundColor Red
}

Write-Host "`n=== Готово ===" -ForegroundColor Cyan
