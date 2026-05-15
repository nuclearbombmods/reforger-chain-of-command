// Phase 2 (§10.4, §10.5, §10.8 #2): info-warfare state.
//
// Three small stores, all module-level. Persistence is a §10.6 concern; for M10
// they live in process and reset with the scenario.
//
//  - commsPosture: per-commander broadcast discipline. Lookup is faction-level
//    by walking up the chain (a battalion CO's posture covers its subordinates
//    unless a sub-unit overrides downward). For M10 we keep it simple — every
//    commander reads their own entry, defaulting to 'open'.
//
//  - interceptInbox: per-faction queue of comms that landed in another
//    faction's range. The receiving faction's S-2 reads this on tick.
//
//  - deceptionLog: ground-truth list of plants and feints, for the director's
//    forensic UI and so we don't gaslight our own commanders.

import { listCommanders, getCommander, pushEvent, findStaffOfficerFor } from './state.js'

export type CommsPosture = 'open' | 'restricted' | 'blackout'

const commsPostureMap = new Map<string, CommsPosture>()  // commanderId -> posture

export function setCommsPosture(commanderId: string, level: CommsPosture, reason?: string): void {
  commsPostureMap.set(commanderId, level)
  if (reason) console.log(`[posture] ${commanderId} -> ${level} (${reason})`)
  else console.log(`[posture] ${commanderId} -> ${level}`)
}

export function getCommsPosture(commanderId: string): CommsPosture {
  return commsPostureMap.get(commanderId) ?? 'open'
}

export function clearCommsPostureState(): void {
  commsPostureMap.clear()
}

// ----------------- Intercept inbox -----------------
//
// The mod posts intercept events as they occur (POST /intercept). Sidecar
// drops them on the receiving faction's S-2 queue as an event with `channel:
// 'intercept'`. If no S-2 exists on the receiving side, the intercept is
// dropped silently (a faction without a staff section cannot exploit SIGINT).

export type InterceptRecord = {
  sourceFaction: string
  sourceCommanderId?: string          // who originally said it, if known
  receivingFaction: string
  channel: string
  content: string
  ts: number
}

const interceptLog: InterceptRecord[] = []

export function ingestIntercept(rec: InterceptRecord): { delivered: boolean; recipient?: string } {
  interceptLog.push(rec)
  // Find receiving faction's S-2 — for M10 we route to the first battalion CO
  // on that faction that has an S-2 attached. A multi-battalion faction would
  // route by AO proximity; that's an §10.8 #2 refinement.
  const co = listCommanders().find(
    (c) => c.faction === rec.receivingFaction && c.rank === 'battalion_co'
  )
  if (!co) return { delivered: false }
  const s2 = findStaffOfficerFor(co.id, 's2_intel')
  if (!s2) return { delivered: false }
  pushEvent(s2.id, {
    type: 'comms',
    from: rec.sourceCommanderId,
    content: `[INTERCEPT from ${rec.sourceFaction}] ${rec.content}`,
    channel: 'intercept',
    data: { kind: 'intercept', sourceFaction: rec.sourceFaction },
    ts: rec.ts,
  })
  return { delivered: true, recipient: s2.id }
}

export function listIntercepts(): InterceptRecord[] {
  return interceptLog.slice()
}

export function clearIntercepts(): void {
  interceptLog.length = 0
}

// ----------------- Deception log -----------------

export type DeceptionRecord =
  | { kind: 'plant'; planterId: string; targetFaction: string; channel: string; content: string; ts: number }
  | { kind: 'feint'; planterId: string; subordinateId: string; fakeObjective: string; realIntent: string; ts: number }

const deceptionLog: DeceptionRecord[] = []

export function logDeceptionPlant(
  planterId: string,
  targetFaction: string,
  channel: string,
  content: string
): void {
  deceptionLog.push({ kind: 'plant', planterId, targetFaction, channel, content, ts: Date.now() })
  console.log(`[deception] ${planterId} planted comms toward ${targetFaction} on ${channel}`)
}

export function logFeintCommit(
  planterId: string,
  subordinateId: string,
  fakeObjective: string,
  realIntent: string
): void {
  deceptionLog.push({ kind: 'feint', planterId, subordinateId, fakeObjective, realIntent, ts: Date.now() })
  console.log(`[deception] ${planterId} committed ${subordinateId} to feint at '${fakeObjective}'`)
}

export function listDeceptions(): DeceptionRecord[] {
  return deceptionLog.slice()
}

export function clearDeceptionLog(): void {
  deceptionLog.length = 0
}

// Convenience: a CO-level "did I plant or feint this?" check used by the
// distortion pass so we don't poison our own belief state.
export function isOwnDeception(commanderId: string, content: string): boolean {
  const cmdr = getCommander(commanderId)
  if (!cmdr) return false
  return deceptionLog.some(
    (d) =>
      d.kind === 'plant' &&
      d.planterId === commanderId &&
      d.content === content
  )
}
