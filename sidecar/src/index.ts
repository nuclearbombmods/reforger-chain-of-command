import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Observation, type Action, type IncomingEvent } from './schemas.js'
import {
  Scenario,
  initScenario,
  getCommander,
  listCommanders,
  pushEvent,
  drainEvents,
  commandersWithPendingEvents,
  setStore,
} from './state.js'
import { FileSnapshotStore } from './persistence.js'
import { buildPrompt } from './prompts.js'
import { thinkAsCommander } from './llm.js'
import { routeAction } from './orders.js'
import { recordTick, applyStateUpdates } from './memory.js'
import {
  pendingSpawns,
  pendingTransports,
  markSpawnInProgress,
  markSpawnComplete,
  markTransportInProgress,
  markTransportComplete,
  allSpawns,
  allTransports,
  resetSpawnCoordinator,
  inFlightSpawns,
  inFlightTransports,
} from './spawns.js'
import {
  getInventory,
  listOutposts,
  markOutpostActive,
  markOutpostDestroyed,
  decrementOutstanding,
  resetDepot,
  startReplenishTimer,
  renderDepotForFaction,
} from './depot.js'
import { promoteReplacement, type PromotionRequest } from './promotion.js'
import { generateRoster, rosterSummary } from './roster.js'
import {
  pendingEffects,
  allEffects,
  markEffectInProgress,
  markEffectComplete,
  resetEffectsQueue,
  type EffectKind,
} from './effects.js'
import { resetPlan, getStrategicObjective } from './plan.js'
import {
  ingestIntercept,
  listIntercepts,
  listDeceptions,
  clearIntercepts,
  clearDeceptionLog,
  clearCommsPostureState,
  getCommsPosture,
} from './deception.js'
import { reconcileTrustScores, listCareers, runEndOfSessionDispatch } from './session.js'
import { ensurePortrait, portraitProviderName } from './portraits.js'
import { voiceIdFor, ttsProviderName } from './tts.js'
import {
  initCampaign,
  setTerritoryOwner,
  listTerritories,
  ensureAttrition,
  recordCasualty,
  replenishUnit,
  listAttrition,
  ensureSupply,
  consumeSupply,
  listSupply,
  recordSessionEnd,
  listSessions,
  renderCampaignForCommander,
} from './campaign.js'

const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'

// Phase 2 (§10.6, §10.9 M11): if AIBRIDGE_PERSIST is set, swap the in-memory
// commander store for a JSON-snapshot store that loads on boot and writes on
// every state mutation. Survives sidecar restarts mid-engagement.
const PERSIST_PATH = process.env.AIBRIDGE_PERSIST
if (PERSIST_PATH) {
  setStore(new FileSnapshotStore(PERSIST_PATH))
  console.log(`[persistence] using FileSnapshotStore at ${PERSIST_PATH}`)
}

// Phase 3 (M12 hardening): campaign-level state (territory, attrition, supply)
// snapshots independently of commander state. Same opt-in pattern.
const CAMPAIGN_PATH = process.env.AIBRIDGE_CAMPAIGN_PERSIST ?? null
initCampaign(CAMPAIGN_PATH)
if (CAMPAIGN_PATH) console.log(`[campaign] snapshot path: ${CAMPAIGN_PATH}`)

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCENARIOS_DIR = join(__dirname, '..', 'scenarios')

const app = new Hono()

app.get('/health', async (c) => {
  const started = Date.now()
  let ollama: { status: 'ok' | 'unreachable'; models?: string[]; error?: string } = {
    status: 'unreachable',
  }
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2000) })
    if (r.ok) {
      const data = (await r.json()) as { models?: { name: string }[] }
      ollama = { status: 'ok', models: (data.models ?? []).map((m) => m.name) }
    } else {
      ollama = { status: 'unreachable', error: `HTTP ${r.status}` }
    }
  } catch (e) {
    ollama = { status: 'unreachable', error: (e as Error).message }
  }
  const commanders = listCommanders().map((c) => ({
    id: c.id,
    name: c.name,
    rank: c.rank,
    pendingEvents: c.events.length,
    scopeViolations: c.scopeViolations,
    mountedVehicle: c.mountedVehicle,
  }))
  return c.json({
    ok: true,
    sidecar: { listening: `${HOST}:${PORT}`, latencyMs: Date.now() - started },
    ollama,
    scenario: { commanders },
    coordinator: { pendingSpawns: pendingSpawns().length, pendingTransports: pendingTransports().length },
  })
})

