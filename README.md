# R.A.I.K.O

R.A.I.K.O — the **Remote Artificial Intelligence Kernel Operator** — is a monorepo
for a remote Windows control platform. A mobile (and desktop) Flutter app talks to a
Fastify + WebSocket backend, which dispatches commands to a Windows agent running on
the target PCs. The agent can lock, sleep, restart, shut down, or open apps on the
host, with realtime online/offline state surfaced back to the phone.

## System Architecture

```mermaid
graph TB
    Mobile["📱 Mobile App<br/>(Android/iOS)"]
    Desktop["💻 Desktop App<br/>(Windows)"]
    Backend["⚙️ Backend<br/>(Fastify + WebSocket)"]
    Agent1["🖥️ Windows Agent<br/>(PC 1)"]
    Agent2["🖥️ Windows Agent<br/>(PC 2)"]
    DB["🗄️ PostgreSQL<br/>(Activity, Logs)"]
    TTS["🎤 Piper TTS<br/>(Voice Synthesis)"]

    Mobile -->|"WebSocket<br/>(commands, auth)"| Backend
    Desktop -->|"WebSocket<br/>(commands, auth)"| Backend
    Backend -->|"Command<br/>Dispatch"| Agent1
    Backend -->|"Command<br/>Dispatch"| Agent2
    Agent1 -->|"Status<br/>Heartbeat"| Backend
    Agent2 -->|"Status<br/>Heartbeat"| Backend
    Backend <-->|"Persistence"| DB
    Backend <-->|"Text → Audio"| TTS
    
    style Mobile fill:#4f46e5,color:#fff
    style Desktop fill:#4f46e5,color:#fff
    style Backend fill:#06b6d4,color:#fff
    style Agent1 fill:#8b5cf6,color:#fff
    style Agent2 fill:#8b5cf6,color:#fff
    style DB fill:#f59e0b,color:#fff
    style TTS fill:#10b981,color:#fff
```

## Voice Command Flow

```mermaid
sequenceDiagram
    participant User as 👤 User
    participant Mobile as 📱 Mobile App
    participant STT as 🎤 Speech-to-Text
    participant Backend as ⚙️ Backend
    participant Parser as 🧠 Intent Parser
    participant Agent as 🖥️ Windows Agent
    participant TTS as 🔊 Piper TTS

    User->>Mobile: Say "Lock the PC"
    Mobile->>STT: Activate microphone
    STT->>STT: Listen for speech
    STT->>Mobile: "lock the pc" (transcript)
    Mobile->>Backend: /api/intent-parse
    Backend->>Parser: Parse text + agents
    Parser->>Backend: {command: lock, target, confidence}
    Backend->>Agent: Dispatch lock command
    Agent->>Agent: Execute lock
    Agent->>Backend: Result success
    Backend->>TTS: Generate response
    TTS->>Backend: WAV audio
    Backend->>Mobile: Play audio
    Mobile->>User: 🔊 "PC locked"
```

## Command Dispatch Pipeline

```mermaid
graph LR
    Client["Client<br/>(Mobile/Desktop)"]
    Send["WebSocket<br/>Send"]
    Queue["Command<br/>Queue"]
    Dispatch["Dispatcher<br/>(Online Check)"]
    Online["Agent Online?"]
    DirectSend["Send to<br/>Agent"]
    WoL["Wake-on-LAN<br/>Magic Packet"]
    Execute["Execute<br/>Command"]
    Response["Record<br/>Result"]
    Return["Return to<br/>Client"]

    Client -->|"CommandSend"| Send
    Send --> Queue
    Queue --> Dispatch
    Dispatch --> Online
    Online -->|"Yes"| DirectSend
    Online -->|"No + WakeUp"| WoL
    Online -->|"No + Other"| Response
    DirectSend --> Execute
    Execute --> Response
    WoL --> Response
    Response --> Return
    
    style Client fill:#4f46e5,color:#fff
    style Online fill:#f59e0b,color:#000
    style Execute fill:#10b981,color:#fff
    style DirectSend fill:#10b981,color:#fff
    style WoL fill:#8b5cf6,color:#fff
```

