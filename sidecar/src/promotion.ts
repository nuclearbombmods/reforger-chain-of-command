// Battlefield promotion: when the LLM-cognized commander entity dies in game,
// the mod POSTs /scenario/promote and we replace the dead commander with a
// fresh one (auto-generated persona, same chain position). The chain stays
// functional; the new commander wakes with a synthetic situation update
// explaining what just happened.

import type { Persona } from './personas.js'
import { getCommander, demoteCommander, listCommanders, pushEvent } from './state.js'
import type { CommanderState, Rank } from './state.js'

// A pool of flavor lines biased by rank. The auto-persona pulls one of these
// at random plus a small random spread on the 5 axes.
const RANK_FLAVOR_LINES: Record<Rank, string[]> = {
  squad_lead: [
    'Just promoted in the field from corporal. Trying to look in control.',
    'Was the squad medic ten minutes ago. Now in charge.',
    'Senior survivor by accident — not by ambition.',
    'Bewildered. Doing the job because no one else can right now.',
  ],
  platoon_lead: [
    'Senior squad leader stepped up. Used to giving small orders, not big ones.',
    'Trained for this years ago. The body remembers.',
  ],
  company_co: [
    'Plt. lead bumped up under fire. Not used to thinking in companies yet.',
    'Field promotion. Knows the men but not the staff.',
  ],
  battalion_co: [
    'Senior company commander, suddenly the colonel. Wishes he wasn\'t.',
  ],
  base_co: [
    'Quartermaster\'s assistant just inherited the rear.',
  ],
  general: [
    'Senior battalion commander promoted to division. Way out of comfort zone.',
  ],
  // Phase 2 (§10.3): staff officers are not normally a battlefield-promotion
  // outcome — a dead S-2 is replaced from regiment, not field-promoted from
  // the line. These exist for completeness so the chain doesn't break if a
  // promotion request mistakenly names a staff slot.
  staff_officer: [
    'Sent down from regiment to fill the gap. Has not met the CO yet.',
  ],
  brigade_co: [
    'Senior battalion commander rushed up to brigade after the colonel went down. Has the rank, not yet the bandwidth.',
  ],
  division_co: [
    'Brigade commander promoted under pressure. Doesn\'t fully see his three brigades yet.',
  ],
  political_master: [
    'New civilian minister installed in haste. Will reach for the rule book before reaching for the brass.',
  ],
  // Phase 3: branch-of-arms replacement personas.
  air_boss: [
    'Senior flight lead pulled up to run the air cell. Misses the cockpit already.',
  ],
  flight_lead: [
    'Wingman promoted after the lead went down. Two missions of experience as #1.',
  ],
  fdc_chief: [
    'Battery commander rotated to FDC after the previous chief was reassigned. Knows the gun line cold; the math is recent.',
  ],
  battery_co: [
    'Senior gun chief stepped up. Doesn\'t love staff work.',
  ],
  armor_co: [
    'Platoon commander bumped to company after losses. Still thinks in three vehicles, not nine.',
  ],
  engineer_co: [
    'Senior NCO from the bridge company. Pragmatic; never wanted the rank.',
  ],
  sof_team_lead: [
    'Second-in-command stepped up when the original lead didn\'t come back. The team is watching closely.',
  ],
}

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function randomChoice<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}

/**
 * Generate a persona for a freshly promoted soldier. Mildly stochastic on
 * each axis, biased toward less-extreme values (promotions in the field
 * usually produce uncertain leaders, not zealots).
 */
export function generatePromotedPersona(newRank: Rank, soldierName?: string): Persona {
  return {
    aggression: randInt(-1, 1),
    informationCaution: randInt(-1, 2),
    chainTrust: randInt(0, 2),         // promoted soldiers tend to look up for direction
    casualtyTolerance: randInt(-2, 0), // they just watched someone die
    tempo: randInt(-1, 1),
    flavor: randomChoice(RANK_FLAVOR_LINES[newRank]),
  }
}

export type PromotionRequest = {
  oldCommanderId: string
  newName?: string             // optional; default "Sgt. <random>"
  newRank?: Rank               // default: same rank as predecessor
  reason?: string              // "KIA at grid X" etc.
}

export type PromotionResult = {
  ok: boolean
  newCommanderId?: string
  error?: string
}