app.post('/scenario/init', async (c) => {
  const raw = await c.req.json().catch(() => ({}))
  const parsed = Scenario.safeParse(raw)
  if (!parsed.success) {
    return c.json({ error: 'invalid scenario', details: parsed.error.format() }, 400)
  }
  resetSpawnCoordinator()
  resetEffectsQueue()
  resetPlan()
  clearIntercepts()
  clearDeceptionLog()
  clearCommsPostureState()
  resetDepot()
  const { count } = initScenario(parsed.data)
  console.log(`[scenario] loaded "${parsed.data.name}" with ${count} commanders`)
  return c.json({ ok: true, scenarioId: parsed.data.id, commanders: count })
})

app.post('/scenario/load/:id', async (c) => {
  const id = c.req.param('id')
  const path = join(SCENARIOS_DIR, `${id}.json`)
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return c.json({ error: 'scenario file not found', path }, 404)
  }
  const parsed = Scenario.safeParse(data)
  if (!parsed.success) {
    return c.json({ error: 'invalid scenario file', details: parsed.error.format() }, 400)
  }

  // Expand any roster-generation specs into commanders.
  const merged = { ...parsed.data, commanders: [...parsed.data.commanders] }
  if (parsed.data.generate && parsed.data.generate.length > 0) {
    for (const spec of parsed.data.generate) {
      const generated = generateRoster(spec)
      merged.commanders.push(...generated)
    }
    console.log(`[scenario] expanded ${parsed.data.generate.length} roster spec(s) -> ${merged.commanders.length} commanders total`)
  }

  resetSpawnCoordinator()
  resetEffectsQueue()
  resetPlan()
  clearIntercepts()
  clearDeceptionLog()
  clearCommsPostureState()
  resetDepot()
  const { count } = initScenario(merged)
  console.log(`[scenario] loaded "${parsed.data.name}" from disk with ${count} commanders`)
  return c.json({
    ok: true,
    scenarioId: parsed.data.id,
    commanders: count,
    breakdown: rosterSummary(merged.commanders),
  })
})

// ----------------- Spawn / transport coordinator -----------------
// Consumed by AiBridge_SpawnPoller.c in the mod. The mod polls /spawns/pending
// every few seconds, dispatches via Conflict's spawn / vehicle API, then POSTs
// /spawns/:id/complete to mark done.

app.get('/spawns/pending', (c) => {
  return c.json({ spawns: pendingSpawns(), transports: pendingTransports() })
})

app.get('/spawns/all', (c) => {
  return c.json({ spawns: allSpawns(), transports: allTransports() })
})

app.post('/spawns/:id/in_progress', (c) => {
  const id = c.req.param('id')
  const ok = id.startsWith('spawn-') ? markSpawnInProgress(id) : markTransportInProgress(id)
  return c.json({ ok })
})

app.post('/spawns/:id/complete', async (c) => {
  const id = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as { success?: boolean }
  const success = body.success !== false
  // Phase 4 (depot): mark complete returns the record now so we can wake the
  // requester and decrement their outstanding counter. The LLM sees the arrival
  // on its next tick instead of having to infer it from silence.
  const rec = id.startsWith('spawn-') ? markSpawnComplete(id, success) : markTransportComplete(id, success)
  if (rec) {
    decrementOutstanding(rec.requestFrom)
    if (success) {
      const isSpawn = id.startsWith('spawn-')
      const summary = isSpawn
        ? `${(rec as { count: number }).count} men arrived at your position.`
        : `${(rec as { kind: string }).kind} arrived at your position.`
      pushEvent(rec.requestFrom, {
        type: 'situation_update',
        from: rec.approvedBy,
        content: summary + (rec.originName ? ` Came from ${rec.originName}.` : ''),
        data: { kind: isSpawn ? 'spawn_arrived' : 'transport_arrived', id, originName: rec.originName },
        ts: Date.now(),
      })
    }
  }
  console.log(`[spawn] ${id} completed (success=${success}, recordFound=${!!rec})`)
  return c.json({ ok: !!rec })
})

