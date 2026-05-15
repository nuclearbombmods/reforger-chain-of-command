// Roster generator. Scenarios can specify a small `generate` spec instead of
// hand-writing all commanders. The loader expands the spec into a full chain
// of generals/battalion/base/companies/platoons/squads with auto-generated
// names and templated-with-variation personas.

import type { CommanderDecl } from './state.js'

export type RosterSpec = {
  factionKey: 'USSR' | 'US'
  generalName?: string
  battalionCoName?: string
  baseCoName?: string
  companies: number              // e.g. 3
  platoonsPerCompany: number     // e.g. 5
  squadsPerPlatoon: number       // e.g. 5
  startPos?: [number, number, number]
  // Phase 2 (§10.3): attach an S-2 intel officer to the battalion CO. Off by
  // default so existing scenarios are unaffected.
  includeS2?: boolean
  s2Name?: string
  // Phase 2 (§10.3): attach a political master above the general. Off by default.
  includePoliticalMaster?: boolean
  politicalMasterName?: string
}

const RUSSIAN_NAMES = [
  'Sokov', 'Pavlov', 'Kozlov', 'Yegorov', 'Novikov', 'Morozov',
  'Volkov', 'Lebedev', 'Mikhailov', 'Smirnov', 'Fedorov', 'Andreyev',
  'Antonov', 'Bryant', 'Russell', 'Murphy', 'Sanders', 'Kovalenko',
  'Yegoryev', 'Borisov', 'Vasiliev', 'Goncharov', 'Romanov', 'Petrov',
  'Ivanov', 'Reznikov', 'Sokolov', 'Yakovlev', 'Kuznetsov', 'Popov',
  'Vasiliev', 'Stepanov', 'Pavlenko', 'Mishin', 'Karpov', 'Belov',
  'Orlov', 'Makarov', 'Nikolaev', 'Vinogradov', 'Bogdanov', 'Vorobyev',
]

const AMERICAN_NAMES = [
  'Walker', 'Brooks', 'Reyes', 'Cooper', 'Bennett', 'Hayes',
  'Foster', 'Bryant', 'Russell', 'Murphy', 'Sanders', 'Price',
  'Reed', 'Bailey', 'Howard', 'Stewart', 'Morris', 'Long',
  'Patterson', 'Hughes', 'Powell', 'Jenkins', 'Perry', 'Watson',
  'Brown', 'Davis', 'Wilson', 'Martin', 'Anderson', 'Thomas',
  'Jackson', 'White', 'Harris', 'Lewis', 'Robinson', 'Walker',
]

