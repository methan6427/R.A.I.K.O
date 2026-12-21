# R.A.I.K.O Architecture

## Overview

R.A.I.K.O uses a hub-and-spoke architecture:

- Mobile app connects to backend over WebSocket
- Desktop app connects to backend over WebSocket
- Windows agent connects to backend over WebSocket
- Backend coordinates registration, activity tracking, and command routing

## Components

### `apps/mobile`

The Android app: `raiko_client` plus what only a phone has, the camera for scanning a PC's code
and voice.

### `apps/desktop`

The Windows app: `raiko_client` in a window. It controls PCs; it does not make this PC
controllable, which is the agent's job.

### `apps/backend`

Fastify HTTP server with a raw WebSocket gateway and feature modules:

- `auth`
- `devices`
- `commands`
- `activity`
- `automation`

### `apps/agent-windows`

TypeScript Node process intended to evolve into a Windows background service. It maintains a persistent backend WebSocket session and executes command handlers.

### `packages/raiko_client`

Everything the two apps share: sign-in and its encrypted storage, the connection to the backend,
and the Home, PCs, Activity and Settings pages. The layout follows the width, with tabs at the
bottom of a narrow window and at the side of a wide one.

### `packages/raiko_ui`

Reusable Flutter widgets:

- `RaikoCard`
- `RaikoButton`
- `RaikoHeader`
- `RaikoDeviceTile`
- `RaikoVoiceOrb`
- `RaikoStatusBadge`

### `packages/shared_theme`

Shared Flutter color tokens and app-wide Material theme configuration.

### `packages/shared_types`

Shared TypeScript enums and payload contracts for backend and agent communication.

## Message Flow

1. Agent sends `agent.register`
2. Client sends `device.register`
3. Client sends `command.send`
4. Backend forwards `command.dispatch`
5. Agent replies with `command.result`
6. Backend logs activity and broadcasts updates

## PostgreSQL

The repository includes schema-only SQL for:

- users
- devices
- agents
- command_logs
- automation_rules
- activity_logs