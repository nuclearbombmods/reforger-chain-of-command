// Long-term memory for commanders.
//
// Two layers:
//   1. Episodic log — automatically populated after every tick. One concise
//      entry per tick capturing: time, what woke them, monologue, and the
//      key actions they took. Bounded (keeps last N entries; older ones get
//      summarized later in M3).
//   2. Impressions — keyed by other commander id, free-text. Updated by the
//      LLM itself via `state_updates.impressions = { "<id>": "..." }` on a
//      tick where their view of someone changed.
//
// Both are rendered into subsequent prompts so commanders genuinely remember
// what's happened and what they think of each other.

import type { Action, IncomingEvent } from './schemas.js'
import { getCommander } from './state.js'
import { embed, embeddingsEnabled, topK } from './embeddings.js'

export type EpisodicEntry = {
  ts: number
  wakeReason: string       // short — what woke them this tick
  monologue: string        // their own inner thought from this tick
  actionsSummary: string   // one-line summary of structured commands they emitted
  notableComms?: string    // optional — the most memorable thing they said
  // Phase 3 (M11 hardening): optional embedding for semantic recall. Populated
  // asynchronously after the tick when AIBRIDGE_EMBED=1; absent otherwise.
  vector?: number[] | null
}

// Bound the episodic log size. Older entries will get compressed in M3.
const EPISODIC_CAP = 24

function summarizeActions(action: Action): string {
  if (action.commands.length === 0) return '(no commands)'
  return action.commands
    .map((c) => {
      const s = c.spec as Record<string, unknown>
      if (c.verb === 'issue_order') return `order(${s.target}: ${s.task})`
      if (c.verb === 'set_intent') return `intent("${String(s.content).slice(0, 50)}")`
      if (c.verb === 'set_squad_waypoint') {
        const p = s.point as [number, number, number]
        return `move(${p[0].toFixed(0)},${p[2].toFixed(0)})`
      }
      if (c.verb === 'publish_opord') return `OPORD(${(s.phases as unknown[]).length} phases: ${String(s.mission).slice(0, 40)})`
      if (c.verb === 'advance_phase') return `advance(${s.targetPhaseId ?? '+1'})`
      if (c.verb === 'approve_spawn') return `approve_spawn(${s.requestFrom}: ${s.count})`
      if (c.verb === 'approve_transport') return `approve_transport(${s.requestFrom}: ${s.kind} ${s.units})`
      if (c.verb === 'request_reinforcement') return `request_men(${s.count} for ${s.for})`
      if (c.verb === 'request_transport') return `request_${s.kind}(${s.units})`
      if (c.verb === 'allocate_ammo') return `ammo(${s.crates}x${s.kind} -> ${s.toUnit})`
      if (c.verb === 'schedule_supply_run') return `supply_run(${s.contents})`
      if (c.verb === 'motor_pool_maintenance') return `maint(${s.action} ${s.vehicleClass})`
      if (c.verb === 'demote') return `demote(${s.target})`
      if (c.verb === 'mount_vehicle') return `mount(${s.vehicleId})`
      if (c.verb === 'drive_to') return `drive_to`
      return c.verb
    })
    .join(', ')
}

function summarizeWake(events: IncomingEvent[]): string {
  if (events.length === 0) return '(routine tick)'
  // Most-important event first: situation_update > contact > order > intent > sitrep > coord > comms
  const priority: Record<string, number> = {
    situation_update: 0, contact: 1, order: 2, intent: 3, sitrep: 4, coord: 5, comms: 6,
  }
  const sorted = events.slice().sort((a, b) => (priority[a.type] ?? 99) - (priority[b.type] ?? 99))
  const top = sorted[0]!
  const from = top.from ? `from ${top.from}` : 'env'
  return `${top.type} ${from}: ${top.content.slice(0, 80)}`
}

export function recordTick(
  commanderId: string,
  events: IncomingEvent[],
  action: Action
): EpisodicEntry {
  const c = getCommander(commanderId)
  const entry: EpisodicEntry = {
    ts: Date.now(),
    wakeReason: summarizeWake(events),
    monologue: action.monologue,
    actionsSummary: summarizeActions(action),
    notableComms: action.say[0]?.content?.slice(0, 100),
  }
  if (c) {
    // Cast — episodicLog is unknown[] in the type to allow future shape changes.
    ;(c.episodicLog as EpisodicEntry[]).push(entry)
    if (c.episodicLog.length > EPISODIC_CAP) {
      c.episodicLog.splice(0, c.episodicLog.length - EPISODIC_CAP)
    }
    // Phase 3 (M11 hardening): fire-and-forget embedding compute. We don't
    // block the tick on it; the vector lands when the embedding model finishes
    // and the next semantic recall will see it.
    if (embeddingsEnabled()) {
      const text = `${entry.wakeReason}\n${entry.monologue}\n${entry.actionsSummary}${entry.notableComms ? '\n' + entry.notableComms : ''}`
      embed(text)
        .then((v) => {
          entry.vector = v
        })
        .catch(() => {
          /* swallow — entry stays without a vector, falls back to keyword recall */
        })
    }
  }
  return entry
}