## Quick Start with Docker

Deploy the complete backend stack in one command:

```bash
# Copy configuration template
cp .env.example .env

# Start backend + database with Docker Compose
docker-compose up -d

# Check status
docker-compose ps

# View logs
docker-compose logs -f backend
```

The backend API will be available at `http://localhost:8080`.

For detailed Docker deployment instructions, see [DOCKER_DEPLOYMENT.md](DOCKER_DEPLOYMENT.md).

## Mobile App Screenshots

<div style="display: flex; gap: 10px; overflow-x: auto; padding: 10px 0; scroll-behavior: smooth;">
  <img src="screenshots/01_screen.png" alt="Screenshot 2" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
  <img src="screenshots/02_screen.png" alt="Screenshot 3" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
  <img src="screenshots/03_screen.png" alt="Screenshot 4" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
  <img src="screenshots/04_screen.png" alt="Screenshot 5" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
  <img src="screenshots/05_screen.png" alt="Screenshot 6" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
  <img src="screenshots/06_screen.png" alt="Screenshot 7" style="width: 240px; height: auto; flex-shrink: 0; border-radius: 12px;">
</div>

## Desktop App Screenshots

<div >
  <img src="screenshots/Desktop-Screenshot.png" alt="Screenshot 1" style="width: 100%; height: auto; flex-shrink: 0; border-radius: 12px;">
</div>


## Repository Layout

```text
apps/
  mobile/          Flutter mobile client (Android + iOS)
  desktop/         Flutter Windows client: the same app as the phone, in a window
  backend/         Fastify + WebSocket control backend (TypeScript, PostgreSQL)
  agent-windows/   Workspace-aware Windows Node agent (dev mode)

packages/
  raiko_client/    The app itself: sign-in, PCs, commands, activity, settings
  raiko_ui/        Shared Flutter widgets
  shared_theme/    Shared Flutter tokens and theme
  shared_types/    Shared TypeScript contracts (used by backend + agent)

tools/
  standalone-agent.mjs    The agent for Windows and Linux PCs (no monorepo needed)
  build.mjs               esbuild + pkg bundler -> tools/dist/ (Windows and Linux)
  package.json            Bundling toolchain (ws, esbuild, @yao-pkg/pkg)

docs/
  ARCHITECTURE.md         System design
  SRS.md                  Software requirements
  CODEX_PROMPTS.md        Prompt-by-prompt build checklist
  WORK_DONE.md            Implementation log
  PRODUCTION_PLAN.md      Deploy roadmap (Coolify + Cloudflare)
  STATUS_REPORT.md        Latest snapshot

.env.example              Configuration template for Docker deployment
DOCKER_DEPLOYMENT.md      Docker & Docker Compose deployment guide
Dockerfile               Multi-stage Alpine Node 22 image for the backend
docker-compose.yml       Complete stack with backend + PostgreSQL + Piper TTS
.dockerignore            Excludes Flutter apps, docs, and bundle artefacts
ecosystem.config.cjs     pm2 config (alternative: run backend on a Windows host)
```

## Monorepo Dependencies

```mermaid
graph TB
    SharedTypes["📦 shared_types<br/>(TypeScript)"]
    SharedTheme["📦 shared_theme<br/>(Flutter)"]
    RaikoUI["📦 raiko_ui<br/>(Flutter)"]
    RaikoClient["📦 raiko_client<br/>(Flutter)"]
    
    Backend["🔙 backend<br/>(Fastify)"]
    Agent["🖥️ agent-windows<br/>(Node)"]
    Mobile["📱 mobile<br/>(Flutter)"]
    Desktop["💻 desktop<br/>(Flutter)"]
    
    SharedTypes -->|"TypeScript contracts"| Backend
    SharedTypes -->|"TypeScript contracts"| Agent
    SharedTheme -->|"Colors, Theme"| RaikoClient
    RaikoUI -->|"Widgets, Components"| RaikoClient
    RaikoClient -->|"The app"| Mobile
    RaikoClient -->|"The app"| Desktop
    
    style SharedTypes fill:#f59e0b,color:#000
    style SharedTheme fill:#f59e0b,color:#000
    style RaikoUI fill:#f59e0b,color:#000
    style RaikoClient fill:#f59e0b,color:#000
    style Backend fill:#06b6d4,color:#fff
    style Agent fill:#8b5cf6,color:#fff
    style Mobile fill:#4f46e5,color:#fff
    style Desktop fill:#4f46e5,color:#fff
```

