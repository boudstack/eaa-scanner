@echo off
cd /d "%~dp0"
echo.
echo   Starting EAA Scanner...
echo   Your browser will open automatically.
echo   Keep THIS window open while you use the tool.
echo   Close this window when you are done.
echo.
node src\server.js
echo.
echo   The tool has stopped.
pause
