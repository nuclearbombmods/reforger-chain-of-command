import { z } from 'zod'
import { PersonaAxes } from './personas.js'
import type { IncomingEvent } from './schemas.js'

export const Rank = z.enum([
  'squad_lead',
  'platoon_lead',
  'company_co',
  'battalion_co',
  'base_co',
  'general',
  // Phase 2 (§10): staff layer between sitrep firehose and the CO. Sub-role
  // distinguishes S-2 (intel) from future S-3 (ops) / S-4 (logistics).
  'staff_officer',
  // Phase 2 (§10.3) — vertical scope-up. Brigade and division sit between
  // general and battalion when scenarios opt in; political master sits above
  // the brass and represents civilian leadership.
  'brigade_co',
  'division_co',
  'political_master',
  // Phase 3 (§10.10 / branches of arms): off-the-org-chart specialty chains.
  // Each one is a small parallel hierarchy with its own verbs and operates
  // laterally to the infantry battalion CO.
  'air_boss',           // commands the aviation cell (CAS, MEDEVAC, transport helo)
  'flight_lead',        // a single flight/element working under air_boss
  'fdc_chief',          // fire direction center — owns the gun line
  'battery_co',         // a single artillery battery under FDC
  'armor_co',           // tank company commander (parallel to infantry company_co)
  'engineer_co',        // engineer company (bridges, mining, fortifications)
  'sof_team_lead',      // special operations cell; reports laterally to battalion
])
export type Rank = z.infer<typeof Rank>

// Phase 2 (§10.3): staff officers have a sub-role. v1 ships S-2 only; S-3/S-4
// land if/when needed. Plain string lets us extend without schema migration.
export const StaffRole = z.enum(['s2_intel'])
export type StaffRole = z.infer<typeof StaffRole>

// Faction is open-string with two known sides today. Coalition / civilian /
// insurgent factions slot in later by string id without schema migration.
export const Faction = z.enum(['USSR', 'US'])
export type Faction = z.infer<typeof Faction>

export const CommanderDecl = z.object({
  id: z.string(),
  name: z.string(),
  rank: Rank,
  faction: Faction,
  unitId: z.string(),
  parent: z.string().nullable(),
  subordinates: z.array(z.string()).default([]),
  peers: z.array(z.string()).default([]),
  persona: PersonaAxes,
  // Optional starting position. Useful when running the chain purely in the
  // sidecar (no game), so squad leaders have a real anchor for waypoints.
  startPos: z.tuple([z.number(), z.number(), z.number()]).optional(),
  // Phase 2 (§10.3): required when rank === 'staff_officer'. Ignored otherwise.
  staffRole: StaffRole.optional(),
})
export type CommanderDecl = z.infer<typeof CommanderDecl>

export const MapFeature = z.object({
  name: z.string(),
  type: z.enum(['bridge', 'town', 'ridge', 'forest', 'base', 'depot', 'crossroad', 'hill', 'river', 'objective']),
  position: z.tuple([z.number(), z.number(), z.number()]),
  notes: z.string().optional(),
})
export type MapFeature = z.infer<typeof MapFeature>

export const ScenarioMap = z.object({
  areaName: z.string(),
  features: z.array(MapFeature).default([]),
})
export type ScenarioMap = z.infer<typeof ScenarioMap>

// Generation spec for auto-building large rosters. If present, the loader
// expands it into commanders[] before validating.
export const RosterGenerationSpec = z.object({
  factionKey: Faction,
  generalName: z.string().optional(),
  battalionCoName: z.string().optional(),
  baseCoName: z.string().optional(),
  companies: z.number().int().positive(),
  platoonsPerCompany: z.number().int().positive(),
  squadsPerPlatoon: z.number().int().positive(),
  startPos: z.tuple([z.number(), z.number(), z.number()]).optional(),
})

export const Scenario = z.object({
  id: z.string(),
  name: z.string(),
  factions: z.array(Faction),
  commanders: z.array(CommanderDecl).default([]),
  map: ScenarioMap.optional(),
  // Optional roster generation specs. If present, the loader appends generated
  // commanders to the explicit commanders[] before scenario init.
  generate: z.array(RosterGenerationSpec).optional(),
})
export type Scenario = z.infer<typeof Scenario>

let currentMap: ScenarioMap | null = null

export function setScenarioMap(m: ScenarioMap | null) {
  currentMap = m
}

export function getScenarioMap(): ScenarioMap | null {
  return currentMap
}

// Distance for "relevant features" filtering in observation render.
function dist2D(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0]
  const dz = a[2] - b[2]
  return Math.sqrt(dx * dx + dz * dz)
}

export function nearbyMapFeatures(pos: [number, number, number] | undefined, radius = 1500): MapFeature[] {
  if (!currentMap) return []
  if (!pos) return currentMap.features.slice() // no position → return all (high-rank commanders)
  return currentMap.features.filter((f) => dist2D(pos, f.position) <= radius || f.type === 'base')
}

export type InternalState = {
  stress: number
  confidence: number
  fatigue: number
}

export type ActiveOrder = {
  id: string
  target: string
  spec: unknown
  ts: number
  status: 'pending' | 'acknowledged' | 'complete'
}

export type CommanderState = CommanderDecl & {
  internal: InternalState
  events: IncomingEvent[]            // queue of pending events for next tick
  activeOrders: ActiveOrder[]        // orders this commander has issued, still in flight
  standingIntent: string | null      // most recent intent received from above
  scopeViolations: number            // count of out-of-rank verbs emitted; auto-demote at threshold
  demotionHistory: { fromRank: Rank; ts: number; reason: string }[]
  // Vehicle state — for squad leaders who mount/drive.
  mountedVehicle: { vehicleId: string; role: string } | null
  episodicLog: unknown[]
  impressions: Record<string, string>
  enemyPatterns: string[]
  // Phase 2 (§10.5): per-subordinate trust score 0–100. Neutral default 50.
  // Updated offline post-engagement (M9). For M7 it is initialised and rendered
  // into prompts as prose, but never mutated.
  trust: Record<string, number>
}