const RUSSIAN_LAST_NAMES = [
  'Sokov', 'Pavlov', 'Kozlov', 'Yegorov', 'Novikov', 'Morozov',
  'Volkov', 'Lebedev', 'Mikhailov', 'Smirnov', 'Fedorov', 'Andreyev',
]
const US_LAST_NAMES = [
  'Walker', 'Brooks', 'Reyes', 'Cooper', 'Bennett', 'Hayes',
  'Foster', 'Bryant', 'Russell', 'Murphy', 'Sanders', 'Price',
]

function autoName(rank: Rank, faction: string): string {
  const pool = faction === 'USSR' ? RUSSIAN_LAST_NAMES : US_LAST_NAMES
  const last = randomChoice(pool)
  const prefix = rank === 'squad_lead' ? 'Sgt.' :
                 rank === 'platoon_lead' ? 'Lt.' :
                 rank === 'company_co' ? 'Cpt.' :
                 rank === 'battalion_co' ? 'Maj.' :
                 rank === 'brigade_co' ? 'Col.' :
                 rank === 'division_co' ? 'Maj. Gen.' :
                 rank === 'general' ? 'Gen.' :
                 rank === 'political_master' ? 'Min.' :
                 rank === 'staff_officer' ? 'Cpt.' :
                 rank === 'air_boss' ? 'Col.' :
                 rank === 'flight_lead' ? 'Maj.' :
                 rank === 'fdc_chief' ? 'Maj.' :
                 rank === 'battery_co' ? 'Cpt.' :
                 rank === 'armor_co' ? 'Cpt.' :
                 rank === 'engineer_co' ? 'Cpt.' :
                 rank === 'sof_team_lead' ? 'Cpt.' :
                 'Lt.'
  return `${prefix} ${last}`
}

/**
 * Replace `oldCommanderId` with a freshly promoted commander. Chain links
 * (parent/subordinates/peers) are reused; only persona + name + internal
 * state change. The new commander wakes with a synthetic event explaining
 * the situation.
 */
export function promoteReplacement(req: PromotionRequest): PromotionResult {
  // Note: we mutate the existing store entry in place so all chain references
  // (parent.subordinates[], etc.) keep working without rewiring.
  // We do however need access to the underlying map — use the public helpers.
  const old = getCommander(req.oldCommanderId)
  if (!old) return { ok: false, error: `no commander '${req.oldCommanderId}'` }

  const newRank = req.newRank ?? old.rank
  const newName = req.newName ?? autoName(newRank, old.faction)
  const newPersona = generatePromotedPersona(newRank)

  // Mutate in place. Keep id, parent, subordinates, peers, faction, unitId.
  ;(old as CommanderState).name = newName
  old.rank = newRank
  old.persona = newPersona
  old.internal = { stress: 60, confidence: 30, fatigue: 30 } // fresh promotion is stressful
  old.events = []
  old.activeOrders = []
  old.standingIntent = null
  old.scopeViolations = 0
  old.demotionHistory = []
  old.mountedVehicle = null
  old.episodicLog = []
  old.impressions = {}
  old.enemyPatterns = []

  // Synthetic wake event so they react in character.
  const wakeContent = req.reason
    ? `You have just been promoted to ${newRank} in the field. ${req.reason}. The men of your unit are looking to you.`
    : `You have just been promoted to ${newRank} in the field after your predecessor went down. The men are looking to you.`
  pushEvent(old.id, {
    type: 'situation_update',
    content: wakeContent,
    ts: Date.now(),
  })

  // Notify parent and subordinates of the change in command.
  if (old.parent) {
    pushEvent(old.parent, {
      type: 'situation_update',
      content: `${newName} has assumed command of ${old.unitId} after your previous subordinate went down.`,
      data: { kind: 'promotion', commanderId: old.id, newName, newRank },
      ts: Date.now(),
    })
  }
  for (const subId of old.subordinates) {
    pushEvent(subId, {
      type: 'situation_update',
      content: `${newName} has assumed command above you in the chain. Brief him as needed.`,
      data: { kind: 'promotion', commanderId: old.id, newName },
      ts: Date.now(),
    })
  }

  return { ok: true, newCommanderId: old.id }
}

// Silence the unused-import warning during incremental builds.
void demoteCommander
void listCommanders
