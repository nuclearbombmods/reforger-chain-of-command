// Brain invocation. `thinkAsCommander` is the only entry point callers know;
// behind it sits a pluggable BrainProvider so future work can add a hosted-API
// provider (Claude for top brass, cost-bounded by their low tick rate) or a
// fleet provider that fans requests across multiple hosts.
//
// Today: one provider, OllamaProvider. The interface is the extension point.

import { Ollama } from 'ollama'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { Action } from './schemas.js'
import type { Rank } from './state.js'
import { modelForRank, tierForRank, type Tier } from './models.js'

export type Thought = {
  raw: string
  parsed: ReturnType<typeof Action.parse>
  model: string
  provider: string
  latencyMs: number
}

// A brain provider takes a model name + the two prompt halves and returns a
// parsed Action. Providers are responsible for: model loading/swapping,
// transport, JSON-schema enforcement, and timing.
export interface BrainProvider {
  readonly name: string
  // `tier` is informational — useful for providers that route by tier (e.g.
  // strategic → hosted API, tactical → local Ollama). The default provider
  // ignores it.
  think(args: {
    model: string
    rank: Rank
    tier: Tier
    systemPrompt: string
    userPrompt: string
  }): Promise<Thought>
}

const actionJsonSchema = zodToJsonSchema(Action, 'Action')

class OllamaProvider implements BrainProvider {
  readonly name = 'ollama'
  private client = new Ollama({ host: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' })

  async think({
    model,
    systemPrompt,
    userPrompt,
  }: {
    model: string
    rank: Rank
    tier: Tier
    systemPrompt: string
    userPrompt: string
  }): Promise<Thought> {
    const t0 = Date.now()
    const response = await this.client.chat({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      format: actionJsonSchema as Record<string, unknown>,
      stream: false,
      options: { temperature: 0.7 },
    })
    const raw = response.message.content
    const parsed = Action.parse(JSON.parse(raw))
    return { raw, parsed, model, provider: this.name, latencyMs: Date.now() - t0 }
  }
}

// Registry. Future providers (HostedClaudeProvider, FleetProvider) register
// themselves here at module load.
const providers = new Map<string, BrainProvider>()

export function registerProvider(p: BrainProvider): void {
  providers.set(p.name, p)
}

registerProvider(new OllamaProvider())

// Which provider should service this rank? Today: always ollama. Future:
// AIBRIDGE_PROVIDER_<RANK> or AIBRIDGE_PROVIDER_TIER_<TIER> env vars can route
// strategic-tier ticks to a hosted-Claude provider, etc.
function providerForRank(rank: Rank): BrainProvider {
  const tier = tierForRank(rank)
  const name =
    process.env[`AIBRIDGE_PROVIDER_${rank.toUpperCase()}`] ??
    process.env[`AIBRIDGE_PROVIDER_TIER_${tier.toUpperCase()}`] ??
    process.env.AIBRIDGE_PROVIDER ??
    'ollama'
  const p = providers.get(name)
  if (!p) throw new Error(`unknown brain provider '${name}' for rank '${rank}'`)
  return p
}

export async function thinkAsCommander(
  rank: Rank,
  systemPrompt: string,
  userPrompt: string
): Promise<Thought> {
  const tier = tierForRank(rank)
  const model = modelForRank(rank)
  const provider = providerForRank(rank)
  return provider.think({ model, rank, tier, systemPrompt, userPrompt })
}

// Phase 2 (§10.9 M12): end-of-session dispatches and career write-ups call
// this. It bypasses the Action schema and returns plain text — these outputs
// are narrative artefacts, not verb decisions.
export async function thinkFreeText(
  rank: Rank,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; model: string; latencyMs: number }> {
  const model = modelForRank(rank)
  const t0 = Date.now()
  const client = new Ollama({ host: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' })
  const response = await client.chat({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    stream: false,
    options: { temperature: 0.6 },
  })
  return { text: response.message.content ?? '', model, latencyMs: Date.now() - t0 }
}
