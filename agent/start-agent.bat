@echo off
rem Starts the SmartLab agent on a LAB PC: pendrive watching, the student sign-in screen, activity reporting and exam rules.
rem Edit the three values below once. Run check-agent.bat first to see what this PC can do.
rem Run as administrator (or as a scheduled task running as SYSTEM) so websites can be blocked during exams.
set SERVER_URL=http://192.168.1.10:5000
set PC_NUMBER=PCB-75
set AGENT_API_KEY=same-key-as-in-backend-env-file
rem on = full-screen lock screen while nobody is signed in. off = a normal window you open yourself.
set LOCK_SCREEN=on
rem on = close blocked programs and block websites during exams. log = only say what would be done. off = never.
set ENFORCEMENT=on
set USB_POLL_SECONDS=5
cd /d "%~dp0"
echo Starting SmartLab agent for %PC_NUMBER% ... keep this window open.
node monitor.js
pause
