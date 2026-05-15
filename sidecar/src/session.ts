// Phase 2 (§10.6, §10.9 M9/M11/M12): cross-session state and end-of-session
// machinery.
//
// Three responsibilities live here, all session-shaped:
//
//  1. Career sheets — short biographical state per commander that persists
//     across session boundaries. Populated by end-of-session dispatch.
//
//  2. Trust reconciliation — post-engagement, the mod POSTs ground-truth
//     deltas; we compare them against recent sitreps reported by each
//     subordinate and nudge the parent CO's per-subordinate trust score.
//
//  3. End-of-session dispatch — an LLM pass per side that writes the official
//     history of the session. Becomes seed material for the next session and
//     gets folded into surviving officers' impressions.

import {
  listCommanders,
  getCommander,
  updateTrustScore,
  type CommanderState,
  type Rank,
} from './state.js'
import { thinkFreeText } from './llm.js'

// ----------------- Career sheets (M12) -----------------

export type CareerSheet = {
  campaignsServed: number
  decorations: string[]            // free-text awards, e.g. "Defence of Bridge BR-01"
  blackMarks: string[]             // free-text failures
  notableLosses: string[]          // peers/subordinates whose loss they felt
  lastSummary: string              // one-paragraph career synopsis, refreshed end-of-session
}

const careerSheets = new Map<string, CareerSheet>()  // commanderId -> sheet

export function getCareerSheet(commanderId: string): CareerSheet | null {
  return careerSheets.get(commanderId) ?? null
}

export function ensureCareerSheet(commanderId: string): CareerSheet {
  let s = careerSheets.get(commanderId)
  if (!s) {
    s = {
      campaignsServed: 0,
      decorations: [],
      blackMarks: [],
      notableLosses: [],
      lastSummary: '',
    }
    careerSheets.set(commanderId, s)
  }
  return s
}

export function listCareers(): Array<{ commanderId: string; sheet: CareerSheet }> {
  return Array.from(careerSheets.entries()).map(([commanderId, sheet]) => ({ commanderId, sheet }))
}

export function clearCareerSheets(): void {
  careerSheets.clear()
}

// ----------------- Trust reconciliation (M9) -----------------
//
// The mod POSTs a list of ground-truth observations at engagement boundaries.
// We compare each to the most recent matching sitrep from each subordinate
// and nudge the parent's trust score.

export type GroundTruthDelta = {
  topic: string                    // e.g. "casualties at BR-01"
  groundTruth: string              // factual statement
  reportedBy: string               // commander id of the reporter we are evaluating
  parentId: string                 // their CO (whose trust score moves)
  matchScore: number               // [-1, 1]: -1 fully wrong, 0 unclear, 1 fully accurate
  weight?: number                  // optional importance weight, default 1
}

export function reconcileTrustScores(deltas: GroundTruthDelta[]): { updated: number } {
  let updated = 0
  for (const d of deltas) {
    // Scale match to a trust delta. Range chosen so a fully-wrong report drops
    // 10 points and a fully-accurate one adds 4. Asymmetric on purpose:
    // confidence is hard-won and easily lost.
    const baseDelta = d.matchScore >= 0 ? d.matchScore * 4 : d.matchScore * 10
    const weight = d.weight ?? 1
    const trustDelta = Math.round(baseDelta * weight)
    if (trustDelta === 0) continue
    updateTrustScore(d.parentId, d.reportedBy, trustDelta)
    updated++
  }
  return { updated }
}

// ----------------- End-of-session dispatch (M12) -----------------
//
// Walks the chain per faction, runs an LLM pass to produce a one-paragraph
// session synopsis per faction + per surviving CO, folds the result into
// career sheets and impressions.

export type SessionReport = {
  faction: string
  officialHistory: string                                  // faction-side narrative
  perCommander: Record<string, string>                     // commanderId -> career-line update
}

function rankIsCO(r: Rank): boolean {
  return (
    r === 'battalion_co' ||
    r === 'company_co' ||
    r === 'brigade_co' ||
    r === 'division_co' ||
    r === 'general'
  )
}

function summariseCommanderForLLM(c: CommanderState): string {
  const peers = c.peers.length ? `peers: ${c.peers.join(', ')}` : ''
  const subs = c.subordinates.length ? `subordinates: ${c.subordinates.join(', ')}` : ''
  const impressions = Object.entries(c.impressions)
    .map(([k, v]) => `  - ${k}: ${v}`)
    .join('\n')
  return [
    `${c.name} (${c.id}), ${c.rank}, ${c.faction}.`,
    `Persona flavor: ${c.persona.flavor}`,
    peers,
    subs,
    impressions ? `Impressions:\n${impressions}` : '',
    c.demotionHistory.length
      ? `Demotion history: ${c.demotionHistory.map((d) => `${d.fromRank}@${new Date(d.ts).toISOString()}`).join('; ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export async function runEndOfSessionDispatch(): Promise<SessionReport[]> {
  const factions = Array.from(new Set(listCommanders().map((c) => c.faction)))
  const reports: SessionReport[] = []

  for (const faction of factions) {
    const cs = listCommanders().filter((c) => c.faction === faction)
    const cos = cs.filter((c) => rankIsCO(c.rank))
    if (cos.length === 0) continue
    // Pick the highest-ranking surviving commander as the narrator.
    const rankOrder: Rank[] = [
      'political_master',
      'division_co',
      'brigade_co',
      'general',
      'battalion_co',
      'company_co',
    ]
    const narrator = rankOrder
      .map((r) => cs.find((c) => c.rank === r))
      .find((c): c is CommanderState => !!c)
    if (!narrator) continue

    const roster = cs.map(summariseCommanderForLLM).join('\n\n')

    const system = `You are ${narrator.name}, the senior surviving officer in the ${faction} forces. Write the official end-of-session dispatch from your faction's point of view. Two paragraphs. First paragraph: what happened in the engagement as you saw it (tone of voice consistent with your rank and persona). Second paragraph: name two or three officers whose conduct stood out, for good or ill, and say briefly why. Stay in character. Do not invent units or events not in the roster below.\n\nROSTER:\n${roster}`

    const user = 'Write the dispatch.'

    try {
      const t = await thinkFreeText(narrator.rank, system, user)
      const history = (t.text ?? '').trim() || '(no dispatch produced)'

      const perCommander: Record<string, string> = {}
      for (const c of cs) {
        const sheet = ensureCareerSheet(c.id)
        sheet.campaignsServed++
        // Cheap heuristic: if narrator mentioned this commander by name, record it.
        if (history.includes(c.name)) {
          const careerLine = `Mentioned by ${narrator.name} in session dispatch.`
          sheet.lastSummary = careerLine
          perCommander[c.id] = careerLine
        }
      }

      reports.push({ faction, officialHistory: history, perCommander })
    } catch (e) {
      console.warn(`[session] end-of-session dispatch failed for ${faction}:`, (e as Error).message)
      reports.push({
        faction,
        officialHistory: `(dispatch failed: ${(e as Error).message})`,
        perCommander: {},
      })
    }
  }

  return reports
}
