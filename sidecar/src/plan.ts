// Battalion-level operations order (OPORD) state.
//
// A plan is a structured, multi-phase document published by the battalion CO.
// Once published, it becomes the standing reference for the entire chain;
// every commander's observation includes the current phase + its content.
//
// Phases advance via the `advance_phase` command from the battalion CO.

export type Phase = {
  id: string           // short slug ("recon", "assault", "consolidate")
  name: string         // human-readable
  content: string      // what is supposed to happen in this phase
  expectedDuration?: string // "30min", "2h", "on_signal"
}

export type Opord = {
  scenarioId: string
  publishedBy: string       // commander id (battalion_co)
  publishedAt: number
  situation: string         // overall situation summary at publish time
  mission: string           // one-line mission statement
  intent: string            // commander's intent (broader than current phase)
  phases: Phase[]
  currentPhaseIdx: number
  history: { phaseId: string; advancedAt: number; advancedBy: string }[]
}

let opord: Opord | null = null

// Pending approval state — when a general exists, OPORDs land here first.
let pendingOpord: Opord | null = null

export function publishOpord(o: Omit<Opord, 'publishedAt' | 'currentPhaseIdx' | 'history'>): Opord {
  opord = {
    ...o,
    publishedAt: Date.now(),
    currentPhaseIdx: 0,
    history: [],
  }
  return opord
}

// Submit for general approval rather than activate immediately.
export function submitOpordForApproval(o: Omit<Opord, 'publishedAt' | 'currentPhaseIdx' | 'history'>): Opord {
  pendingOpord = {
    ...o,
    publishedAt: Date.now(),
    currentPhaseIdx: 0,
    history: [],
  }
  return pendingOpord
}

export function getPendingOpord(): Opord | null {
  return pendingOpord
}

export function approveOpord(approverId: string, comments?: string): Opord | null {
  if (!pendingOpord) return null
  opord = pendingOpord
  // Annotate the approval in history.
  opord.history.push({
    phaseId: 'approval',
    advancedAt: Date.now(),
    advancedBy: `${approverId}${comments ? ' — ' + comments : ''}`,
  })
  pendingOpord = null
  return opord
}

export function rejectOpord(rejecterId: string, feedback: string): { rejected: Opord; feedback: string } | null {
  if (!pendingOpord) return null
  const rejected = pendingOpord
  pendingOpord = null
  return { rejected, feedback }
}

export function getOpord(): Opord | null {
  return opord
}

export function currentPhase(): Phase | null {
  if (!opord || opord.phases.length === 0) return null
  return opord.phases[opord.currentPhaseIdx] ?? null
}

export function advancePhase(targetPhaseId: string | undefined, by: string): { ok: boolean; phase?: Phase; error?: string } {
  if (!opord) return { ok: false, error: 'no OPORD published' }

  let newIdx: number
  if (targetPhaseId) {
    newIdx = opord.phases.findIndex((p) => p.id === targetPhaseId)
    if (newIdx === -1) return { ok: false, error: `phase '${targetPhaseId}' not in OPORD` }
  } else {
    newIdx = opord.currentPhaseIdx + 1
    if (newIdx >= opord.phases.length) return { ok: false, error: 'already at final phase' }
  }

  const oldPhase = opord.phases[opord.currentPhaseIdx]
  opord.currentPhaseIdx = newIdx
  opord.history.push({
    phaseId: oldPhase?.id ?? '(none)',
    advancedAt: Date.now(),
    advancedBy: by,
  })
  return { ok: true, phase: opord.phases[newIdx] }
}

export function resetPlan() {
  opord = null
  pendingOpord = null
  strategicObjectives.clear()
}

// ---------------- Phase 2 (§10.3, §10.5): strategic constraints ----------------
//
// Political masters issue strategic objectives that sit *above* the OPORD. They
// render verbatim and non-negotiable at the top of every subordinate CO's
// prompt, faction-scoped. Updating a faction's objective replaces the prior one.

export type StrategicObjective = {
  content: string
  constraints: string[]
  setBy: string         // political_master commander id
  setAt: number
}

const strategicObjectives = new Map<string, StrategicObjective>()

export function setStrategicObjective(faction: string, obj: StrategicObjective): void {
  strategicObjectives.set(faction, obj)
}

export function getStrategicObjective(faction: string): StrategicObjective | null {
  return strategicObjectives.get(faction) ?? null
}

export function renderStrategicConstraintsFor(faction: string): string {
  const obj = strategicObjectives.get(faction)
  if (!obj) return ''
  const lines = [
    'STRATEGIC OBJECTIVE (from political leadership — non-negotiable on a single tick):',
    obj.content,
  ]
  if (obj.constraints.length > 0) {
    lines.push('Constraints:')
    for (const c of obj.constraints) lines.push(`- ${c}`)
  }
  return lines.join('\n')
}

// Render the plan + current phase as prompt-friendly text. General and
// battalion CO see the full plan; lower ranks (and staff officers) see a
// digest focused on the current phase.
export function renderPlanForCommander(rank: 'battalion_co' | 'company_co' | 'platoon_lead' | 'squad_lead' | 'base_co' | 'general' | 'staff_officer' | 'brigade_co' | 'division_co' | 'political_master' | 'air_boss' | 'flight_lead' | 'fdc_chief' | 'battery_co' | 'armor_co' | 'engineer_co' | 'sof_team_lead'): string {
  // General sees pending OPORD as their main thing to review.
  if (rank === 'general' && pendingOpord) {
    const phasesList = pendingOpord.phases
      .map((p, i) => `  ${i + 1}. ${p.name} (${p.id})${p.expectedDuration ? ` [${p.expectedDuration}]` : ''}: ${p.content}`)
      .join('\n')
    return [
      'A PENDING OPORD is awaiting your approval:',
      `  Submitted by: ${pendingOpord.publishedBy}`,
      `  Mission: ${pendingOpord.mission}`,
      `  Intent: ${pendingOpord.intent}`,
      `  Situation at submission: ${pendingOpord.situation}`,
      `  Proposed phases:\n${phasesList}`,
      '',
      'Decide whether to approve_opord, reject_opord (with feedback), or set_strategic_guidance to redirect.',
    ].join('\n')
  }

  if (!opord) return 'No operations order has been published yet. You are operating without a battalion plan.'

  const phase = currentPhase()
  const phaseLine = phase
    ? `Current phase: **${phase.name}** (id=${phase.id}). ${phase.content}`
    : 'No phase active.'

  if (
    rank === 'battalion_co' ||
    rank === 'general' ||
    rank === 'brigade_co' ||
    rank === 'division_co'
  ) {
    const phasesList = opord.phases
      .map((p, i) => `  ${i === opord!.currentPhaseIdx ? '▶' : ' '} ${i + 1}. ${p.name} (${p.id})${p.expectedDuration ? ` [${p.expectedDuration}]` : ''}: ${p.content}`)
      .join('\n')
    return [
      `Mission: ${opord.mission}`,
      `Intent: ${opord.intent}`,
      `Situation at publish: ${opord.situation}`,
      `Phases:\n${phasesList}`,
      phaseLine,
    ].join('\n\n')
  }

  return [
    `Battalion mission: ${opord.mission}`,
    `Battalion intent: ${opord.intent}`,
    phaseLine,
  ].join('\n')
}
