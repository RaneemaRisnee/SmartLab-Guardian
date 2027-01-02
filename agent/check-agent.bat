@echo off
rem Shows what the SmartLab agent can and cannot do on THIS PC. Changes nothing.
rem Use the same three values as start-agent.bat.
set SERVER_URL=http://192.168.1.10:5000
set PC_NUMBER=PCB-75
set AGENT_API_KEY=same-key-as-in-backend-env-file
cd /d "%~dp0"
node monitor.js --check
pause
