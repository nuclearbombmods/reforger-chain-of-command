# Reforger Chain of Command

> **⚠️ NOT READY. EARLY RESEARCH. DO NOT RUN IN PRODUCTION. ⚠️**
>
> This is heavy development. Compiles, but unproven end-to-end live in a
> Reforger dedicated server under load. Expect bugs, prompt-tuning gaps,
> hallucinations, crashes, and incomplete features. Posted publicly so
> others can read the design and learn from it, not as a turnkey mod.

## What this is

An experiment in replacing Arma Reforger's command-and-control with a chain
of LLM-driven officers — every officer from squad leader up to a civilian
political master is its own agent with a persona, a memory, and a job to do.
You spectate from above (Game Master) and watch the war get fought by
characters who actually *think*, talk to each other, push back on orders,
remember each other across sessions, and sometimes get it wrong on purpose
because that's who they are.

**It is not** a combat-AI upgrade. Stock Reforger AI still fights, takes
cover, reloads, and dies. The LLM operates at the *intent* / *order* level —
who attacks where, when, with whom, why, and what they say about it.

**It is** a director's-chair sandbox where two opposing chains of command —
each a handful of named officers with their own dispositions and incomplete
information — fight a war and you watch from above. The firefight is the
consequence, not the focus.

Nearest analogues:
- *Crusader Kings* battles, but real-time and in 3D.
- *Command: Modern Operations* with a live narrative layer.
- The director's-room scenes in any good war film, made live and procedural.

## How it works (one paragraph)

Two pieces: a **mod** (Enfusion Script) that lives inside the Reforger
dedicated server and a **sidecar** (Node + Hono + Ollama) that lives wherever
you can run an LLM. The mod observes the world and emits events. The sidecar
holds per-commander belief state, builds rank-appropriate prompts, calls a
local model (defaults to Ollama with `gemma3:4b` / `gpt-oss:20b`), validates
the structured output, and emits decisions back to the mod. The mod
translates decisions into AIWaypoints, vehicle moves, comms broadcasts, CAS
runs, artillery, engineer tasks, and so on. Higher-rank verbs (commander's
intent, OPORDs, battalion allocation, deception, strategic objectives) flow
between commanders as events without ever touching the game world directly —
they shape what the next commander down decides to do.

## What's in here

- 17 commander ranks: squad lead → platoon → company → battalion → brigade
  → division → general → political master, plus base/logistics, S-2 intel
  staff, an aviation cell (air boss + flight lead), an FDC + battery, armor
  CO, engineer CO, SOF team lead.
- Per-commander persona axes, drift, memory, impressions of peers, enemy
  patterns, internal stress/confidence/fatigue, scope violations + auto-
  demotion.
- OPORD publish/approve/reject workflow under a general; brigade
  battalion-allocation; political-master strategic objectives.
- Comms posture (open/restricted/blackout), SIGINT intercepts gated by real
  proximity, deception plants and feints with a director-only forensic log.
- Sitrep distortion through the chain (opt-in via `AIBRIDGE_DISTORT=1`).
- Trust register: per-subordinate credibility score updated by post-
  engagement ground-truth reconciliation.
- Embedding-backed episodic memory (Ollama embeddings, opt-in via
  `AIBRIDGE_EMBED=1`).
- End-of-session dispatch — the highest-ranking surviving officer writes
  the official history of the engagement in their voice.
- Cross-session persistence: territory ownership, attrition, supply,
  commander career sheets — all survive sidecar restarts.
- TTS plumbing (Piper) and procedural portrait endpoints (placeholder SVG
  or AUTOMATIC1111 Stable Diffusion) for director-side rendering.
- Mod-side: per-squad LLM tick loop, perception extractor, waypoint
  applier, vehicle manager, spawn coordinator, promotion handler (in-place
  replacement when a commander dies), comms display, intercept emitter,
  trust reconciliation poster, campaign observer.

See [`DESIGN.md`](DESIGN.md) for the full architecture (vision, agent
model, action vocabulary, observation model, constraints, deployment,
milestones M0–M12 and Phase 2/3/4 expansion notes).

## Hardware floor

| Component | What runs there | Min realistic |
|---|---|---|
| LLM brains | Ollama with 4B/20B/27B mixed models | Mac Studio M2 Ultra · RTX 4090+ · H100/H200 server |
| Reforger Linux dedicated server | Docker container | Same machine or a separate beefy box |
| Reforger client | Game Master spectator | Any modern gaming PC |

