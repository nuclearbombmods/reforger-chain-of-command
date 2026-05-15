// Phase 4 (§10.10 E): TTS plumbing.
//
// Sidecar-side TTS service. Per-commander voice IDs are derived from rank
// and persona so the same commander sounds consistent across a session.
//
// Two providers, selected by AIBRIDGE_TTS:
//
//   - off (default) — emit no audio; only log
//   - piper          — POST to a local Piper HTTP server at AIBRIDGE_TTS_URL
//                      (e.g. https://github.com/rhasspy/piper running its
//                      built-in HTTP server on 127.0.0.1:5500). The provider
//                      writes generated audio to a per-commander cache and
//                      returns a relative URL the mod can play. Mod-side
//                      playback hooks land in M-after-M12.
//
// The provider interface is the seam — swapping in ElevenLabs / Coqui / a
// hosted API is a one-class change.

import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export type TtsRequest = {
  commanderId: string
  voiceId: string          // derived; provider may ignore
  text: string
  kind: 'monologue' | 'say'
}

export type TtsResult =
  | { ok: true; provider: string; relativeUrl?: string; cached: boolean }
  | { ok: false; provider: string; error: string }

export interface TtsProvider {
  readonly name: string
  synthesize(req: TtsRequest): Promise<TtsResult>
}

class OffProvider implements TtsProvider {
  readonly name = 'off'
  async synthesize(): Promise<TtsResult> {
    return { ok: true, provider: this.name, cached: true }
  }
}

class PiperProvider implements TtsProvider {
  readonly name = 'piper'
  private url: string
  private cacheDir: string

  constructor() {
    this.url = process.env.AIBRIDGE_TTS_URL ?? 'http://127.0.0.1:5500'
    this.cacheDir = process.env.AIBRIDGE_TTS_CACHE ?? '.tts-cache'
    mkdirSync(this.cacheDir, { recursive: true })
  }

  private cachePathFor(req: TtsRequest): { abs: string; rel: string } {
    const h = createHash('sha1').update(`${req.voiceId}|${req.text}`).digest('hex').slice(0, 16)
    const rel = `${req.commanderId}/${h}.wav`
    const abs = join(this.cacheDir, rel)
    return { abs, rel }
  }

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    const { abs, rel } = this.cachePathFor(req)
    if (existsSync(abs)) {
      return { ok: true, provider: this.name, relativeUrl: rel, cached: true }
    }
    try {
      mkdirSync(join(this.cacheDir, req.commanderId), { recursive: true })
      // Piper HTTP server protocol: POST text to / with voice header.
      const r = await fetch(this.url + '/', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-Voice': req.voiceId },
        body: req.text,
        signal: AbortSignal.timeout(10000),
      })
      if (!r.ok) return { ok: false, provider: this.name, error: `HTTP ${r.status}` }
      const buf = Buffer.from(await r.arrayBuffer())
      writeFileSync(abs, buf)
      return { ok: true, provider: this.name, relativeUrl: rel, cached: false }
    } catch (e) {
      return { ok: false, provider: this.name, error: (e as Error).message }
    }
  }
}

const providers: Record<string, TtsProvider> = {
  off: new OffProvider(),
  piper: new PiperProvider(),
}

function activeProvider(): TtsProvider {
  const name = process.env.AIBRIDGE_TTS ?? 'off'
  return providers[name] ?? providers.off!
}

// Stable voice assignment. Derived from rank + commander id so the same
// commander sounds the same across restarts.
const VOICE_POOL_RANK: Record<string, string[]> = {
  political_master: ['en_US-civilian-low'],
  division_co: ['en_US-officer-low', 'en_US-officer-grey'],
  brigade_co: ['en_US-officer-low'],
  general: ['en_US-officer-grey'],
  battalion_co: ['en_US-officer-mid', 'en_US-officer-tired'],
  company_co: ['en_US-officer-mid'],
  platoon_lead: ['en_US-officer-young'],
  squad_lead: ['en_US-nco-1', 'en_US-nco-2'],
  base_co: ['en_US-officer-mid'],
  staff_officer: ['en_US-officer-academic'],
  air_boss: ['en_US-aviator-low'],
  flight_lead: ['en_US-aviator-young'],
  fdc_chief: ['en_US-officer-precise'],
  battery_co: ['en_US-nco-2'],
  armor_co: ['en_US-officer-mid'],
  engineer_co: ['en_US-officer-academic'],
  sof_team_lead: ['en_US-nco-dry'],
}

export function voiceIdFor(commanderId: string, rank: string): string {
  const pool = VOICE_POOL_RANK[rank] ?? ['en_US-default']
  const hash = Array.from(commanderId).reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 0)
  const idx = Math.abs(hash) % pool.length
  return pool[idx]!
}

export async function speak(req: Omit<TtsRequest, 'voiceId'> & { rank: string }): Promise<TtsResult> {
  const voiceId = voiceIdFor(req.commanderId, req.rank)
  const provider = activeProvider()
  if (provider.name === 'off') {
    return provider.synthesize({ ...req, voiceId })
  }
  // Fire-and-forget through .then so the caller never waits. We still surface
  // the eventual result for instrumentation.
  return provider.synthesize({ ...req, voiceId })
}

export function ttsEnabled(): boolean {
  return (process.env.AIBRIDGE_TTS ?? 'off') !== 'off'
}

export function ttsProviderName(): string {
  return activeProvider().name
}
