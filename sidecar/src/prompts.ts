import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { renderPersona } from './personas.js'
import { getCommander, nearbyMapFeatures, type CommanderState, type InternalState, type Rank } from './state.js'
import type { Observation, IncomingEvent } from './schemas.js'
import { renderPlanForCommander, renderStrategicConstraintsFor } from './plan.js'
import { renderCampaignForCommander } from './campaign.js'
import { renderDepotForFaction, outstandingFor, OUTSTANDING_CAP_VALUE } from './depot.js'
import { inFlightSpawns, inFlightTransports } from './spawns.js'
import { renderMemoryForPrompt, renderMemoryForPromptAsync } from './memory.js'
import { embeddingsEnabled } from './embeddings.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROMPTS_DIR = join(__dirname, '..', 'prompts')

function loadTemplate(name: string): string {
  return readFileSync(join(PROMPTS_DIR, `${name}.md`), 'utf8')
}

function templateForRank(rank: Rank, staffRole?: string): string {
  if (rank === 'political_master') return 'political-master'
  if (rank === 'division_co') return 'division-co'
  if (rank === 'brigade_co') return 'brigade-co'
  if (rank === 'general') return 'general'
  if (rank === 'battalion_co') return 'battalion-co'
  if (rank === 'company_co') return 'company-co'
  if (rank === 'base_co') return 'base-co'
  if (rank === 'platoon_lead') return 'platoon-lead'
  if (rank === 'air_boss') return 'air-boss'
  if (rank === 'flight_lead') return 'flight-lead'
  if (rank === 'fdc_chief') return 'fdc-chief'
  if (rank === 'battery_co') return 'battery-co'
  if (rank === 'armor_co') return 'armor-co'
  if (rank === 'engineer_co') return 'engineer-co'
  if (rank === 'sof_team_lead') return 'sof-team-lead'
  if (rank === 'staff_officer') {
    // Sub-role selects the specific staff template. Only S-2 ships in M7.
    if (staffRole === 's2_intel') return 'staff-officer-s2'
    return 'staff-officer-s2' // fallback while only one staff template exists
  }
  return 'squad-lead'
}

export function renderInternal(s: InternalState): string {
  const lines: string[] = []
  if (s.stress > 70) lines.push('You are highly stressed.')
  else if (s.stress > 40) lines.push('You feel pressure but stay composed.')
  else lines.push('You are calm and focused.')

  if (s.confidence > 70) lines.push('You feel confident in your judgement.')
  else if (s.confidence < 30) lines.push('Recent setbacks have eroded your confidence.')

  if (s.fatigue > 60) lines.push('You are tired; thinking takes effort.')

  return 'How you feel: ' + lines.join(' ')
}

function renderIncomingEvents(events: IncomingEvent[]): string {
  if (events.length === 0) return 'No new messages have arrived this tick.'
  const lines = events.map((ev) => {
    const from = ev.from ? `from ${ev.from}` : 'from the environment'
    return `- [${ev.type}] ${from}: ${ev.content}`
  })
  return 'Messages received this tick:\n' + lines.join('\n')
}

function namesList(ids: string[]): string {
  if (ids.length === 0) return '(none)'
  return ids
    .map((id) => {
      const c = getCommander(id)
      return c ? `${c.name} (${id})` : id
    })
    .join(', ')
}

// Phase 2 (§10.5): render the CO's trust register as prose hints. Neutral
// scores (40–60) are omitted to keep the prompt focused on the outliers that
// should actually shape this tick's reasoning.
function renderTrustHints(commander: CommanderState): string {
  const entries = Object.entries(commander.trust ?? {}).filter(
    ([, score]) => score < 40 || score > 60
  )
  if (entries.length === 0) return ''
  const lines = entries.map(([subId, score]) => {
    const sub = getCommander(subId)
    const who = sub ? `${sub.name} (${subId})` : subId
    if (score < 25) return `- ${who}: heavy discount — their reports have been consistently wrong.`
    if (score < 40) return `- ${who}: tends to misread the situation; weigh their reports lightly.`
    if (score > 80) return `- ${who}: reliable narrator; their reports have held up.`
    return `- ${who}: above-average track record on past reports.`
  })
  return 'Reporter-credibility notes (your read on each subordinate, accumulated over time):\n' + lines.join('\n')
}

