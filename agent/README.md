# Lab-PC monitoring agent

This small Node.js client sends periodic heartbeats and USB-storage inventory scans to the SmartLab Guardian server. It supports Windows PowerShell and Linux `lsblk`; it does not include student login/activity capture or remote-control features.

## Configure one lab PC

Install Node.js 18 or later on the PC. Copy this project’s `agent` folder to the client and open a terminal in that folder. Set the server LAN URL, this PC’s exact seeded/registered PC number, and the same private agent key configured on the central server.

PowerShell (replace the example values with your LAN settings and the secret configured by the administrator):

```powershell
$env:SERVER_URL = 'http://192.168.1.10:5000'
$env:PC_NUMBER = 'PCB-75'
$env:AGENT_API_KEY = 'replace-with-the-server-agent-key'
node .\monitor.js
```

Linux:

```bash
SERVER_URL='http://192.168.1.10:5000' \
PC_NUMBER='PCB-75' \
AGENT_API_KEY='replace-with-the-server-agent-key' \
node ./monitor.js
```

Run one agent instance per lab PC and give every client its own `PC_NUMBER`. Do not commit or share the agent key in chat; store it in a protected service-manager environment or a client-local ignored `.env` file. The client sends a heartbeat every 60 seconds. USB storage scans follow the lab’s heartbeat-returned hardware scan policy (5 minutes in the supplied seed by default). Set `SCAN_INTERVAL_SECONDS=30` temporarily to test a demo. Heartbeats continue during a network outage; the agent logs failures and retries on the next interval.

## USB matching and alerts

Register the client PC and its USB pendrive under **Hardware Inventory** before relying on removal alerts. Match the actual drive serial number from that PC’s operating system to the registered hardware record. The agent sends `scanScope: ["storage"]` so a USB-only scan does not falsely report an unscanned keyboard, monitor, or other equipment as removed. When a previously registered drive is absent from a later scan, the server creates one high-severity hardware-removal alert; repeated scans do not duplicate it. Reconnection closes an unreviewed open alert as a false alarm.

## Client/server boundary

The agent calls `POST /api/agent/heartbeat` and `POST /api/agent/hardware-scan` on the central server. The API requires `X-Agent-Key`; the server accepts exactly the configured `AGENT_API_KEY`. Use a trusted private LAN and restrict firewall access to the lab VLAN. The included client reports heartbeats, network identity, basic host facts, and USB disk inventory only. It does not record student activity or execute commands on client PCs.

## Real-time USB detection

The agent looks at the USB ports every `USB_POLL_SECONDS` (default 5, minimum 2).
When the set of plugged-in drives changes, it reports to the server straight
away, so a pendrive removal raises an alert within a few seconds. A full scan
is still sent every `SCAN_INTERVAL_SECONDS` (default: the Monitoring Policy
value) as a safety net.

```powershell
$env:SERVER_URL="http://SERVER-IP:5000"
$env:PC_NUMBER="PCB-75"
$env:AGENT_API_KEY="same value as AGENT_API_KEY in backend\.env"
$env:USB_POLL_SECONDS="5"
node agent\monitor.js
```

### Registering the real pendrive

1. Start the agent on the PC and plug the pendrive in. The agent prints a line like
   `USB change: SanDisk Ultra [serial: 4C53...]`.
2. In the dashboard open **Hardware**, edit the PC's USB pendrive entry, and press
   **Use this drive** under "Drives detected on PCB-75". Save.
3. From then on only that exact pendrive counts. Pulling it out, or swapping in a
   different drive, raises an alert.

A pendrive entry with an empty serial number accepts any USB drive on that PC.

## Student sign-in screen, activity and exam rules (version 2)

The agent now also runs a small screen on the lab PC (default `http://127.0.0.1:4777/`, reachable only from that PC). Students sign in there with their registration number and password; the shared agent key never reaches the screen.

| Setting | Default | Meaning |
|---|---|---|
| `UI_PORT` | `4777` | Port of the sign-in screen. `0` turns the screen, activity reporting and exam rules off (USB watching only, as in version 1) |
| `LOCK_SCREEN` | `off` | `on` shows the screen full-screen while nobody is signed in, and as a small window while someone is (needs Microsoft Edge or Chrome) |
| `ENFORCEMENT` | `on` | `on` closes blocked programs and blocks blocked websites in exam sessions; `log` only reports what it would do; `off` never does |
| `ACTIVITY_SECONDS` | `30` | How often the open programs and idle time are reported (minimum 5) |
| `STATE_POLL_SECONDS` | `5` | How quickly the PC notices an exam starting or ending (minimum 1) |

Run `node monitor.js --check` to see what this PC can detect. See the main README for what an exam looks like and the limits of the lock.
