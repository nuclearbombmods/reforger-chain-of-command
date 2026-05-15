// Approved-spawn + approved-transport coordinator.
//
// Flow:
//   1. Field commander emits `request_reinforcement` or `request_transport`
//      (handled in orders.ts -> routes as sitrep to base_co).
//   2. Base CO ticks, decides, emits `approve_spawn` or `approve_transport`.
//   3. orders.ts hands the approval to the functions here, which append to the
//      pending queue with a delivery ETA + origin computed by depot.ts.
//   4. Mod-side polls GET /spawns/pending and POST /spawns/:id/complete. The
//      poller only sees records whose deliverAt has elapsed — earlier records
//      remain queued, so commanders feel the latency and the LLM can see what
//      is en route via the depot digest in its next prompt.

export type Vec3 = [number, number, number]

export type ApprovedSpawn = {
  id: string
  requestFrom: string       // commander id whose request was approved
  approvedBy: string        // base_co commander id
  count: number
  eta?: string
  notes?: string
  status: 'pending' | 'in_progress' | 'complete' | 'failed'
  approvedAt: number
  completedAt?: number
  // Phase 4 (depot): delivery does not happen until deliverAt has elapsed.
  // pendingSpawns() filters by Date.now() >= deliverAt so the mod naturally
  // sees the delivery only when it is due.
  deliverAt: number
  // Origin the mod should spawn the replacement at. Picked by depot.ts as the
  // nearest friendly territory or active outpost. When absent, the mod falls
  // back to the requester's group position.
  originName?: string
  originPos?: Vec3
}

export type ApprovedTransport = {
  id: string
  requestFrom: string
  approvedBy: string
  kind: 'truck' | 'apc' | 'helo'
  units: number
  eta?: string
  notes?: string
  status: 'pending' | 'in_progress' | 'complete' | 'failed'
  approvedAt: number
  completedAt?: number
  deliverAt: number
  originName?: string
  originPos?: Vec3
}

const spawns: ApprovedSpawn[] = []
const transports: ApprovedTransport[] = []
let nextSpawnId = 1
let nextTransportId = 1

export function approveSpawn(
  approvedBy: string,
  requestFrom: string,
  count: number,
  eta: string | undefined,
  notes: string | undefined,
  delivery?: { etaMs: number; originName?: string; originPos?: Vec3 }
): ApprovedSpawn {
  const now = Date.now()
  const rec: ApprovedSpawn = {
    id: `spawn-${nextSpawnId++}`,
    requestFrom,
    approvedBy,
    count,
    eta,
    notes,
    status: 'pending',
    approvedAt: now,
    deliverAt: now + (delivery?.etaMs ?? 0),
    originName: delivery?.originName,
    originPos: delivery?.originPos,
  }
  spawns.push(rec)
  return rec
}

export function approveTransport(
  approvedBy: string,
  requestFrom: string,
  kind: ApprovedTransport['kind'],
  units: number,
  eta: string | undefined,
  notes: string | undefined,
  delivery?: { etaMs: number; originName?: string; originPos?: Vec3 }
): ApprovedTransport {
  const now = Date.now()
  const rec: ApprovedTransport = {
    id: `transport-${nextTransportId++}`,
    requestFrom,
    approvedBy,
    kind,
    units,
    eta,
    notes,
    status: 'pending',
    approvedAt: now,
    deliverAt: now + (delivery?.etaMs ?? 0),
    originName: delivery?.originName,
    originPos: delivery?.originPos,
  }
  transports.push(rec)
  return rec
}

export function pendingSpawns(): ApprovedSpawn[] {
  const now = Date.now()
  return spawns.filter((s) => s.status === 'pending' && now >= s.deliverAt)
}

export function pendingTransports(): ApprovedTransport[] {
  const now = Date.now()
  return transports.filter((t) => t.status === 'pending' && now >= t.deliverAt)
}

// In-flight records — approved but not yet due. Used by the prompt digest so
// commanders see what's still en route. Includes their ETA remaining.
export function inFlightSpawns(): ApprovedSpawn[] {
  const now = Date.now()
  return spawns.filter((s) => s.status === 'pending' && now < s.deliverAt)
}

export function inFlightTransports(): ApprovedTransport[] {
  const now = Date.now()
  return transports.filter((t) => t.status === 'pending' && now < t.deliverAt)
}

export function markSpawnInProgress(id: string): boolean {
  const s = spawns.find((x) => x.id === id)
  if (!s) return false
  s.status = 'in_progress'
  return true
}

export function markSpawnComplete(id: string, ok = true): ApprovedSpawn | null {
  const s = spawns.find((x) => x.id === id)
  if (!s) return null
  s.status = ok ? 'complete' : 'failed'
  s.completedAt = Date.now()
  return s
}

export function markTransportInProgress(id: string): boolean {
  const t = transports.find((x) => x.id === id)
  if (!t) return false
  t.status = 'in_progress'
  return true
}

export function markTransportComplete(id: string, ok = true): ApprovedTransport | null {
  const t = transports.find((x) => x.id === id)
  if (!t) return null
  t.status = ok ? 'complete' : 'failed'
  t.completedAt = Date.now()
  return t
}

export function allSpawns(): ApprovedSpawn[] {
  return spawns.slice()
}

export function allTransports(): ApprovedTransport[] {
  return transports.slice()
}

export function resetSpawnCoordinator() {
  spawns.length = 0
  transports.length = 0
  nextSpawnId = 1
  nextTransportId = 1
}
