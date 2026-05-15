// Logistics model: per-faction reserves, delivery ETAs, outstanding-order caps,
// engineer-built outposts, and territory-aware spawn origins.
//
// Approve_spawn / approve_transport route through here. The depot:
//   - decrements faction reserves (so commanders can't conjure infinite men),
//   - computes an ETA from a base time + distance to the chosen origin,
//   - records the chosen origin so the mod spawns at a friendly base/outpost
//     instead of materialising on top of the requester,
//   - tracks per-commander outstanding orders so the LLM can't spam requests,
//   - exposes a prompt digest so base CO / requesters see "X men inbound,
//     ETA 11 min" in their next tick instead of re-asking.
//
// Engineer outposts extend the set of valid spawn origins. When the engineer
// builds an outpost, that grid becomes a new friendly origin — exactly the
// "control area first, then more can come" mechanic the design asked for.

import { setTerritoryOwner, listTerritories, type Territory } from './campaign.js'

export type Vec3 = [number, number, number]

export type DepotInventory = {
  riflemenAvailable: number
  trucksAvailable: number
  apcsAvailable: number
  helosAvailable: number
}

export type Outpost = {
  id: string
  faction: string
  name: string
  kind: 'outpost' | 'field_depot' | 'repair_point' | 'aid_station' | 'helipad'
  position: Vec3
  builtBy: string
  builtAt: number
  status: 'building' | 'active' | 'destroyed'
  completeAt: number
}

const INITIAL_INVENTORY: DepotInventory = {
  riflemenAvailable: 200,
  trucksAvailable: 12,
  apcsAvailable: 8,
  helosAvailable: 4,
}

// All times are wall-clock milliseconds. Reforger has no time multiplier so
// game-time = real-time. Defaults are dev-friendly; production values can be
// cranked via env (AIBRIDGE_*_ETA_MS).
const env = process.env
function envInt(name: string, fallback: number): number {
  const raw = env[name]
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

const ETA_RIFLEMEN_BASE_MS = envInt('AIBRIDGE_RIFLEMEN_ETA_MS', 5 * 60_000)
const ETA_TRUCK_BASE_MS = envInt('AIBRIDGE_TRUCK_ETA_MS', 3 * 60_000)
const ETA_APC_BASE_MS = envInt('AIBRIDGE_APC_ETA_MS', 8 * 60_000)
const ETA_HELO_BASE_MS = envInt('AIBRIDGE_HELO_ETA_MS', 4 * 60_000)

// Distance term: 1 second per N metres between origin and requester. Rough
// truck speed on bad roads. Helo gets a cheaper rate.
const DISTANCE_MS_PER_METRE_GROUND = 50  // 50 ms / m  -> 20 m/s
const DISTANCE_MS_PER_METRE_AIR = 25     // 25 ms / m  -> 40 m/s

const OUTSTANDING_CAP = envInt('AIBRIDGE_OUTSTANDING_CAP', 4)

// Max distance from requester to a friendly origin before logistics refuses.
const MAX_DELIVERY_RANGE_M = envInt('AIBRIDGE_MAX_DELIVERY_RANGE_M', 6000)

// Build time for engineer constructions.
const BUILD_OUTPOST_MS = envInt('AIBRIDGE_BUILD_OUTPOST_MS', 8 * 60_000)
const BUILD_DEPOT_MS = envInt('AIBRIDGE_BUILD_DEPOT_MS', 5 * 60_000)
const BUILD_REPAIR_MS = envInt('AIBRIDGE_BUILD_REPAIR_MS', 4 * 60_000)
const BUILD_AID_MS = envInt('AIBRIDGE_BUILD_AID_MS', 4 * 60_000)
const BUILD_HELIPAD_MS = envInt('AIBRIDGE_BUILD_HELIPAD_MS', 6 * 60_000)

const inventory = new Map<string, DepotInventory>()
const outposts: Outpost[] = []
let nextOutpostId = 1

export function ensureInventory(faction: string): DepotInventory {
  let inv = inventory.get(faction)
  if (!inv) {
    inv = { ...INITIAL_INVENTORY }
    inventory.set(faction, inv)
  }
  return inv
}

export function getInventory(faction: string): DepotInventory {
  return ensureInventory(faction)
}

export function listOutposts(faction?: string): Outpost[] {
  if (!faction) return outposts.slice()
  return outposts.filter((o) => o.faction === faction)
}

export function activeOutposts(faction: string): Outpost[] {
  const now = Date.now()
  return outposts.filter(
    (o) => o.faction === faction && o.status !== 'destroyed' && now >= o.completeAt
  )
}

function buildTimeMs(kind: Outpost['kind']): number {
  switch (kind) {
    case 'outpost': return BUILD_OUTPOST_MS
    case 'field_depot': return BUILD_DEPOT_MS
    case 'repair_point': return BUILD_REPAIR_MS
    case 'aid_station': return BUILD_AID_MS
    case 'helipad': return BUILD_HELIPAD_MS
  }
}

export function registerOutpost(
  builtBy: string,
  faction: string,
  kind: Outpost['kind'],
  name: string,
  position: Vec3
): Outpost {
  const ms = buildTimeMs(kind)
  const rec: Outpost = {
    id: `outpost-${nextOutpostId++}`,
    faction,
    kind,
    name,
    position,
    builtBy,
    builtAt: Date.now(),
    completeAt: Date.now() + ms,
    status: 'building',
  }
  outposts.push(rec)
  return rec
}

export function markOutpostActive(id: string): boolean {
  const o = outposts.find((x) => x.id === id)
  if (!o) return false
  o.status = 'active'
  o.completeAt = Date.now()
  return true
}

export function markOutpostDestroyed(id: string): boolean {
  const o = outposts.find((x) => x.id === id)
  if (!o) return false
  o.status = 'destroyed'
  return true
}

export function resetDepot(): void {
  inventory.clear()
  outposts.length = 0
  nextOutpostId = 1
  outstandingByCommander.clear()
}

// ---------------- Outstanding-order tracking ----------------

const outstandingByCommander = new Map<string, number>()

export function outstandingFor(commanderId: string): number {
  return outstandingByCommander.get(commanderId) ?? 0
}

export function incrementOutstanding(commanderId: string): number {
  const n = outstandingFor(commanderId) + 1
  outstandingByCommander.set(commanderId, n)
  return n
}

export function decrementOutstanding(commanderId: string): number {
  const n = Math.max(0, outstandingFor(commanderId) - 1)
  outstandingByCommander.set(commanderId, n)
  return n
}

export function atOutstandingCap(commanderId: string): boolean {
  return outstandingFor(commanderId) >= OUTSTANDING_CAP
}

export const OUTSTANDING_CAP_VALUE = OUTSTANDING_CAP
export const MAX_DELIVERY_RANGE_M_VALUE = MAX_DELIVERY_RANGE_M

// ---------------- Origin selection ----------------

function dist2D(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0]
  const dz = a[2] - b[2]
  return Math.sqrt(dx * dx + dz * dz)
}

