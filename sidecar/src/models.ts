// Per-rank brain selection.
//
// The flat rank enum is grouped into three **tiers** so future expansion
// (theater/division/corps above general, named-soldier/NCO below squad,
// political masters above the brass) can slot in without churn at every
// call site:
//
//   strategic   — general (today). Future: political_master, theater_co,
//                 corps_co, division_co.
//   operational — battalion_co, company_co, base_co (today). Future:
//                 brigade_co, air_boss, fdc_chief, intel_s2.
//   tactical    — platoon_lead, squad_lead (today). Future: named_soldier,
//                 fire_team_lead, specialist_ncos.
//
// Decision quality scales with tier; tick rate scales inversely. The big
// brains tick rarely and can afford 70B-class models; the small brains tick
// every few seconds across 60+ instances and need fast 4–8B models.
//
// Per-rank model override: AIBRIDGE_MODEL_<RANK> (e.g. AIBRIDGE_MODEL_GENERAL).
// Per-tier model override:  AIBRIDGE_MODEL_TIER_<TIER> (e.g. AIBRIDGE_MODEL_TIER_STRATEGIC).
// Rank wins over tier; tier wins over default.

import type { Rank } from './state.js'

export type Tier = 'tactical' | 'operational' | 'strategic'

const RANK_TIER: Record<Rank, Tier> = {
  squad_lead:       'tactical',
  platoon_lead:     'tactical',
  company_co:       'operational',
  battalion_co:     'operational',
  base_co:          'operational',
  general:          'strategic',
  // Phase 2 (§10.3): S-2 reads a wide stream and synthesises — operational tier,
  // not strategic. A bigger brain than a squad lead, smaller than a CO.
  staff_officer:    'operational',
  // Phase 2 (§10.3): higher echelons need real strategic reasoning; political
  // master gets the most thoughtful brain we have for the rare ticks it fires.
  brigade_co:       'strategic',
  division_co:      'strategic',
  political_master: 'strategic',
  // Phase 3 (§10.10): branch-of-arms ranks. Tier mirrors the rough decision
  // weight of the role — branch chiefs are operational, individual executors
  // are tactical.
  air_boss:         'operational',
  flight_lead:      'tactical',
  fdc_chief:        'operational',
  battery_co:       'tactical',
  armor_co:         'operational',
  engineer_co:      'operational',
  sof_team_lead:    'tactical',
}

export function tierForRank(rank: Rank): Tier {
  return RANK_TIER[rank]
}

// Defaults — sized to the M3 Ultra 256 GB envelope. Operators with smaller
// boxes override via env. Names are canonical Ollama tags.
const TIER_DEFAULT_MODEL: Record<Tier, string> = {
  strategic:   'gemma3:27b',  // safe default; override to llama3.1:70b on 256 GB
  operational: 'gemma3:27b',
  tactical:    'llama3.1:8b',
}

// Optional per-rank overrides of the tier default (lets you give battalion CO
// a different model than company CO even though they share a tier).
const RANK_DEFAULT_MODEL: Partial<Record<Rank, string>> = {
  squad_lead:   'gemma3:4b',   // ~60 of these per side; smaller is fine
  platoon_lead: 'gpt-oss:20b',
}

function envOverride(rank: Rank): string | undefined {
  // Accept both AIBRIDGE_MODEL_SQUAD_LEAD and legacy AIBRIDGE_MODEL_SQUAD.
  const upper = rank.toUpperCase()
  const legacy = upper.split('_')[0]!
  return process.env[`AIBRIDGE_MODEL_${upper}`] ?? process.env[`AIBRIDGE_MODEL_${legacy}`]
}

function tierEnvOverride(tier: Tier): string | undefined {
  return process.env[`AIBRIDGE_MODEL_TIER_${tier.toUpperCase()}`]
}

export function modelForRank(rank: Rank): string {
  return (
    envOverride(rank) ??
    tierEnvOverride(RANK_TIER[rank]) ??
    RANK_DEFAULT_MODEL[rank] ??
    TIER_DEFAULT_MODEL[RANK_TIER[rank]]
  )
}

export function allDefaults(): Record<Rank, string> {
  const out = {} as Record<Rank, string>
  for (const r of Object.keys(RANK_TIER) as Rank[]) out[r] = modelForRank(r)
  return out
}