## Stack

- **Flutter** — Mobile (Android/iOS) and desktop (Windows) apps. Both run the same code from
  `raiko_client`, built on `raiko_ui` and `shared_theme`; the phone adds the camera and voice.
- **Node.js + TypeScript** — Backend (Fastify) and Windows agent. Workspaces are managed at the repo
  root (`npm install` once).
- **Fastify + WebSocket (`ws`)** — HTTP API with real-time WebSocket gateway for device registration, heartbeat, command dispatch, and status streaming.
- **PostgreSQL** — Persistence for devices, agents, activity logs, and command history.
  Auto-migrations run on backend boot when `RAIKO_RUN_MIGRATIONS=true`.
- **Piper TTS** — High-quality text-to-speech synthesis (`en_US-ryan-high` voice model).
  Generates 22050 Hz WAV files in ~1 second per sentence.
- **Speech-to-Text** — Device microphone input via `speech_to_text` package (7.3.0).
  Android permissions included, transcription works offline locally.
- **Rule-Based Intent Parser** — Backend command parsing (no API keys, no quota limits).
  Handles lock, sleep, restart, shutdown, open_app, wake_up, open_remote_desktop, set_name.
- **Wake-on-LAN** — UDP magic packet sender for powering on PCs remotely (port 9, standard).
- **Docker / Docker Compose** — Production deployment: `docker-compose up -d` 
  starts backend + PostgreSQL + Piper TTS in Alpine containers.

## Deployment Architecture

```mermaid
graph TB
    subgraph Local["🏠 Local Development"]
        DockerCompose["docker-compose.yml<br/>Backend + PostgreSQL + Piper"]
    end

    subgraph Coolify["☁️ Production Coolify"]
        CF["Cloudflare<br/>DNS"]
        LE["Let's Encrypt<br/>TLS"]
        App["Backend<br/>Container"]
        PG["PostgreSQL<br/>Container"]
        Piper["Piper TTS<br/>Container"]
    end

    subgraph Agent["🖥️ Windows PC"]
        AgentEXE["raiko-agent.exe"]
    end

    Mobile["📱 Mobile App"]
    Desktop["💻 Desktop App"]

    LocalDev["💻 Dev Machine"]
    LocalDev -->|"docker-compose up"| DockerCompose
    
    CF -->|"raiko.domain.com"| LE
    LE --> App
    App <-->|"Persist"| PG
    App <-->|"TTS"| Piper
    Mobile -->|"wss://raiko.domain.com/ws"| App
    Desktop -->|"wss://raiko.domain.com/ws"| App
    App -->|"Commands"| AgentEXE
    AgentEXE -->|"Heartbeat"| App

    style Local fill:#10b981,color:#fff
    style Coolify fill:#06b6d4,color:#fff
    style Agent fill:#8b5cf6,color:#fff
```

## Features

### Voice Command System
- **Real Speech-to-Text**: Microphone input via `speech_to_text` package (7.3.0)
- **Intent Parsing**: Rule-based command parser on backend (no API keys, works offline)
- **Text-to-Speech**: High-quality Piper TTS with `en_US-ryan-high` voice model
- **Animated Waveform**: Dual-color visualization (amber for user, cyan for assistant)
- **Voice Modal UI**: Glassmorphism design with suggestion chips and manual input

