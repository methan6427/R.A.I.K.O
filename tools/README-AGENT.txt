R.A.I.K.O Agent
================

Quick Start:
1. Double-click "R.A.I.K.O Agent Setup" from the Start Menu
2. Enter your backend URL and auth token
3. Agent starts automatically

Manual:
- Edit config.json with your backend details
- Double-click raiko-agent.exe to run

Configuration:
- config.json: Backend URL, auth token, agent ID, etc.
- setup-gui.ps1: Interactive setup wizard
- setup.ps1: CLI setup wizard

Linux (Linux Mint, Ubuntu, Debian, Fedora; 64-bit x86):
1. Save raiko-agent-linux in your home folder and make it runnable:
     chmod +x ~/raiko-agent-linux
2. Create ~/.config/raiko/config.json. agentId must differ from every other PC:
     {
       "backendWsUrl": "ws://192.168.1.XXX:8080/ws",
       "authToken": "your-token",
       "agentId": "agent-mint",
       "agentName": "Linux Mint"
     }
   Use ws:// for a backend on your network, wss:// only for a server with TLS.
3. Run it from a terminal on the desktop, without sudo:
     ~/raiko-agent-linux
Do not run raiko-agent.exe through Wine: it connects, but lock, sleep, restart and
shutdown only reach Wine, not Linux.

To start it when you log in (optional), save this as
~/.config/systemd/user/raiko-agent.service:
     [Unit]
     Description=RAIKO agent
     PartOf=graphical-session.target
     [Service]
     ExecStart=%h/raiko-agent-linux
     Restart=on-failure
     [Install]
     WantedBy=default.target
and run: systemctl --user enable --now raiko-agent

For more info:
https://github.com/methan6427/R.A.I.K.O
