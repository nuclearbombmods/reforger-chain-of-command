// Phase 3 (post-M12, "wire up the stubs"): game-side effects queue.
//
// Higher-rank verbs (execute_cas_run, fire_for_effect, engineer_task, sof_task,
// armor_posture) emit narrative outcomes in the sidecar but also need to make
// something happen in the game world. Same pattern as spawns.ts: queue here,
// mod polls /effects/pending, mod dispatches an effect, mod POSTs completion.
//
// The mod-side dispatchers live in Scripts/Game/Phase2/AiBridge_Effect*.c.

export type EffectKind =
  | 'cas_run'
  | 'fire_for_effect'
  | 'engineer_task'
  | 'sof_task'
  | 'armor_posture'
  | 'tts_play'
  | 'outpost_build'

export type EffectRecord = {
  id: string
  kind: EffectKind
  ts: number
  status: 'pending' | 'in_progress' | 'complete' | 'failed'
  by: string                          // commander id that emitted
  spec: Record<string, unknown>
  completedAt?: number
  errorMessage?: string
}

const effects: EffectRecord[] = []
let nextId = 1

export function enqueueEffect(kind: EffectKind, by: string, spec: Record<string, unknown>): EffectRecord {
  const rec: EffectRecord = {
    id: `effect-${nextId++}`,
    kind,
    ts: Date.now(),
    status: 'pending',
    by,
    spec,
  }
  effects.push(rec)
  console.log(`[effects] enqueued ${rec.id} kind=${kind} by=${by}`)
  return rec
}

export function pendingEffects(): EffectRecord[] {
  return effects.filter((e) => e.status === 'pending')
}

export function allEffects(): EffectRecord[] {
  return effects.slice()
}

export function markEffectInProgress(id: string): boolean {
  const e = effects.find((x) => x.id === id)
  if (!e) return false
  e.status = 'in_progress'
  return true
}

export function markEffectComplete(id: string, ok = true, errorMessage?: string): boolean {
  const e = effects.find((x) => x.id === id)
  if (!e) return false
  e.status = ok ? 'complete' : 'failed'
  e.completedAt = Date.now()
  if (errorMessage) e.errorMessage = errorMessage
  return true
}

export function resetEffectsQueue(): void {
  effects.length = 0
  nextId = 1
}