### Device Control Commands
- **Lock**: Lock Windows workstation
- **Sleep**: Put PC into sleep mode
- **Restart**: Reboot the system
- **Shutdown**: Power down the PC
- **Wake-on-LAN**: Power on PCs remotely (requires WoL enabled in BIOS)
- **Open App**: Launch any Windows application
- **Remote Desktop**: Launch AnyDesk for full remote control
- **Device Naming**: Set custom agent names

### Mobile App Highlights
- Per-device persistent UUID (no hardcoded IDs)
- Nothing to set up: sign in, then scan the QR code RAIKO shows on the PC
- The sign-in is kept in the phone's secure storage (Keystore / Keychain) and renewed while in use
- Auto-reconnect with exponential backoff and real-time `Connecting…` state
- Restart and shut down always ask first, by button and by voice
- Results and problems in plain words; a PC that is off says so
- Four screens: Home, PCs, Activity, and Settings
- Floating voice relay button with voice modal and suggestion phrases

### Connection Management
- The reason on Home while disconnected, with a Try again button
- Full command history and activity log

## Voice Engine State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    
    Idle -->|"User taps 'Start Voice'"| Listening
    Idle -->|"Voice Modal Open"| Idle
    
    Listening -->|"Speech Detected"| Processing
    Listening -->|"Timeout (10s)"| Error
    Listening -->|"User Cancels"| Idle
    
    Processing -->|"Intent Parsed"| Confirming
    Processing -->|"Parse Error"| Error
    
    Confirming -->|"Executing"| Executing
    Confirming -->|"Cancel"| Idle
    
    Executing -->|"Command Sent"| Speaking
    Executing -->|"Execution Error"| Error
    
    Speaking -->|"TTS Generated"| Speaking
    Speaking -->|"Audio Playing"| Speaking
    Speaking -->|"Playback Complete"| Idle
    Speaking -->|"TTS Error"| Error
    
    Error -->|"Retry"| Listening
    Error -->|"Dismiss"| Idle
    Error -->|"Back"| Idle
    
    note right of Listening
        Microphone active
        Waveform: Amber
        Status: "Listening..."
    end note
    
    note right of Processing
        Parsing intent
        Rule matching
        Confidence scoring
    end note
    
    note right of Executing
        WebSocket dispatch
        Command queued
        Waiting for result
    end note
    
    note right of Speaking
        Piper TTS
        Audio playback
        Waveform: Cyan
        Status: "Speaking..."
    end note
