# TriFlow mediasoup SFU

The SFU is a separate Node.js process. FastAPI remains the authentication and application API; this service verifies the same HS256 JWTs using `DEVNEXUS_JWT_SECRET_KEY` from `fyp-back/.env`.

## Local development

From `fyp-back/sfu`:

```powershell
npm install
npm run dev
```

`npm run dev` loads `../.env`. The frontend connects to `ws://localhost:8001` by default. Override this with `VITE_SFU_WS_URL` in the frontend environment when needed.

On Windows, mediasoup starts a native `mediasoup-worker.exe` subprocess. If startup reports `spawn UNKNOWN`, check Windows Application Control or Smart App Control events: an execution policy may be blocking that worker. On a managed computer, ask the administrator to approve a trusted build. Otherwise, run the SFU in an approved Linux or container environment. Do not disable or bypass Windows security controls to launch it.

### Run the SFU in Docker Desktop on Windows

From `fyp-back\sfu`, with Docker Desktop using Linux containers and the real
`DEVNEXUS_JWT_SECRET_KEY` set in `fyp-back/.env`, run:

```powershell
$env:PATH = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:PATH"
docker compose --env-file ..\.env up --build
```

The Compose setup builds the SFU in a Linux Node.js container, so it uses
mediasoup's Linux worker instead of the Windows executable. It publishes the
signaling port and a small media-port range only on localhost for local
development. Confirm startup at `http://localhost:8001/health`; the frontend's
default SFU address is already `ws://localhost:8001`.

Stop it with `Ctrl+C`, then run `docker compose --env-file ../.env down`.
The default announced address is for same-computer testing only. For other
devices on your network, set `MEDIASOUP_ANNOUNCED_ADDRESS` to this computer's
reachable LAN IP and configure matching firewall and port-forwarding rules.

The local listener binds to `127.0.0.1`, which is suitable only when the browser and SFU run on the same machine. For deployment, bind to `0.0.0.0`, set `MEDIASOUP_ANNOUNCED_ADDRESS` to the SFU's reachable public IP or DNS name, and allow the configured mediasoup UDP/TCP media port range through the host firewall and network firewall. Put the signaling WebSocket behind TLS (`wss://`) in production.

## Current scope

This is a single-process development SFU. Room and transport state is in memory; use room affinity and a deliberate worker/router allocation strategy before running multiple SFU instances. Meeting recording, consent persistence, and transcription are not implemented by this service.