The sidecar itself is cheap. All the cost is in Ollama inference latency.
Will not work on a laptop.

## Repo layout

```
DESIGN.md                       # Full design doc (60K+ words)
sidecar/                        # Node + Hono + Zod + Ollama
  scenarios/the-push.json       # 25-commander quick test
  scenarios/the-campaign.json   # 156 commanders / 60 squads / side
  prompts/                      # Per-rank system prompts (16 templates)
  src/                          # State, plan, memory, orders, prompts,
                                # llm, deception, distortion, embeddings,
                                # tts, portraits, campaign, persistence, ...
server/
  docker-compose.yml            # Reforger Linux dedicated server (Docker)
  mods/AiBridge/                # Enfusion mod source — build via Workbench
    Scripts/Game/...            # ~30 .c files across Boot, Controller,
                                # Comms, Http, Spawns, Vehicles, Promotion,
                                # Perception, Phase2 (intercept, deception,
                                # campaign, effects, dispatchers, ...)
```

## How to run

### Brain box (Mac / Linux with Ollama)

```bash
ollama pull gemma3:4b
ollama pull gpt-oss:20b
ollama pull nomic-embed-text   # only if AIBRIDGE_EMBED=1

cd sidecar && npm install && npm start
# Optional env toggles:
#   AIBRIDGE_PERSIST=./state/run.json
#   AIBRIDGE_CAMPAIGN_PERSIST=./state/campaign.json
#   AIBRIDGE_EMBED=1
#   AIBRIDGE_DISTORT=1
#   AIBRIDGE_TTS=piper   AIBRIDGE_TTS_URL=http://127.0.0.1:5500
#   AIBRIDGE_PORTRAIT=placeholder   # or stable_diffusion_a1111

# In another terminal — start the Reforger dedicated server:
cd server && docker compose up
```

### Build the mod (Windows-only step, requires Enfusion Workbench)

```cmd
"C:\Program Files (x86)\Steam\steamapps\common\Arma Reforger Tools\ArmaReforgerWorkbenchSteamDiag.exe" -wbModule=ResourceManager -buildData -gproj=server\mods\AiBridge\AiBridge.gproj -platform=HEADLESS
```

The built `resourceDatabase.rdb` lands next to `AiBridge.gproj`. Push it
back to wherever your dedicated server reads mods from; flip on
`-addons AiBridge` in `server/docker-compose.yml`; restart.

### Smoke test the sidecar without Reforger

```bash
curl localhost:8787/health
curl -X POST localhost:8787/scenario/load/the-push
curl -X POST localhost:8787/scenario/run -d '{
  "startCommanderId": "ussr-bn",
  "wakeEvent": { "type": "situation_update", "content": "NATO holds the bridge." },
  "maxRounds": 12
}'
curl localhost:8787/intercept/log
curl localhost:8787/deception/log
curl localhost:8787/careers
```

## Known issues (read this)

- **LLM hallucination is non-trivial.** Commanders occasionally invent
  facts ("friendly fire" when the wake event said "ambush"). Prompt
  tuning hasn't fully suppressed this.
- **Not yet stress-tested live.** Compiles, boots, ticks in isolation.
  Has not been run at 156 commanders against a live Reforger server
  for an hour straight.
- **A few dispatchers actuate via best-effort prefabs** (CAS run uses
  the stock armed UH-1H / Mi-8MT — better gunship prefabs would improve
  fidelity).
- **TTS in-engine playback is a placeholder.** Sidecar produces WAVs and
  the URL is broadcast to the director; in-engine audio routing needs
  one more engine-specific hook.
- **Many features are opt-in via env flags** because their cost or
  dependencies are non-trivial (embeddings, distortion, TTS, portraits,
  persistence). Default boot is bare-minimum to keep latency predictable.
- **No license file yet.** Treat as all-rights-reserved unless/until
  that changes.

## Why public?

So the design is readable by other Reforger modders and AI-game folks who
might want to do something similar, or who want to argue with the choices.
Issues + PRs welcome but bear in mind the "not ready" disclaimer at the top.

## Acknowledgements

Reforger modding wiki, Bohemia samples, the `arexplorer.zeroy.com` mirror,
Ollama, Hono, the Enfusion Script API docs, and every dev who has put
sample mods on GitHub for the rest of us to learn from.