function pickName(faction: 'USSR' | 'US', used: Set<string>): string {
  const pool = faction === 'USSR' ? RUSSIAN_NAMES : AMERICAN_NAMES
  for (let i = 0; i < 200; i++) {
    const n = pool[Math.floor(Math.random() * pool.length)]!
    if (!used.has(n)) {
      used.add(n)
      return n
    }
  }
  // Pool exhausted — append a numeric suffix.
  const n = pool[0] + '-' + used.size
  used.add(n)
  return n
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function randInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function squadPersona(): CommanderDecl['persona'] {
  const tropes = [
    'Eager. Wants to impress his lieutenant.',
    'Old hand. Two tours in. Doesn\'t say much.',
    'Reservist who hates being here.',
    'Marksman background — patient, calm.',
    'Fast and loud. Takes risks.',
    'Steady. Likes his men. Hates volunteer assignments.',
    'Hot-headed; gets reprimanded often.',
    'Quiet, dependable, dull.',
    'Recently transferred from another battalion.',
    'Father of two; calls home every week.',
    'Trained engineers; thinks about cover before bullets.',
    'Used to be a teacher.',
  ]
  return {
    aggression: randInt(-1, 2),
    informationCaution: randInt(-1, 2),
    chainTrust: randInt(0, 2),
    casualtyTolerance: randInt(-1, 1),
    tempo: randInt(-1, 1),
    flavor: tropes[randInt(0, tropes.length - 1)]!,
  }
}

function platoonPersona(): CommanderDecl['persona'] {
  return {
    aggression: randInt(-1, 1),
    informationCaution: randInt(0, 1),
    chainTrust: randInt(0, 2),
    casualtyTolerance: randInt(-1, 0),
    tempo: randInt(-1, 1),
    flavor: 'Competent platoon leader. Translates company intent into squad action.',
  }
}

function companyPersona(): CommanderDecl['persona'] {
  const tropes = [
    'Aggressive. Wants promotion. Pushes hard.',
    'Methodical, by-the-book. Holds the line.',
    'Ambitious but cautious — knows his limits.',
    'Senior captain — should have been promoted already.',
  ]
  return {
    aggression: randInt(-1, 2),
    informationCaution: randInt(-1, 1),
    chainTrust: randInt(0, 2),
    casualtyTolerance: randInt(-1, 1),
    tempo: randInt(-1, 1),
    flavor: tropes[randInt(0, tropes.length - 1)]!,
  }
}

const COMPANY_PREFIXES = ['Cpt.', 'Cpt.', 'Cpt.']
const PLATOON_PREFIX = 'Lt.'
const SQUAD_PREFIX = 'Sgt.'

export function generateRoster(spec: RosterSpec): CommanderDecl[] {
  const used = new Set<string>()
  const out: CommanderDecl[] = []
  const f = spec.factionKey
  const idPrefix = f.toLowerCase()
  const startPos: [number, number, number] = spec.startPos ?? [1820, 42, 3050]

  // General (optional — if scenarios want a strategic layer)
  const genId = `${idPrefix}-gen`
  const genName = spec.generalName ?? `Gen. ${pickName(f, used)}`
  out.push({
    id: genId,
    name: genName,
    rank: 'general',
    faction: f,
    unitId: `${idPrefix}-division`,
    parent: null,
    subordinates: [`${idPrefix}-bn`],
    peers: [],
    persona: {
      aggression: clamp(randInt(-2, 1), -2, 2),
      informationCaution: clamp(randInt(0, 2), -2, 2),
      chainTrust: clamp(randInt(-1, 1), -2, 2),
      casualtyTolerance: clamp(randInt(-2, 0), -2, 2),
      tempo: clamp(randInt(-1, 0), -2, 2),
      flavor: 'Senior officer. Approves OPORDs. Doesn\'t do tactics.',
    },
  })

  // Battalion CO
  const bnId = `${idPrefix}-bn`
  const bnName = spec.battalionCoName ?? `Maj. ${pickName(f, used)}`
  out.push({
    id: bnId,
    name: bnName,
    rank: 'battalion_co',
    faction: f,
    unitId: `${idPrefix}-1st-bn`,
    parent: genId,
    subordinates: [],   // filled below
    peers: [],
    persona: {
      aggression: randInt(-1, 1),
      informationCaution: randInt(0, 1),
      chainTrust: randInt(0, 2),
      casualtyTolerance: randInt(-1, 0),
      tempo: randInt(-1, 0),
      flavor: 'Battalion commander. Drafts OPORDs that have to pass higher\'s sniff test.',
    },
  })

  // Base CO
  const baseId = `${idPrefix}-base`
  const baseName = spec.baseCoName ?? `Lt. ${pickName(f, used)}`
  out.push({
    id: baseId,
    name: baseName,
    rank: 'base_co',
    faction: f,
    unitId: `${idPrefix}-1st-bn-base`,
    parent: bnId,
    subordinates: [],
    peers: [],          // peers wired after companies
    persona: {
      aggression: -2,
      informationCaution: 1,
      chainTrust: 1,
      casualtyTolerance: -1,
      tempo: -1,
      flavor: 'Quartermaster. Hoards reserves. Runs FOB Bear.',
    },
  })

  // Companies + platoons + squads
  const companyIds: string[] = []

  for (let coIdx = 1; coIdx <= spec.companies; coIdx++) {
    const coId = `${idPrefix}-co${coIdx}`
    companyIds.push(coId)
    const coName = `${COMPANY_PREFIXES[(coIdx - 1) % COMPANY_PREFIXES.length]} ${pickName(f, used)}`
    const coSubs: string[] = []

    for (let pltIdx = 1; pltIdx <= spec.platoonsPerCompany; pltIdx++) {
      const pltId = `${idPrefix}-co${coIdx}-plt${pltIdx}`
      const pltName = `${PLATOON_PREFIX} ${pickName(f, used)}`
      const pltSubs: string[] = []

      for (let sqdIdx = 1; sqdIdx <= spec.squadsPerPlatoon; sqdIdx++) {
        const sqdId = `${idPrefix}-co${coIdx}-plt${pltIdx}-sq${sqdIdx}`
        const sqdName = `${SQUAD_PREFIX} ${pickName(f, used)}`
        pltSubs.push(sqdId)
        // Squad leader
        const sx = startPos[0] + (coIdx - 1) * 200 + randInt(-30, 30)
        const sz = startPos[2] + (pltIdx - 1) * 100 + (sqdIdx - 1) * 30
        out.push({
          id: sqdId,
          name: sqdName,
          rank: 'squad_lead',
          faction: f,
          unitId: `${idPrefix}-co${coIdx}-plt${pltIdx}-sq${sqdIdx}`,
          parent: pltId,
          subordinates: [],
          peers: [],     // peers within platoon, filled below
          persona: squadPersona(),
          startPos: [sx, startPos[1], sz],
        })
      }
      // Wire peers among squads of this platoon
      for (const sqdId of pltSubs) {
        const c = out.find((c) => c.id === sqdId)!
        c.peers = pltSubs.filter((id) => id !== sqdId)
      }

      // Platoon leader
      out.push({
        id: pltId,
        name: pltName,
        rank: 'platoon_lead',
        faction: f,
        unitId: `${idPrefix}-co${coIdx}-plt${pltIdx}`,
        parent: coId,
        subordinates: pltSubs,
        peers: [],     // filled below
        persona: platoonPersona(),
        startPos: [startPos[0] + (coIdx - 1) * 200, startPos[1], startPos[2] + (pltIdx - 1) * 100],
      })
      coSubs.push(pltId)
    }
    // Wire peers among platoons of this company
    for (const pltId of coSubs) {
      const c = out.find((c) => c.id === pltId)!
      c.peers = coSubs.filter((id) => id !== pltId)
    }

    // Company CO
    out.push({
      id: coId,
      name: coName,
      rank: 'company_co',
      faction: f,
      unitId: `${idPrefix}-co${coIdx}`,
      parent: bnId,
      subordinates: coSubs,
      peers: [],     // wired below
      persona: companyPersona(),
    })
  }

  // Wire battalion subordinates + company peers + base peers
  const bn = out.find((c) => c.id === bnId)!
  bn.subordinates = [...companyIds, baseId]
  for (const coId of companyIds) {
    const co = out.find((c) => c.id === coId)!
    co.peers = [...companyIds.filter((id) => id !== coId), baseId]
  }
  const base = out.find((c) => c.id === baseId)!
  base.peers = [...companyIds]

  // Phase 2 (§10.3): optional S-2 intel officer attached to the battalion CO.
  // The S-2's `parent` points to the CO so findStaffOfficerFor can locate them.
  // They are NOT listed in the CO's subordinates (subordinates are line units).
  if (spec.includeS2) {
    const s2Id = `${idPrefix}-bn-s2`
    const s2Name = spec.s2Name ?? `Cpt. ${pickName(f, used)}`
    out.push({
      id: s2Id,
      name: s2Name,
      rank: 'staff_officer',
      staffRole: 's2_intel',
      faction: f,
      unitId: `${idPrefix}-1st-bn-s2`,
      parent: bnId,
      subordinates: [],
      peers: [],
      persona: {
        aggression: -1,                            // staff don't push; they read
        informationCaution: randInt(0, 2),         // tilt paranoid
        chainTrust: 0,
        casualtyTolerance: 0,
        tempo: randInt(-1, 0),                     // methodical
        flavor: 'Battalion S-2. Reads the firehose. Prefers a hedged brief to a confident wrong one.',
      },
    })
  }

  // Phase 2 (§10.3): optional political master above the general. Sits at the
  // top of the chain; the general becomes their subordinate. Existing
  // generated rosters set general.parent = null; we re-parent here when adding
  // the political master.
  if (spec.includePoliticalMaster) {
    const pmId = `${idPrefix}-pm`
    const pmName = spec.politicalMasterName ?? `Min. ${pickName(f, used)}`
    out.push({
      id: pmId,
      name: pmName,
      rank: 'political_master',
      faction: f,
      unitId: `${idPrefix}-leadership`,
      parent: null,
      subordinates: [genId],
      peers: [],
      persona: {
        aggression: randInt(-1, 1),
        informationCaution: 1,
        chainTrust: -1,                            // distrusts the brass instinctively
        casualtyTolerance: randInt(-2, 1),
        tempo: -2,                                 // moves slowly, deliberately
        flavor: 'Civilian leadership voice. Speaks for political consequences the brass would prefer to ignore.',
      },
    })
    // Re-parent the general so the chain reads upward to the political master.
    const gen = out.find((c) => c.id === genId)
    if (gen) gen.parent = pmId
  }

  return out
}

export function rosterSummary(roster: CommanderDecl[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const c of roster) counts[c.rank] = (counts[c.rank] ?? 0) + 1
  counts.total = roster.length
  return counts
}
