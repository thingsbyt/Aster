@echo off
set PORT=%~1
if "%PORT%"=="" set PORT=8081
wsl.exe -e strata monitor --url http://127.0.0.1:%PORT%
