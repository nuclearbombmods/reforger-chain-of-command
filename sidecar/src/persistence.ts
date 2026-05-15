// Phase 2 (§10.6, §10.9 M11): durable storage for commander state.
//
// We implement the CommanderStore interface against a JSON snapshot file. The
// existing in-memory store stays the default; persistence is opt-in via
// AIBRIDGE_PERSIST=/path/to/state.json. A snapshot is written on every set()
// (debounced) so a sidecar crash or restart doesn't wipe a long campaign.
//
// SQLite + an embedding-backed episodic store is the long-term direction
// noted in the design doc; the JSON snapshot lands the M11 done-criterion
// ("kill the sidecar mid-engagement, restart, war resumes") without adding a
// dependency. The interface is what matters — swap implementations later.

import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { CommanderState, CommanderStore } from './state.js'

export class FileSnapshotStore implements CommanderStore {
  private map = new Map<string, CommanderState>()
  private writeTimer: NodeJS.Timeout | null = null
  private dirty = false

  constructor(private filePath: string, private debounceMs = 500) {
    this.load()
  }

  private load(): void {
    if (!existsSync(this.filePath)) return
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const obj = JSON.parse(raw) as Record<string, CommanderState>
      for (const [id, state] of Object.entries(obj)) {
        this.map.set(id, state)
      }
      console.log(`[persistence] loaded ${this.map.size} commanders from ${this.filePath}`)
    } catch (e) {
      console.warn(`[persistence] failed to load snapshot from ${this.filePath}: ${(e as Error).message}`)
    }
  }

  private scheduleWrite(): void {
    this.dirty = true
    if (this.writeTimer) return
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null
      this.flush()
    }, this.debounceMs)
  }

  flush(): void {
    if (!this.dirty) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = join(dirname(this.filePath), `.${Date.now()}.tmp`)
      const obj: Record<string, CommanderState> = {}
      for (const [k, v] of this.map.entries()) obj[k] = v
      writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
      renameSync(tmp, this.filePath)
      this.dirty = false
    } catch (e) {
      console.warn(`[persistence] snapshot write failed: ${(e as Error).message}`)
    }
  }

  get(id: string): CommanderState | undefined {
    return this.map.get(id)
  }
  set(id: string, state: CommanderState): void {
    this.map.set(id, state)
    this.scheduleWrite()
  }
  delete(id: string): void {
    this.map.delete(id)
    this.scheduleWrite()
  }
  list(): CommanderState[] {
    return Array.from(this.map.values())
  }
  clear(): void {
    this.map.clear()
    this.scheduleWrite()
  }
  size(): number {
    return this.map.size
  }
}