```

## Standalone Agent (Windows and Linux)

**To use it:** run `raiko-agent-setup` on Windows, or double-click the `.deb` on Linux Mint,
Ubuntu or Debian. It asks nothing and opens a page with a QR code to scan.

The agent lives in `tools/`. To work on it:

**A. As a Node script** (a PC with Node 22):
```bash
cd tools
npm install
npm start
```

**B. As a single file** (no Node needed on the target PC):
```bash
cd tools
npm install
RAIKO_SERVER_URL=https://raiko.<your-domain> npm run bundle         # dist/raiko-agent.exe
RAIKO_SERVER_URL=https://raiko.<your-domain> npm run bundle:linux   # dist/raiko-agent-linux
```
`RAIKO_SERVER_URL` is built into the file, so the person who runs it fills in nothing.

**C. As installers**, after bundling (Windows ones need Inno Setup 6):
```bash
npm run installer           # dist/raiko-agent-setup-<version>.exe
npm run installer:linux     # dist/raiko-agent-<version>.deb
npm run installer:desktop   # the desktop app, after flutter build windows
```

**Starting with the PC** is off. The switch "Start RAIKO when I sign in" is on the agent's page.

**Adding a PC:** start the agent. Its page opens in the browser with a QR code. In the
RAIKO app, sign in, tap Add a PC and scan it. The agent gets its own secret from the
server on the first start and keeps it encrypted; removing the PC in the app ends it.

**Supported commands:**
- `shutdown` — Power down the PC
- `restart` — Reboot the system
- `sleep` — Enter sleep mode
- `lock` — Lock the workstation
- `open_app` — Launch any Windows application
- `wake_up` — Receive Wake-on-LAN magic packets (requires WoL enabled in BIOS)
- `open_remote_desktop` — Launch AnyDesk for remote control
- `set_name` — Update agent display name

Set `"dryRun": true` in the config for a safe smoke test (commands log but don't execute).

## Workspace Commands

Install JS dependencies (workspaces resolve in one shot):
```bash
npm install
```

Build all Node workspaces:
```bash
npm run build
```

Run the backend in watch mode:
```bash
npm run dev:backend
```

Run backend migrations explicitly (auto-runs in production):
```bash
npm run migrate --workspace @raiko/backend
```

Run the (workspace-aware) Windows agent in watch mode:
```bash
npm run dev:agent
```

Flutter apps and packages are managed in their own directories with the standard
`flutter pub get`, `flutter analyze`, and `flutter test` workflows.

Build a release APK pointed at production:
```bash
cd apps/mobile
flutter build apk --release --dart-define=RAIKO_SERVER_URL=https://raiko.<your-domain>
```

Build the desktop app (`apps\desktop\build\windows\x64\runner\Release`):
```bash
cd apps/desktop
flutter build windows --release --dart-define=RAIKO_SERVER_URL=https://raiko.<your-domain>
```

The address is built into the app, so the person who uses it fills in nothing. Developers can
point an installed app at another server: long-press the name on the sign-in screen.

## Deployment

Two supported paths.

### Coolify (recommended, with custom domain)

The repo's `Dockerfile` is a multi-stage Alpine Node 22 build that compiles
`@raiko/shared-types` and `@raiko/backend`, then runs migrations on start. Coolify
handles Docker build, Let's Encrypt, and reverse-proxy automatically.

1. Cloudflare DNS: add `A` record `raiko.<your-domain>` → server IP (gray cloud).
2. Coolify: create a PostgreSQL resource, grab the internal connection string.
3. Coolify: create an Application from this repo, build pack **Dockerfile**, port
   `8080`, healthcheck `/health`. Set env vars:
   ```
   RAIKO_DATABASE_URL=postgres://postgres:<pass>@raiko-db:5432/postgres
   RAIKO_DATABASE_SSL_MODE=disable
   JWT_SECRET=<openssl rand -hex 32>
   ```
4. Bind `raiko.<your-domain>`, enable Let's Encrypt, deploy.

Full runbook in [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md).

### pm2 on a Windows host (LAN-only fallback)

`ecosystem.config.cjs` at the repo root keeps the backend alive on a Windows
machine. Useful when there's no server to deploy to yet.

```bash
npm install -g pm2 pm2-windows-startup
npm run build
pm2 start ecosystem.config.cjs
pm2 save
pm2-startup install
```

## Required Environment

Backend (set in Coolify env tab or `apps/backend/.env`):
- `RAIKO_DATABASE_URL` — Postgres connection string (required)
- `JWT_SECRET` — long random string that signs sign-ins (required in production)
- `RAIKO_DATABASE_SSL_MODE` — `disable` | `require` (default `disable`)
- `RAIKO_HOST` / `RAIKO_PORT` — defaults `0.0.0.0` / `8080`
- `RAIKO_RUN_MIGRATIONS` — `true` to auto-migrate on boot

Agent: nothing is required. For development only:
- `RAIKO_SERVER_URL` — another server, such as `http://192.168.1.20:8080`
- `RAIKO_PC_NAME` — the name shown in the app
- `RAIKO_DRY_RUN` — `true` answers commands without running them

An example lives at `apps/backend/.env.example`.


## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [SRS](docs/SRS.md)
- [Production Plan](docs/PRODUCTION_PLAN.md)
- [Status Report](docs/STATUS_REPORT.md)
- [Prompt Checklist](docs/CODEX_PROMPTS.md)
- [Work Done](docs/WORK_DONE.md)
- [Status Report](docs/STATUS_REPORT.md)
