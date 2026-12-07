@echo off
chcp 65001 >nul
set "NODE_BIN=%~dp0runtime\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"
"%NODE_BIN%" "%~dp0launcher.js"
if errorlevel 1 pause
