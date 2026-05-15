// Phase 4 (§10.10 E): commander portraits.
//
// One portrait per commander, generated once at scenario init and cached on
// disk. Portrait prompts are derived from rank + persona flavor so the
// resulting face matches who the commander *is*, not a random soldier.
//
// Providers, selected by AIBRIDGE_PORTRAIT:
//
//   - off (default) — no image generation; /portrait/:id returns a 404 unless
//                     a portrait happens to exist on disk already
//   - placeholder   — synthesises a tiny svg with the commander's initials.
//                     Cheap, deterministic, useful for the director UI before
//                     wiring a real image-gen provider.
//   - stable_diffusion_a1111  — POST to a local AUTOMATIC1111 WebUI at
//                     AIBRIDGE_PORTRAIT_URL (e.g. http://127.0.0.1:7860).
//                     Provider writes a JPEG into the cache.

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const CACHE_DIR = process.env.AIBRIDGE_PORTRAIT_CACHE ?? '.portraits'
mkdirSync(CACHE_DIR, { recursive: true })

export type PortraitRequest = {
  commanderId: string
  name: string
  rank: string
  faction: string
  flavor: string
}

export type PortraitResult =
  | { ok: true; provider: string; path: string; bytes: Buffer; mime: string; cached: boolean }
  | { ok: false; provider: string; error: string }

export interface PortraitProvider {
  readonly name: string
  readonly mime: string
  readonly ext: string
  generate(req: PortraitRequest): Promise<Buffer>
}

class PlaceholderProvider implements PortraitProvider {
  readonly name = 'placeholder'
  readonly mime = 'image/svg+xml'
  readonly ext = 'svg'

  async generate(req: PortraitRequest): Promise<Buffer> {
    const initials = req.name
      .split(/\s+/)
      .filter((s) => /^[A-Za-z]/.test(s))
      .map((s) => s[0]!.toUpperCase())
      .join('')
      .slice(0, 3) || '?'

    // Deterministic background colour from commanderId.
    const hash = createHash('sha1').update(req.commanderId).digest()
    const r = hash[0]!
    const g = hash[1]!
    const b = hash[2]!
    const bg = `rgb(${(r * 0.4) | 0},${(g * 0.4) | 0},${(b * 0.4) | 0})`
    const fg = '#dccfb6'

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
  <rect width="100%" height="100%" fill="${bg}"/>
  <text x="50%" y="46%" font-family="serif" font-size="92" fill="${fg}" text-anchor="middle" dominant-baseline="middle">${initials}</text>
  <text x="50%" y="80%" font-family="sans-serif" font-size="14" fill="${fg}" text-anchor="middle" opacity="0.8">${req.rank.replace('_', ' ')}</text>
  <text x="50%" y="92%" font-family="sans-serif" font-size="12" fill="${fg}" text-anchor="middle" opacity="0.6">${req.faction}</text>
</svg>`
    return Buffer.from(svg, 'utf8')
  }
}

class StableDiffusionA1111Provider implements PortraitProvider {
  readonly name = 'stable_diffusion_a1111'
  readonly mime = 'image/jpeg'
  readonly ext = 'jpg'

  async generate(req: PortraitRequest): Promise<Buffer> {
    const url = (process.env.AIBRIDGE_PORTRAIT_URL ?? 'http://127.0.0.1:7860') + '/sdapi/v1/txt2img'
    const prompt = portraitPrompt(req)
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        negative_prompt: 'cartoon, anime, modern, smiling, low quality',
        steps: 24,
        sampler_name: 'DPM++ 2M Karras',
        width: 384,
        height: 384,
        cfg_scale: 6.5,
      }),
      signal: AbortSignal.timeout(60000),
    })
    if (!r.ok) throw new Error(`SD WebUI HTTP ${r.status}`)
    const json = (await r.json()) as { images?: string[] }
    const b64 = json.images?.[0]
    if (!b64) throw new Error('SD WebUI returned no images')
    return Buffer.from(b64, 'base64')
  }
}

function portraitPrompt(req: PortraitRequest): string {
  const lookByFaction = req.faction === 'USSR'
    ? 'eastern european, 1980s soviet military uniform'
    : 'american, 1980s us military uniform'
  const ageByRank: Record<string, string> = {
    squad_lead: 'mid-twenties',
    platoon_lead: 'late twenties',
    company_co: 'thirties',
    battalion_co: 'forties',
    brigade_co: 'mid-forties',
    division_co: 'late forties',
    general: 'fifties',
    political_master: 'sixties',
    base_co: 'forties',
    staff_officer: 'forties',
    air_boss: 'forties',
    flight_lead: 'thirties',
    fdc_chief: 'forties',
    battery_co: 'thirties',
    armor_co: 'thirties',
    engineer_co: 'forties',
    sof_team_lead: 'thirties',
  }
  const age = ageByRank[req.rank] ?? 'thirties'
  return [
    'oil-painted portrait,',
    `${lookByFaction},`,
    age,
    ', stern, candid, slight three-quarter pose, dark background,',
    'highly detailed, dramatic chiaroscuro, in the style of a war-era official portrait.',
    `Persona note: ${req.flavor}`,
  ].join(' ')
}

const providers: Record<string, PortraitProvider> = {
  placeholder: new PlaceholderProvider(),
  stable_diffusion_a1111: new StableDiffusionA1111Provider(),
}

function activeProviderName(): string {
  const requested = process.env.AIBRIDGE_PORTRAIT ?? 'off'
  if (requested === 'off') return 'off'
  if (providers[requested]) return requested
  return 'placeholder'
}

function pathFor(commanderId: string, ext: string): string {
  return join(CACHE_DIR, `${commanderId}.${ext}`)
}

export async function ensurePortrait(req: PortraitRequest): Promise<PortraitResult> {
  const provName = activeProviderName()
  if (provName === 'off') {
    // Off provider: only serve if a portrait happens to already exist on disk.
    for (const ext of ['jpg', 'png', 'svg']) {
      const p = pathFor(req.commanderId, ext)
      if (existsSync(p)) {
        return {
          ok: true,
          provider: 'off',
          path: p,
          bytes: readFileSync(p),
          mime: ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : 'image/jpeg',
          cached: true,
        }
      }
    }
    return { ok: false, provider: 'off', error: 'no portrait cached and provider is off' }
  }

  const prov = providers[provName]!
  const p = pathFor(req.commanderId, prov.ext)
  if (existsSync(p)) {
    return { ok: true, provider: prov.name, path: p, bytes: readFileSync(p), mime: prov.mime, cached: true }
  }
  try {
    const buf = await prov.generate(req)
    writeFileSync(p, buf)
    return { ok: true, provider: prov.name, path: p, bytes: buf, mime: prov.mime, cached: false }
  } catch (e) {
    return { ok: false, provider: prov.name, error: (e as Error).message }
  }
}

export function portraitProviderName(): string {
  return activeProviderName()
}