export type Origin = { name: string; position: Vec3; source: 'territory' | 'outpost' }

// Pick the nearest friendly spawn origin for a requester. Active outposts and
// captured-territory bases both count. Returns null if no friendly origin
// exists in range — the caller refuses the request and tells the LLM why.
export function nearestFriendlyOrigin(faction: string, requesterPos: Vec3 | null | undefined): Origin | null {
  const origins: Origin[] = []
  for (const t of listTerritories()) {
    if (t.owner !== faction) continue
    if (!t.position) continue
    origins.push({ name: t.name, position: t.position, source: 'territory' })
  }
  for (const o of activeOutposts(faction)) {
    origins.push({ name: o.name, position: o.position, source: 'outpost' })
  }
  if (origins.length === 0) return null

  // If we don't have a position to measure against, return the first origin.
  if (!requesterPos) return origins[0] ?? null

  let best: Origin | null = null
  let bestDist = Infinity
  for (const o of origins) {
    const d = dist2D(o.position, requesterPos)
    if (d < bestDist) {
      bestDist = d
      best = o
    }
  }
  if (best && bestDist <= MAX_DELIVERY_RANGE_M) return best
  return null
}

// ---------------- Delivery ETA ----------------

export type DeliveryQuote =
  | { ok: true; etaMs: number; origin: Origin }
  | { ok: false; reason: string }

export function quoteSpawnDelivery(
  faction: string,
  requesterId: string,
  count: number,
  requesterPos: Vec3 | null | undefined
): DeliveryQuote {
  if (count <= 0) return { ok: false, reason: 'count must be positive' }
  if (atOutstandingCap(requesterId)) {
    return {
      ok: false,
      reason: `${requesterId} is at the outstanding-request cap (${OUTSTANDING_CAP}). Wait for an in-flight delivery to arrive before approving another.`,
    }
  }
  const inv = ensureInventory(faction)
  if (inv.riflemenAvailable < count) {
    return {
      ok: false,
      reason: `Reserve pool exhausted: only ${inv.riflemenAvailable} men available, requested ${count}. Replenishment is slow; refuse or partial-approve.`,
    }
  }
  const origin = nearestFriendlyOrigin(faction, requesterPos)
  if (!origin) {
    return {
      ok: false,
      reason: `No friendly origin within ${MAX_DELIVERY_RANGE_M} m of the requester. Reinforcements need a controlled base or engineer outpost in range — capture one first or build forward.`,
    }
  }
  const distance = requesterPos ? dist2D(origin.position, requesterPos) : 0
  const etaMs = ETA_RIFLEMEN_BASE_MS + distance * DISTANCE_MS_PER_METRE_GROUND
  return { ok: true, etaMs, origin }
}