export async function buildPrompt(commander: CommanderState, obs: Observation): Promise<{ system: string; user: string }> {
  const tmpl = loadTemplate(templateForRank(commander.rank, commander.staffRole))

  const personaDescription = renderPersona(commander.persona)
  const internalStateDescription = renderInternal(commander.internal)

  // Wake reason: prefer concrete situation cues over generic "routine tick".
  // For squad leaders, always anchor on position (from obs or scenario startPos)
  // so they have real coordinates to reason about.
  const effectivePos = obs.pos ?? commander.startPos
  let wakeReason: string
  if (obs.incomingEvents.length > 0) {
    let positionLine = ''
    if (effectivePos) {
      positionLine = ` Your current position is approximately [${effectivePos[0].toFixed(0)}, ${effectivePos[1].toFixed(0)}, ${effectivePos[2].toFixed(0)}].`
    }
    wakeReason = `You were woken by ${obs.incomingEvents.length} new message(s) this tick. Review them below.${positionLine}`
  } else if (effectivePos) {
    wakeReason = `Routine tick. Your squad is at position [${effectivePos[0].toFixed(0)}, ${effectivePos[1].toFixed(0)}, ${effectivePos[2].toFixed(0)}] with ${obs.memberCount ?? '?'} men.`
  } else {
    wakeReason = 'Routine tick. Nothing new from below or above; take stock.'
  }

  const incomingEvents = renderIncomingEvents(obs.incomingEvents)

  // Plan context — every commander sees the current OPORD digest, ranked
  // appropriately (battalion CO sees all phases; others see mission + current phase).
  const planDigest = renderPlanForCommander(commander.rank)

  // Map context — nearby features for grounding decisions in real terrain.
  const features = nearbyMapFeatures(effectivePos, 1500)
  let mapDigest: string
  if (features.length === 0) {
    mapDigest = 'No map features loaded.'
  } else {
    const lines = features.map(
      (f) => `- ${f.name} (${f.type}) at [${f.position[0]}, ${f.position[1]}, ${f.position[2]}]${f.notes ? ' — ' + f.notes : ''}`
    )
    mapDigest = 'Known terrain in your area of operations:\n' + lines.join('\n')
  }

  // Long-term memory: episodic log + impressions of commanders mentioned in
  // this tick's events. Helps the LLM remember who's who and what happened.
  const mentioned = new Set<string>()
  for (const ev of obs.incomingEvents) {
    if (ev.from) mentioned.add(ev.from)
  }
  // Phase 3 (M11 hardening): when embeddings are enabled, use the async render
  // that adds semantically-relevant older moments. Otherwise fall back to the
  // sync recent+impressions render.
  const memoryDigest = embeddingsEnabled()
    ? await renderMemoryForPromptAsync(commander.id, Array.from(mentioned), wakeReason)
    : renderMemoryForPrompt(commander.id, Array.from(mentioned))

  // Phase 2 (§10.5): strategic constraints render at the top of intel summary
  // so the LLM reads them before tactical context.
  const strategicHeader = renderStrategicConstraintsFor(commander.faction)
  let intelSummary: string
  if (commander.standingIntent) {
    intelSummary = `Standing intent from above: ${commander.standingIntent}\n\n${planDigest}\n\n${mapDigest}`
  } else {
    intelSummary = `${planDigest}\n\n${mapDigest}\n\nNo new enemy contacts reported.`
  }
  if (strategicHeader) {
    intelSummary = `${strategicHeader}\n\n${intelSummary}`
  }
  // Phase 3 (M12 hardening): higher-rank commanders see the campaign digest
  // (territory + supply summary). Tactical ranks (squad/platoon/flight/battery)
  // omit it to keep their prompts focused.
  const highRanks: Rank[] = ['general', 'division_co', 'brigade_co', 'battalion_co', 'base_co', 'air_boss', 'fdc_chief', 'armor_co', 'engineer_co', 'political_master']
  if (highRanks.includes(commander.rank)) {
    const campaignDigest = renderCampaignForCommander(commander.faction)
    if (campaignDigest) {
      intelSummary += `\n\n${campaignDigest}`
    }
  }

  // Phase 4 (depot/logistics): logistics-relevant ranks see the depot digest
  // (reserves, active friendly origins, constructions in progress). Anyone who
  // can emit approve_*/request_* benefits from knowing the current pool and
  // what is already inbound. Field commanders also see what's en route to them
  // so the LLM stops re-asking for the same thing.
  const depotAware: Rank[] = [
    'base_co', 'battalion_co', 'brigade_co', 'division_co', 'general',
    'engineer_co', 'company_co', 'armor_co', 'platoon_lead',
  ]
  if (depotAware.includes(commander.rank)) {
    const depotDigest = renderDepotForFaction(commander.faction)
    if (depotDigest) {
      intelSummary += `\n\n${depotDigest}`
    }
  }

  // Per-commander in-flight digest. Cheap to compute; render only if there is
  // anything actually inbound so we don't add noise to most ticks.
  const myInflightSpawns = inFlightSpawns().filter((s) => s.requestFrom === commander.id)
  const myInflightTransports = inFlightTransports().filter((t) => t.requestFrom === commander.id)
  if (myInflightSpawns.length > 0 || myInflightTransports.length > 0) {
    const lines: string[] = ['Inbound for you (do NOT re-request — wait for arrival):']
    for (const s of myInflightSpawns) {
      const min = Math.max(0, Math.round((s.deliverAt - Date.now()) / 60_000))
      lines.push(`  - ${s.count} men from ${s.originName ?? 'depot'}, ETA ${min} min`)
    }
    for (const t of myInflightTransports) {
      const min = Math.max(0, Math.round((t.deliverAt - Date.now()) / 60_000))
      lines.push(`  - ${t.kind} for ${t.units} units from ${t.originName ?? 'depot'}, ETA ${min} min`)
    }
    const outstanding = outstandingFor(commander.id)
    lines.push(`Outstanding requests: ${outstanding} / ${OUTSTANDING_CAP_VALUE}.`)
    intelSummary += `\n\n${lines.join('\n')}`
  }
  if (memoryDigest) {
    intelSummary += `\n\n${memoryDigest}`
  }
  // Append trust hints to the intel summary for CO ranks. Squad/platoon ranks
  // don't have a meaningful trust register yet.
  const trustHintsForIntel = renderTrustHints(commander)
  if (trustHintsForIntel && (commander.rank === 'battalion_co' || commander.rank === 'company_co' || commander.rank === 'general')) {
    intelSummary += `\n\n${trustHintsForIntel}`
  }

  const parent = commander.parent ? getCommander(commander.parent) : null
  const parentName = parent ? `${parent.name} (${parent.id})` : '(none — you are top of chain)'
  const parentCommander = parent
    ? `${parent.name} (${parent.id}), ${parent.rank.replace('_', ' ')}`
    : '(unattached — report up the chain via lateral comms)'

  const trustHints = renderTrustHints(commander)
  const strategicConstraints = renderStrategicConstraintsFor(commander.faction)

  const system = tmpl
    .replaceAll('{{name}}', commander.name)
    .replaceAll('{{rank}}', commander.rank.replace('_', ' '))
    .replaceAll('{{faction}}', commander.faction)
    .replaceAll('{{unitId}}', commander.unitId)
    .replaceAll('{{personaDescription}}', personaDescription)
    .replaceAll('{{internalStateDescription}}', internalStateDescription)
    .replaceAll('{{wakeReason}}', wakeReason)
    .replaceAll('{{incomingEvents}}', incomingEvents)
    .replaceAll('{{intelSummary}}', intelSummary)
    .replaceAll('{{subordinatesList}}', namesList(commander.subordinates))
    .replaceAll('{{peersList}}', namesList(commander.peers))
    .replaceAll('{{parentName}}', parentName)
    .replaceAll('{{parentCommander}}', parentCommander)
    .replaceAll('{{trustHints}}', trustHints || '(no notable credibility issues — treat reports at face value for now)')
    .replaceAll('{{strategicConstraints}}', strategicConstraints)
    .replaceAll('{{peers}}', namesList(commander.peers))

  const user = 'Decide. Respond with the JSON action.'

  return { system, user }
}