// ----------------- Store abstraction -----------------
//
// All commander state lives behind this interface. The default impl is the
// in-process Map below; future work can swap in a SqliteStore for multi-hour
// campaign persistence or a vector-store-backed memory tier without touching
// any caller. Helpers exported from this module delegate to `activeStore`.

export interface CommanderStore {
  get(id: string): CommanderState | undefined
  set(id: string, state: CommanderState): void
  delete(id: string): void
  list(): CommanderState[]
  clear(): void
  size(): number
}

class InMemoryStore implements CommanderStore {
  private map = new Map<string, CommanderState>()
  get(id: string) { return this.map.get(id) }
  set(id: string, state: CommanderState) { this.map.set(id, state) }
  delete(id: string) { this.map.delete(id) }
  list() { return Array.from(this.map.values()) }
  clear() { this.map.clear() }
  size() { return this.map.size }
}

let activeStore: CommanderStore = new InMemoryStore()

// Swap in a different implementation (e.g. SqliteStore). Call at boot, before
// the first scenario init.
export function setStore(s: CommanderStore): void {
  activeStore = s
}

export function initScenario(s: Scenario): { count: number } {
  activeStore.clear()
  for (const c of s.commanders) {
    activeStore.set(c.id, {
      ...c,
      internal: { stress: 0, confidence: 50, fatigue: 0 },
      events: [],
      activeOrders: [],
      standingIntent: null,
      scopeViolations: 0,
      demotionHistory: [],
      mountedVehicle: null,
      episodicLog: [],
      impressions: {},
      enemyPatterns: [],
      trust: Object.fromEntries((c.subordinates ?? []).map((sid) => [sid, 50])),
    })
  }
  setScenarioMap(s.map ?? null)
  return { count: activeStore.size() }
}

/**
 * Demote a commander one step down the rank ladder. Returns the new rank or
 * null if they were already at the bottom / not demotable.
 */
export function demoteCommander(id: string, reason: string, newRank: Rank): boolean {
  const c = activeStore.get(id)
  if (!c) return false
  c.demotionHistory.push({ fromRank: c.rank, ts: Date.now(), reason })
  c.rank = newRank
  c.scopeViolations = 0
  activeStore.set(id, c)
  return true
}

export function incrementScopeViolations(id: string): number {
  const c = activeStore.get(id)
  if (!c) return 0
  c.scopeViolations++
  activeStore.set(id, c)
  return c.scopeViolations
}

export function setMountedVehicle(id: string, vehicle: { vehicleId: string; role: string } | null) {
  const c = activeStore.get(id)
  if (c) {
    c.mountedVehicle = vehicle
    activeStore.set(id, c)
  }
}

export function getCommander(id: string): CommanderState | undefined {
  return activeStore.get(id)
}

export function listCommanders(): CommanderState[] {
  return activeStore.list()
}

// ----------------- Phase 2 (§10.3): staff officer attachment -----------------
//
// A staff officer's `parent` points to the CO they serve. The CO's
// `subordinates[]` lists only line officers — staff are referenced via the
// reverse link. `findStaffOfficerFor` walks that reverse link.
export function findStaffOfficerFor(coId: string, role: StaffRole): CommanderState | null {
  return (
    activeStore
      .list()
      .find((c) => c.rank === 'staff_officer' && c.parent === coId && c.staffRole === role) ?? null
  )
}

// Trust register helpers — §10.5. Read-only in M7; mutators arrive in M9.
export function getTrustScore(coId: string, subId: string): number {
  const c = activeStore.get(coId)
  if (!c) return 50
  return c.trust[subId] ?? 50
}

export function setTrustScore(coId: string, subId: string, score: number): void {
  const c = activeStore.get(coId)
  if (!c) return
  c.trust[subId] = Math.max(0, Math.min(100, score))
  activeStore.set(coId, c)
}

export function updateTrustScore(coId: string, subId: string, delta: number): number {
  const c = activeStore.get(coId)
  if (!c) return 50
  const cur = c.trust[subId] ?? 50
  const next = Math.max(0, Math.min(100, cur + delta))
  c.trust[subId] = next
  activeStore.set(coId, c)
  return next
}

// ---------------- Event queue helpers ----------------

export function pushEvent(commanderId: string, ev: IncomingEvent): boolean {
  const c = activeStore.get(commanderId)
  if (!c) return false
  c.events.push(ev)
  activeStore.set(commanderId, c)
  return true
}

export function drainEvents(commanderId: string): IncomingEvent[] {
  const c = activeStore.get(commanderId)
  if (!c) return []
  const out = c.events.slice()
  c.events = []
  activeStore.set(commanderId, c)
  return out
}

export function commandersWithPendingEvents(): string[] {
  return activeStore
    .list()
    .filter((c) => c.events.length > 0)
    .map((c) => c.id)
}

export function setStandingIntent(commanderId: string, intent: string) {
  const c = activeStore.get(commanderId)
  if (c) {
    c.standingIntent = intent
    activeStore.set(commanderId, c)
  }
}

export function recordActiveOrder(fromCommanderId: string, order: Omit<ActiveOrder, 'id' | 'ts' | 'status'>) {
  const c = activeStore.get(fromCommanderId)
  if (!c) return
  c.activeOrders.push({
    id: `${fromCommanderId}-${c.activeOrders.length}-${Date.now()}`,
    ts: Date.now(),
    status: 'pending',
    ...order,
  })
  activeStore.set(fromCommanderId, c)
}
