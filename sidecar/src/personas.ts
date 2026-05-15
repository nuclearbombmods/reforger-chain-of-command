import { z } from 'zod'

// 5 axes from DESIGN §4.2, each -2..+2. The `flavor` field is free-text that
// gets dropped into the prompt verbatim for color the axes can't capture.

// Doctrine school. Optional today; once set on a commander, future rank
// prompts can branch on it (Soviet deep-battle phrasing vs NATO maneuver
// vs irregular cellular vs political-officer interjections). Open string
// so new schools slot in without schema migration.
export const Doctrine = z.enum([
  'soviet_deep_battle',
  'nato_maneuver',
  'irregular_cellular',
  'political_officer',
])
export type Doctrine = z.infer<typeof Doctrine>

export const PersonaAxes = z.object({
  aggression: z.number().int().min(-2).max(2),
  informationCaution: z.number().int().min(-2).max(2),
  chainTrust: z.number().int().min(-2).max(2),
  casualtyTolerance: z.number().int().min(-2).max(2),
  tempo: z.number().int().min(-2).max(2),
  flavor: z.string(),
  // Optional doctrine tag. Today unused by prompts; future rank templates
  // pick a doctrine-specific tone/lexicon.
  doctrine: Doctrine.optional(),
})
export type Persona = z.infer<typeof PersonaAxes>

// Render each axis value as a short prose phrase. The LLM gets feelings/
// dispositions, not numbers — DESIGN §4.5 "internal state in prose, not numbers".

// Numeric axes only — excludes `flavor` (free text) and `doctrine` (enum tag
// rendered separately by future doctrine-aware prompts).
type Axis = keyof Omit<Persona, 'flavor' | 'doctrine'>

const axisDescriptions: Record<Axis, Record<number, string>> = {
  aggression: {
    [-2]: 'extremely cautious about committing forces; prefers to wait and observe',
    [-1]: 'cautious about committing forces; weighs cost before action',
    [0]:  'balances aggression with caution as the situation demands',
    [1]:  'leans aggressive; willing to commit forces on opportunity',
    [2]:  'consistently aggressive; presses every advantage',
  },
  informationCaution: {
    [-2]: 'acts on first sighting without waiting for confirmation',
    [-1]: 'comfortable acting on partial information',
    [0]:  'requires reasonable confirmation before committing',
    [1]:  'wants strong confirmation before any commitment',
    [2]:  'demands certainty; prefers recon over premature action',
  },
  chainTrust: {
    [-2]: 'distrusts orders from above and questions subordinates constantly',
    [-1]: 'skeptical of orders from above; pushes back when in doubt',
    [0]:  'trusts the chain in proportion to evidence',
    [1]:  'tends to obey orders and trust subordinates to execute',
    [2]:  'fully obedient upward and hands-off downward',
  },
  casualtyTolerance: {
    [-2]: 'will refuse missions that look like they will cost lives',
    [-1]: 'highly casualty-averse; protects men first, objectives second',
    [0]:  'accepts casualties when necessary for the objective',
    [1]:  'accepts heavy casualties to reach the objective',
    [2]:  'treats lives as fungible; the mission is what matters',
  },
  tempo: {
    [-2]: 'methodical; pauses to think before every move',
    [-1]: 'slow and deliberate; prefers a full picture before acting',
    [0]:  'moves at a measured pace',
    [1]:  'acts fast on partial information',
    [2]:  'urgent; makes decisions before plans are complete',
  },
}

export function renderPersona(p: Persona): string {
  const lines = (Object.keys(axisDescriptions) as Axis[]).map(
    (key) => `- ${axisDescriptions[key][p[key]]}`
  )
  return `Who you are:\n${lines.join('\n')}\n\nBackground: ${p.flavor}`
}