// ----------------- Phase 3 — game-side effects queue -----------------
// Same shape as the spawn coordinator: higher-rank verbs that need a world
// effect (CAS run, artillery, engineer task, SOF task, armor posture, TTS
// playback) enqueue here; the mod's AiBridge_EffectsPoller polls and dispatches.

app.get('/effects/pending', (c) => c.json({ effects: pendingEffects() }))
app.get('/effects/all', (c) => c.json({ effects: allEffects() }))

app.post('/effects/:id/in_progress', (c) => {
  const id = c.req.param('id')
  const ok = markEffectInProgress(id)
  return c.json({ ok })
})

app.post('/effects/:id/complete', async (c) => {
  const id = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as { success?: boolean; error?: string }
  const success = body.success !== false
  const ok = markEffectComplete(id, success, body.error)
  console.log(`[effects] ${id} completed (success=${success}, ok=${ok})${body.error ? ' err=' + body.error : ''}`)
  return c.json({ ok })
})

// ----------------- Phase 2 (M9 hardening) — recent claims -----------------
// The mod-side trust reconciler needs to know what a squad lead recently
// *claimed* about a topic so it can compare against ground truth. We expose
// the recent episodic log filtered by free-text topic match.

app.get('/commander/:id/recent-claims', (c) => {
  const id = c.req.param('id')
  const topic = (c.req.query('topic') ?? '').toLowerCase()
  const cmdr = getCommander(id)
  if (!cmdr) return c.json({ error: 'no such commander', id }, 404)
  const log = (cmdr.episodicLog ?? []) as Array<{
    ts: number
    monologue: string
    actionsSummary: string
    notableComms?: string
    wakeReason: string
  }>
  const matches = log
    .filter((e) => {
      if (!topic) return true
      const blob = `${e.monologue} ${e.actionsSummary} ${e.notableComms ?? ''} ${e.wakeReason}`.toLowerCase()
      return topic.split(/\W+/).some((t) => t.length > 2 && blob.includes(t))
    })
    .slice(-10)
  return c.json({ commanderId: id, topic, claims: matches })
})

// ----------------- Phase 3 — RestContext throughput probe -----------------
// Tiny echo endpoint the mod's stress-tester calls back-to-back so DESIGN.md
// §8.5's "RestContext sustained throughput" question gets an empirical answer.

app.post('/throughput/echo', async (c) => {
  const body = await c.req.text().catch(() => '')
  return c.json({ ok: true, len: body.length, ts: Date.now() })
})

// ----------------- Promotion -----------------
// Mod POSTs when an LLM-cognized commander dies in game. Sidecar generates a
// fresh persona for the promoted soldier (in-place replacement; chain links
// are preserved) and wakes them + parent + subordinates with situation events.

app.post('/scenario/promote', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as PromotionRequest
  if (!body.oldCommanderId) {
    return c.json({ error: 'oldCommanderId required' }, 400)
  }
  const result = promoteReplacement(body)
  if (!result.ok) return c.json(result, 400)
  console.log(`[promotion] ${body.oldCommanderId} replaced (reason: ${body.reason ?? 'KIA'})`)
  return c.json(result)
})

// ----------------- Scenario runner (Mac-only chain demo) -----------------