export function quoteTransportDelivery(
  faction: string,
  requesterId: string,
  kind: 'truck' | 'apc' | 'helo',
  units: number,
  requesterPos: Vec3 | null | undefined
): DeliveryQuote {
  if (units <= 0) return { ok: false, reason: 'units must be positive' }
  if (atOutstandingCap(requesterId)) {
    return {
      ok: false,
      reason: `${requesterId} is at the outstanding-request cap (${OUTSTANDING_CAP}). Wait for an in-flight delivery before approving another.`,
    }
  }
  const inv = ensureInventory(faction)
  const have = kind === 'truck' ? inv.trucksAvailable : kind === 'apc' ? inv.apcsAvailable : inv.helosAvailable
  if (have <= 0) {
    return {
      ok: false,
      reason: `No ${kind}s available in the motor pool. Refuse or wait for one to return from a previous run.`,
    }
  }
  const origin = nearestFriendlyOrigin(faction, requesterPos)
  if (!origin) {
    return {
      ok: false,
      reason: `No friendly origin within ${MAX_DELIVERY_RANGE_M} m of the requester. ${kind} needs a controlled base or engineer outpost in range.`,
    }
  }
  const distance = requesterPos ? dist2D(origin.position, requesterPos) : 0
  const baseMs = kind === 'truck' ? ETA_TRUCK_BASE_MS : kind === 'apc' ? ETA_APC_BASE_MS : ETA_HELO_BASE_MS
  const perMetre = kind === 'helo' ? DISTANCE_MS_PER_METRE_AIR : DISTANCE_MS_PER_METRE_GROUND
  const etaMs = baseMs + distance * perMetre
  return { ok: true, etaMs, origin }
}

export function consumeRiflemen(faction: string, count: number): void {
  const inv = ensureInventory(faction)
  inv.riflemenAvailable = Math.max(0, inv.riflemenAvailable - count)
}

export function consumeVehicle(faction: string, kind: 'truck' | 'apc' | 'helo'): void {
  const inv = ensureInventory(faction)
  if (kind === 'truck') inv.trucksAvailable = Math.max(0, inv.trucksAvailable - 1)
  else if (kind === 'apc') inv.apcsAvailable = Math.max(0, inv.apcsAvailable - 1)
  else inv.helosAvailable = Math.max(0, inv.helosAvailable - 1)
}

// Slow background replenishment so the reserve pool isn't permanently drained
// by attrition. One rifleman per (factor * minute), capped at the initial pool.
const REPLENISH_PER_MIN = Number(env.AIBRIDGE_RIFLEMEN_REPLENISH_PER_MIN ?? '4')

let replenishTimer: NodeJS.Timeout | null = null
export function startReplenishTimer(): void {
  if (replenishTimer) return
  replenishTimer = setInterval(() => {
    for (const inv of inventory.values()) {
      inv.riflemenAvailable = Math.min(INITIAL_INVENTORY.riflemenAvailable, inv.riflemenAvailable + REPLENISH_PER_MIN)
    }
  }, 60_000)
}

export function stopReplenishTimer(): void {
  if (replenishTimer) clearInterval(replenishTimer)
  replenishTimer = null
}

// ---------------- Prompt digests ----------------

export function renderDepotForFaction(faction: string): string {
  const inv = ensureInventory(faction)
  const outs = listOutposts(faction)
  const active = outs.filter((o) => o.status !== 'destroyed' && Date.now() >= o.completeAt)
  const building = outs.filter((o) => o.status !== 'destroyed' && Date.now() < o.completeAt)
  const lines: string[] = []
  lines.push(
    `Logistics reserves: ${inv.riflemenAvailable} men available, ${inv.trucksAvailable} trucks, ${inv.apcsAvailable} APCs, ${inv.helosAvailable} helos.`
  )
  if (active.length > 0) {
    lines.push(
      `Active friendly origins (where reinforcements spawn from): ` +
        active.map((o) => `${o.name} [${o.kind}]`).join(', ')
    )
  }
  if (building.length > 0) {
    const eta = building.map((o) => {
      const min = Math.max(0, Math.round((o.completeAt - Date.now()) / 60_000))
      return `${o.name} [${o.kind}, ETA ${min}m]`
    })
    lines.push(`Engineer constructions in progress: ${eta.join(', ')}`)
  }
  return lines.join('\n')
}

export function renderQueueForCommander(commanderId: string, queueDigest: string): string {
  const outstanding = outstandingFor(commanderId)
  const cap = OUTSTANDING_CAP
  const parts: string[] = []
  parts.push(`Your outstanding logistics requests: ${outstanding} / ${cap}.`)
  if (queueDigest) parts.push(queueDigest)
  return parts.join('\n')
}

// Helper exported so orders.ts can attribute a territory write back to a
// position when CampaignObserver doesn't yet send one.
export function updateTerritoryPosition(pointId: string, name: string, owner: string, position?: Vec3): Territory {
  const t = setTerritoryOwner(pointId, name, owner)
  if (position) (t as Territory).position = position
  return t
}
