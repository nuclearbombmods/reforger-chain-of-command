// Phase 3 (M12 hardening): persistent campaign state.
//
// What survives a session boundary that *isn't* per-commander:
//
//   - Territory: capture-point ownership by faction, with last-changed timestamp.
//   - Unit attrition: per-unit running strength + casualty totals across the
//     campaign. Indexed by commander id (since commander state already tracks
//     the unit they command).
//   - Supply: per-faction running supply counts (ammo crates, fuel kL, food).
//   - Replenishment rate per faction (men/min).
//
// Snapshotted alongside the commander state when AIBRIDGE_PERSIST is set.
// Loaded once at boot and mutated through the helpers below.

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Territory = {
  pointId: string
  name: string
  owner: string                       // faction key, or "" for contested/neutral
  lastChangedAt: number
  // Phase 4 (depot/logistics): optional world position. When present, the
  // depot module can measure distance from a friendly territory to a requester
  // and use it as a spawn origin. Older snapshots without position load fine.
  position?: [number, number, number]
}

export type UnitAttrition = {
  commanderId: string                 // identifier for the unit's CO
  startStrength: number
  currentStrength: number
  killedTotal: number
  woundedTotal: number
  lastUpdatedAt: number
}

export type FactionSupply = {
  faction: string
  ammoCrates: number
  fuelKilolitres: number
  rations: number
  replenishmentPerMinute: number      // soldiers/min
  lastUpdatedAt: number
}

type CampaignSnapshot = {
  territories: Record<string, Territory>
  attrition: Record<string, UnitAttrition>
  supply: Record<string, FactionSupply>
  sessions: Array<{ id: string; endedAt: number; victor?: string }>
}

const empty: CampaignSnapshot = { territories: {}, attrition: {}, supply: {}, sessions: [] }

let state: CampaignSnapshot = { ...empty }
let persistPath: string | null = null
let writeTimer: NodeJS.Timeout | null = null

export function initCampaign(snapshotPath: string | null): void {
  persistPath = snapshotPath
  if (!snapshotPath) {
    state = { ...empty }
    return
  }
  if (existsSync(snapshotPath)) {
    try {
      const raw = readFileSync(snapshotPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<CampaignSnapshot>
      state = {
        territories: parsed.territories ?? {},
        attrition: parsed.attrition ?? {},
        supply: parsed.supply ?? {},
        sessions: parsed.sessions ?? [],
      }
      console.log(`[campaign] loaded snapshot from ${snapshotPath}`)
    } catch (e) {
      console.warn(`[campaign] snapshot load failed: ${(e as Error).message}`)
    }
  }
}

function scheduleWrite(): void {
  if (!persistPath || writeTimer) return
  writeTimer = setTimeout(() => {
    writeTimer = null
    flush()
  }, 500)
}

export function flush(): void {
  if (!persistPath) return
  try {
    mkdirSync(dirname(persistPath), { recursive: true })
    const tmp = join(dirname(persistPath), `.${Date.now()}.tmp`)
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, persistPath)
  } catch (e) {
    console.warn(`[campaign] snapshot write failed: ${(e as Error).message}`)
  }
}

// ----------------- Territories -----------------

export function setTerritoryOwner(
  pointId: string,
  name: string,
  owner: string,
  position?: [number, number, number]
): Territory {
  const prev = state.territories[pointId]
  const t: Territory = {
    pointId,
    name,
    owner,
    lastChangedAt: Date.now(),
    // Preserve a previously-recorded position if the new POST omitted it.
    position: position ?? prev?.position,
  }
  state.territories[pointId] = t
  scheduleWrite()
  return t
}

export function listTerritories(): Territory[] {
  return Object.values(state.territories)
}

export function territoryFor(pointId: string): Territory | null {
  return state.territories[pointId] ?? null
}

// ----------------- Attrition -----------------