app.post('/scenario/run', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    startCommanderId?: string
    wakeEvent?: IncomingEvent
    maxRounds?: number
  }
  const { startCommanderId, wakeEvent } = body
  const maxRounds = body.maxRounds ?? 12

  if (!startCommanderId || !wakeEvent) {
    return c.json({ error: 'startCommanderId and wakeEvent are required' }, 400)
  }
  if (!getCommander(startCommanderId)) {
    return c.json({ error: `commander not found: ${startCommanderId}` }, 404)
  }

  pushEvent(startCommanderId, wakeEvent)

  const trace: Array<{
    round: number
    commander: { id: string; name: string; rank: string }
    eventsConsumed: IncomingEvent[]
    action: Action
    latencyMs: number
    routedTo: string[]
  }> = []

  const queue: string[] = [startCommanderId]
  let round = 0
  const seen = new Set<string>()

  while (queue.length > 0 && round < maxRounds) {
    const commanderId = queue.shift()!
    if (seen.has(commanderId)) continue
    const commander = getCommander(commanderId)
    if (!commander) continue
    if (commander.events.length === 0) continue

    seen.add(commanderId)
    const events = drainEvents(commanderId)
    const obs: Observation = { commanderId, incomingEvents: events }

    const { system, user } = await buildPrompt(commander, obs)
    const t = await thinkAsCommander(commander.rank, system, user)

    const routedTo = await routeAction(commanderId, t.parsed)
    recordTick(commanderId, events, t.parsed)
    applyStateUpdates(commanderId, t.parsed.state_updates)

    console.log(
      `[run] round=${round} ${commander.name} (${commanderId}) latency=${t.latencyMs}ms ` +
        `monologue="${t.parsed.monologue}" routedTo=[${routedTo.join(', ')}]`
    )

    trace.push({
      round,
      commander: { id: commanderId, name: commander.name, rank: commander.rank },
      eventsConsumed: events,
      action: t.parsed,
      latencyMs: t.latencyMs,
      routedTo,
    })

    for (const id of commandersWithPendingEvents()) {
      if (!seen.has(id) && !queue.includes(id)) queue.push(id)
    }

    round++
  }

  return c.json({
    rounds: trace.length,
    halted: round >= maxRounds ? 'maxRounds reached' : 'queue drained',
    trace,
  })
})

// ----------------- Per-commander mod-side tick -----------------

app.post('/commander/:id/tick', async (c) => {
  const id = c.req.param('id')
  const raw = await c.req.json().catch(() => ({}))

  const obsParsed = Observation.safeParse(raw)
  if (!obsParsed.success) {
    return c.json({ error: 'invalid observation', details: obsParsed.error.format() }, 400)
  }
  const queued = drainEvents(id)
  const obs = { ...obsParsed.data, incomingEvents: [...obsParsed.data.incomingEvents, ...queued] }

  const commander = getCommander(id)
  if (!commander) {
    console.log(`[tick] commander=${id} not loaded — fallback`)
    const fallback: Action = {
      monologue: `(no commander '${id}' loaded — fallback action)`,
      say: [],
      commands: obs.pos
        ? [
            {
              verb: 'set_squad_waypoint',
              spec: { point: [obs.pos[0], obs.pos[1], obs.pos[2] + 50], urgency: 'routine' },
            },
          ]
        : [],
      state_updates: {},
    }
    return c.json(fallback)
  }

  try {
    const { system, user } = await buildPrompt(commander, obs)
    const t = await thinkAsCommander(commander.rank, system, user)
    const routedTo = await routeAction(id, t.parsed)
    recordTick(id, obs.incomingEvents, t.parsed)
    applyStateUpdates(id, t.parsed.state_updates)
    console.log(
      `[tick] commander=${id} model=${t.model} latency=${t.latencyMs}ms ` +
        `monologue="${t.parsed.monologue}" routedTo=[${routedTo.join(', ')}]`
    )
    return c.json(t.parsed)
  } catch (e) {
    console.error(`[tick] commander=${id} LLM error:`, (e as Error).message)
    const err: Action = {
      monologue: `(LLM error: ${(e as Error).message})`,
      say: [],
      commands: [],
      state_updates: {},
    }
    return c.json(err)
  }
})

app.post('/commander/:id/event', async (c) => {
  const id = c.req.param('id')
  const ev = (await c.req.json().catch(() => ({}))) as IncomingEvent
  const ok = pushEvent(id, ev)
  console.log(`[event] commander=${id} pushed=${ok}`, JSON.stringify(ev))
  return c.json({ ok })
})

// ----------------- Phase 2 (§10.4, §10.9 M10) — intercept ingest -----------
// Mod POSTs an intercept event when comms from one faction land in another
// faction's listening range under conditions (range + comms posture). Sidecar
// routes the intercept to the receiving faction's S-2 inbox.