// Phase 3 (M11 hardening): semantic recall. Given a query string, return the
// top-K most relevant episodic entries by cosine similarity. Falls back to
// keyword match when embeddings are off or no vectors exist yet.
export async function recallEpisodic(
  commanderId: string,
  query: string,
  k: number = 5
): Promise<EpisodicEntry[]> {
  const c = getCommander(commanderId)
  if (!c) return []
  const log = c.episodicLog as EpisodicEntry[]
  if (log.length === 0) return []

  if (embeddingsEnabled()) {
    const qv = await embed(query)
    if (qv) {
      const ranked = topK(qv, log, k)
      if (ranked.length > 0) return ranked.map((r) => r.item)
    }
  }

  // Keyword fallback: rank by simple word-overlap with the query.
  const qTokens = new Set(query.toLowerCase().split(/\W+/).filter(Boolean))
  const scored = log.map((e) => {
    const text = `${e.wakeReason} ${e.monologue} ${e.actionsSummary} ${e.notableComms ?? ''}`.toLowerCase()
    let score = 0
    for (const t of qTokens) if (t.length > 2 && text.includes(t)) score++
    return { e, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored
    .filter((s) => s.score > 0)
    .slice(0, k)
    .map((s) => s.e)
}

// Update impressions from LLM state_updates. Only commit values that are
// strings; refuse silently otherwise.
export function applyStateUpdates(commanderId: string, updates: Record<string, unknown>) {
  const c = getCommander(commanderId)
  if (!c) return
  const imp = updates.impressions
  if (imp && typeof imp === 'object' && !Array.isArray(imp)) {
    for (const [otherId, text] of Object.entries(imp as Record<string, unknown>)) {
      if (typeof text === 'string') c.impressions[otherId] = text
    }
  }
  const patterns = updates.enemyPatterns
  if (Array.isArray(patterns)) {
    for (const p of patterns) if (typeof p === 'string') c.enemyPatterns.push(p)
    // Cap enemy patterns at 20 — older ones drop off.
    if (c.enemyPatterns.length > 20) c.enemyPatterns.splice(0, c.enemyPatterns.length - 20)
  }
}

// Render recent episodic log + impressions of named commanders for the prompt.
export function renderMemoryForPrompt(commanderId: string, mentionedIds: string[]): string {
  const c = getCommander(commanderId)
  if (!c) return ''

  const lines: string[] = []

  // Recent episodic log — last 6 entries
  const recent = (c.episodicLog as EpisodicEntry[]).slice(-6)
  if (recent.length > 0) {
    lines.push('Things you remember from recent ticks (most recent last):')
    for (const e of recent) {
      lines.push(`  - "${e.monologue}" — actions: ${e.actionsSummary}`)
    }
  }

  // Impressions of mentioned commanders
  const impressions: string[] = []
  for (const id of mentionedIds) {
    const imp = c.impressions[id]
    if (imp) impressions.push(`  - ${id}: ${imp}`)
  }
  if (impressions.length > 0) {
    lines.push('')
    lines.push('Your impressions of others mentioned in this tick:')
    for (const i of impressions) lines.push(i)
  }

  // Enemy patterns
  if (c.enemyPatterns.length > 0) {
    lines.push('')
    lines.push('Patterns you have observed in the enemy:')
    for (const p of c.enemyPatterns.slice(-5)) lines.push(`  - ${p}`)
  }

  return lines.join('\n')
}

// Phase 3 (M11 hardening): async memory render that adds semantically-recalled
// older entries on top of the recent-and-impressions baseline. Caller queries
// using the wake reason as the search key, so the LLM sees "you also recall:
// [older relevant moments]" when those exist.
export async function renderMemoryForPromptAsync(
  commanderId: string,
  mentionedIds: string[],
  query: string
): Promise<string> {
  const base = renderMemoryForPrompt(commanderId, mentionedIds)
  if (!embeddingsEnabled()) return base

  const recall = await recallEpisodic(commanderId, query, 3)
  if (recall.length === 0) return base

  // Filter out anything already in the "recent" window — only surface deeper
  // memories the base render wouldn't show.
  const c = getCommander(commanderId)
  const recent = c ? (c.episodicLog as EpisodicEntry[]).slice(-6) : []
  const recentTs = new Set(recent.map((e) => e.ts))
  const older = recall.filter((e) => !recentTs.has(e.ts))
  if (older.length === 0) return base

  const lines = [
    base,
    '',
    'Older moments this situation reminds you of:',
    ...older.map(
      (e) =>
        `  - [${new Date(e.ts).toISOString().slice(11, 16)}] "${e.monologue}" — wake: ${e.wakeReason}`
    ),
  ]
  return lines.join('\n')
}
