@echo off
taskkill /F /IM ollama.exe 2>nul
timeout /t 2
set OLLAMA_ORIGINS=*
set OLLAMA_HOST=127.0.0.1:11435
ollama serve