app.post('/intercept', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    sourceFaction?: string
    sourceCommanderId?: string
    receivingFaction?: string
    channel?: string
    content?: string
    ts?: number
  }
  if (!body.sourceFaction || !body.receivingFaction || !body.content) {
    return c.json({ error: 'sourceFaction, receivingFaction, content required' }, 400)
  }
  const result = ingestIntercept({
    sourceFaction: body.sourceFaction,
    sourceCommanderId: body.sourceCommanderId,
    receivingFaction: body.receivingFaction,
    channel: body.channel ?? 'unknown',
    content: body.content,
    ts: body.ts ?? Date.now(),
  })
  return c.json(result)
})

app.get('/intercept/log', (c) => c.json({ intercepts: listIntercepts() }))
app.get('/deception/log', (c) => c.json({ deceptions: listDeceptions() }))

app.get('/posture/:id', (c) => {
  const id = c.req.param('id')
  return c.json({ commanderId: id, posture: getCommsPosture(id) })
})

// ----------------- Phase 2 (§10.5, §10.9 M9) — trust reconciliation --------
// Mod POSTs ground-truth deltas at engagement boundaries. Sidecar nudges
// the per-subordinate trust scores on the parent CO.

app.post('/trust/reconcile', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    deltas?: Array<{
      topic: string
      groundTruth: string
      reportedBy: string
      parentId: string
      matchScore: number
      weight?: number
    }>
  }
  if (!body.deltas || !Array.isArray(body.deltas)) {
    return c.json({ error: 'deltas[] required' }, 400)
  }
  const { updated } = reconcileTrustScores(body.deltas)
  console.log(`[trust] reconciled ${updated} delta(s)`)
  return c.json({ ok: true, updated })
})

// ----------------- Phase 2 (§10.9 M12) — session boundaries --------------
// /session/end triggers an end-of-session LLM dispatch per faction, writes
// the result into commander career sheets, and returns the dispatches.

app.post('/session/end', async (c) => {
  const reports = await runEndOfSessionDispatch()
  // Phase 3 (M12 hardening): also record a session entry in the campaign log
  // so the next session starts from a known closing state.
  const sessionId = `session-${Date.now()}`
  recordSessionEnd(sessionId)
  console.log(`[session] dispatched ${reports.length} faction report(s) and recorded ${sessionId}`)
  return c.json({ reports, sessionId })
})

app.get('/careers', (c) => c.json({ careers: listCareers() }))
app.get('/career/:id', (c) => {
  const id = c.req.param('id')
  const careers = listCareers()
  const found = careers.find((r) => r.commanderId === id)
  if (!found) return c.json({ error: 'no career sheet', commanderId: id }, 404)
  return c.json(found)
})

app.post('/session/strategic_objective/:faction', (c) => {
  const faction = c.req.param('faction')
  const obj = getStrategicObjective(faction)
  return c.json({ faction, objective: obj })
})

// ----------------- Phase 4 (§10.10 E) — portraits + TTS lookup -----------

app.get('/portrait/:id', async (c) => {
  const id = c.req.param('id')
  const cmdr = getCommander(id)
  if (!cmdr) return c.json({ error: 'no such commander', id }, 404)
  const result = await ensurePortrait({
    commanderId: cmdr.id,
    name: cmdr.name,
    rank: cmdr.rank,
    faction: cmdr.faction,
    flavor: cmdr.persona.flavor,
  })
  if (!result.ok) return c.json({ error: result.error, provider: result.provider }, 404)
  return new Response(new Uint8Array(result.bytes), {
    status: 200,
    headers: { 'Content-Type': result.mime, 'X-Cached': result.cached ? '1' : '0', 'X-Provider': result.provider },
  })
})

app.get('/tts/voice/:id', (c) => {
  const id = c.req.param('id')
  const cmdr = getCommander(id)
  if (!cmdr) return c.json({ error: 'no such commander', id }, 404)
  const voiceId = voiceIdFor(cmdr.id, cmdr.rank)
  return c.json({ commanderId: cmdr.id, voiceId, provider: ttsProviderName() })
})

app.get('/media/status', (c) => {
  return c.json({
    portrait: { provider: portraitProviderName() },
    tts: { provider: ttsProviderName() },
  })
})

// ----------------- Phase 3 (M12 hardening) — campaign state -----------

