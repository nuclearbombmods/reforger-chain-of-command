// Approved-spawn + approved-transport coordinator.
//
// Flow:
//   1. Field commander emits `request_reinforcement` or `request_transport`
//      (handled in orders.ts -> routes as sitrep to base_co).
//   2. Base CO ticks, decides, emits `approve_spawn` or `approve_transport`.
//   3. orders.ts hands the approval to the functions here, which append to the
//      pending queue.
//   4. Mod-side polls GET /spawns/pending and POST /spawns/:id/complete to
//      actually trigger Conflict's respawn / vehicle dispatch and report back.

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
  notes: string | undefined
): ApprovedSpawn {
  const rec: ApprovedSpawn = {
    id: `spawn-${nextSpawnId++}`,
    requestFrom,
    approvedBy,
    count,
    eta,
    notes,
    status: 'pending',
    approvedAt: Date.now(),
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
  notes: string | undefined
): ApprovedTransport {
  const rec: ApprovedTransport = {
    id: `transport-${nextTransportId++}`,
    requestFrom,
    approvedBy,
    kind,
    units,
    eta,
    notes,
    status: 'pending',
    approvedAt: Date.now(),
  }
  transports.push(rec)
  return rec
}

export function pendingSpawns(): ApprovedSpawn[] {
  return spawns.filter((s) => s.status === 'pending')
}

export function pendingTransports(): ApprovedTransport[] {
  return transports.filter((t) => t.status === 'pending')
}

export function markSpawnInProgress(id: string): boolean {
  const s = spawns.find((x) => x.id === id)
  if (!s) return false
  s.status = 'in_progress'
  return true
}

export function markSpawnComplete(id: string, ok = true): boolean {
  const s = spawns.find((x) => x.id === id)
  if (!s) return false
  s.status = ok ? 'complete' : 'failed'
  s.completedAt = Date.now()
  return true
}

export function markTransportInProgress(id: string): boolean {
  const t = transports.find((x) => x.id === id)
  if (!t) return false
  t.status = 'in_progress'
  return true
}

export function markTransportComplete(id: string, ok = true): boolean {
  const t = transports.find((x) => x.id === id)
  if (!t) return false
  t.status = ok ? 'complete' : 'failed'
  t.completedAt = Date.now()
  return true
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
