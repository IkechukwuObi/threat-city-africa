@echo off
rem Keeps the Threat City Africa refresh loop running. If it crashes, wait 30 s and start it again.
rem Put a shortcut to this file in shell:startup so it also starts at login.
rem Needs .env.local in this folder's parent (never commit it).
cd /d "%~dp0.."
:again
echo [%date% %time%] starting refresh loop
python scripts\run_local.py --loop
echo [%date% %time%] loop stopped, restarting in 30 s
timeout /t 30 /nobreak >nul
goto again