app.get('/campaign/territories', (c) => c.json({ territories: listTerritories() }))
app.post('/campaign/territories', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    pointId?: string
    name?: string
    owner?: string
    position?: [number, number, number]
  }
  if (!body.pointId || !body.name) return c.json({ error: 'pointId and name required' }, 400)
  const t = setTerritoryOwner(body.pointId, body.name, body.owner ?? '', body.position)
  return c.json({ ok: true, territory: t })
})

app.get('/campaign/attrition', (c) => c.json({ attrition: listAttrition() }))
app.post('/campaign/attrition/init', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { commanderId?: string; startStrength?: number }
  if (!body.commanderId || !body.startStrength) return c.json({ error: 'commanderId, startStrength required' }, 400)
  return c.json({ ok: true, attrition: ensureAttrition(body.commanderId, body.startStrength) })
})
app.post('/campaign/attrition/casualty', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { commanderId?: string; kind?: 'killed' | 'wounded'; count?: number }
  if (!body.commanderId || !body.kind) return c.json({ error: 'commanderId, kind required' }, 400)
  const a = recordCasualty(body.commanderId, body.kind, body.count ?? 1)
  return c.json({ ok: !!a, attrition: a })
})
app.post('/campaign/attrition/replenish', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { commanderId?: string; count?: number }
  if (!body.commanderId || !body.count) return c.json({ error: 'commanderId, count required' }, 400)
  const a = replenishUnit(body.commanderId, body.count)
  return c.json({ ok: !!a, attrition: a })
})

app.get('/campaign/supply', (c) => c.json({ supply: listSupply() }))
app.post('/campaign/supply/:faction/ensure', (c) => {
  const faction = c.req.param('faction')
  return c.json({ ok: true, supply: ensureSupply(faction) })
})
app.post('/campaign/supply/:faction/consume', async (c) => {
  const faction = c.req.param('faction')
  const body = (await c.req.json().catch(() => ({}))) as { ammoCrates?: number; fuelKilolitres?: number; rations?: number }
  const s = consumeSupply(faction, body)
  return c.json({ ok: !!s, supply: s })
})

app.get('/campaign/sessions', (c) => c.json({ sessions: listSessions() }))
app.post('/campaign/sessions/record', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: string; victor?: string }
  if (!body.id) return c.json({ error: 'id required' }, 400)
  recordSessionEnd(body.id, body.victor)
  return c.json({ ok: true })
})

app.get('/campaign/digest/:faction', (c) => {
  const faction = c.req.param('faction')
  return c.json({ faction, digest: renderCampaignForCommander(faction) })
})

// ----------------- Phase 4 (depot / logistics) -----------------
//
// Depot inventory + outpost registry. The mod's outpost dispatcher POSTs to
// /outposts/:id/active when construction completes and to /outposts/:id/destroyed
// when an outpost is overrun. /depot/:faction returns the prompt digest so a
// director can see what the LLM sees.

app.get('/depot/:faction', (c) => {
  const faction = c.req.param('faction')
  return c.json({
    faction,
    inventory: getInventory(faction),
    outposts: listOutposts(faction),
    inFlight: { spawns: inFlightSpawns(), transports: inFlightTransports() },
    digest: renderDepotForFaction(faction),
  })
})

app.get('/outposts', (c) => {
  return c.json({ outposts: listOutposts() })
})

app.get('/outposts/:faction', (c) => {
  const faction = c.req.param('faction')
  return c.json({ faction, outposts: listOutposts(faction) })
})

app.post('/outposts/:id/active', (c) => {
  const id = c.req.param('id')
  const ok = markOutpostActive(id)
  console.log(`[depot] outpost ${id} active=${ok}`)
  return c.json({ ok })
})

app.post('/outposts/:id/destroyed', (c) => {
  const id = c.req.param('id')
  const ok = markOutpostDestroyed(id)
  console.log(`[depot] outpost ${id} destroyed=${ok}`)
  return c.json({ ok })
})

// Boot the replenishment timer once the sidecar is alive. Replenishes the
// faction rifleman pool slowly (env-configurable rate). Vehicles are not
// replenished — losses are durable until the engineer cell builds a depot.
startReplenishTimer()

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  console.log(`sidecar listening on http://${info.address}:${info.port}`)
  console.log(`ollama target: ${OLLAMA_URL}`)
})