export function ensureAttrition(commanderId: string, startStrength: number): UnitAttrition {
  let a = state.attrition[commanderId]
  if (!a) {
    a = {
      commanderId,
      startStrength,
      currentStrength: startStrength,
      killedTotal: 0,
      woundedTotal: 0,
      lastUpdatedAt: Date.now(),
    }
    state.attrition[commanderId] = a
    scheduleWrite()
  }
  return a
}

export function recordCasualty(
  commanderId: string,
  kind: 'killed' | 'wounded',
  count: number = 1
): UnitAttrition | null {
  const a = state.attrition[commanderId]
  if (!a) return null
  if (kind === 'killed') a.killedTotal += count
  else a.woundedTotal += count
  a.currentStrength = Math.max(0, a.currentStrength - count)
  a.lastUpdatedAt = Date.now()
  scheduleWrite()
  return a
}

export function replenishUnit(commanderId: string, count: number): UnitAttrition | null {
  const a = state.attrition[commanderId]
  if (!a) return null
  a.currentStrength = Math.min(a.startStrength, a.currentStrength + count)
  a.lastUpdatedAt = Date.now()
  scheduleWrite()
  return a
}

export function listAttrition(): UnitAttrition[] {
  return Object.values(state.attrition)
}

// ----------------- Supply -----------------

export function ensureSupply(faction: string): FactionSupply {
  let s = state.supply[faction]
  if (!s) {
    s = {
      faction,
      ammoCrates: 100,
      fuelKilolitres: 50,
      rations: 200,
      replenishmentPerMinute: 1.0,
      lastUpdatedAt: Date.now(),
    }
    state.supply[faction] = s
    scheduleWrite()
  }
  return s
}

export function consumeSupply(
  faction: string,
  patch: Partial<Pick<FactionSupply, 'ammoCrates' | 'fuelKilolitres' | 'rations'>>
): FactionSupply | null {
  const s = state.supply[faction]
  if (!s) return null
  if (patch.ammoCrates) s.ammoCrates = Math.max(0, s.ammoCrates - patch.ammoCrates)
  if (patch.fuelKilolitres) s.fuelKilolitres = Math.max(0, s.fuelKilolitres - patch.fuelKilolitres)
  if (patch.rations) s.rations = Math.max(0, s.rations - patch.rations)
  s.lastUpdatedAt = Date.now()
  scheduleWrite()
  return s
}

export function listSupply(): FactionSupply[] {
  return Object.values(state.supply)
}

// ----------------- Sessions -----------------

export function recordSessionEnd(id: string, victor?: string): void {
  state.sessions.push({ id, endedAt: Date.now(), victor })
  scheduleWrite()
}

export function listSessions(): Array<{ id: string; endedAt: number; victor?: string }> {
  return state.sessions.slice()
}

export function renderCampaignForCommander(faction: string): string {
  const tList = listTerritories()
  const friendly = tList.filter((t) => t.owner === faction)
  const enemy = tList.filter((t) => t.owner !== '' && t.owner !== faction)
  const contested = tList.filter((t) => t.owner === '')
  const supply = state.supply[faction]
  const lines: string[] = []
  if (tList.length > 0) {
    lines.push(`Territory snapshot: ${friendly.length} friendly, ${enemy.length} enemy, ${contested.length} contested.`)
    if (friendly.length > 0) lines.push(`  Held: ${friendly.map((t) => t.name).join(', ')}`)
    if (enemy.length > 0) lines.push(`  Enemy holds: ${enemy.map((t) => t.name).join(', ')}`)
    if (contested.length > 0) lines.push(`  Contested: ${contested.map((t) => t.name).join(', ')}`)
  }
  if (supply) {
    lines.push(`Supply: ${supply.ammoCrates} ammo crates, ${supply.fuelKilolitres} kL fuel, ${supply.rations} rations. Replenishment ${supply.replenishmentPerMinute}/min.`)
  }
  return lines.join('\n')
}
