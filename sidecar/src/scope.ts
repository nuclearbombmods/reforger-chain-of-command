// Per-rank allowed-verb sets + scope violation tracking.
//
// Design (per session conversation):
//  - Any commander can EMIT any verb (LLMs make mistakes; schema permits all).
//  - Sidecar checks each emitted verb against the rank's allowed set.
//  - Out-of-scope verbs are dropped AND a `scope_violation` event lands on the
//    parent commander's queue. Parent decides how to react — ignore, reprimand
//    via `say`, or `demote` explicitly.
//  - After N=3 unhandled violations the sidecar auto-demotes (drops rank one
//    step). Parent's `demote` verb resets the counter and applies immediately.

import type { Rank } from './state.js'

// Verbs each rank is *expected* to emit. `say` is always allowed for all ranks.
const ALLOWED_VERBS: Record<Rank, ReadonlySet<string>> = {
  squad_lead: new Set([
    'set_squad_waypoint',
    'mount_vehicle',
    'drive_to',
    // Phase 4: deeper tactical control between waypoints.
    'set_engagement',
    'set_stance',
    'set_formation',
    'suppress_position',
  ]),
  platoon_lead: new Set([
    'set_squad_waypoint',
    'set_intent',
    'issue_order',
    'mount_vehicle',
    'drive_to',
    'set_engagement',
    'set_stance',
    'set_formation',
    'suppress_position',
  ]),
  company_co: new Set([
    'set_intent',
    'issue_order',
    'request_reinforcement',
    'request_transport',
    'demote',
    'request_helo_insertion',
    'request_helo_extraction',
    'request_fire_support',
  ]),
  battalion_co: new Set([
    'set_intent',
    'issue_order',
    'request_reinforcement',
    'request_transport',
    'demote',
    // Battalion-only: plan publication and phase advancement.
    'publish_opord',
    'advance_phase',
    // Helo / air requests (route up to logistics/air liaison).
    'request_helo_insertion',
    'request_helo_extraction',
    'request_fire_support',
  ]),
  base_co: new Set([
    'set_intent',
    'approve_spawn',
    'approve_transport',
    // Logistics busy work — proactive maintenance even without field requests.
    'allocate_ammo',
    'schedule_supply_run',
    'motor_pool_maintenance',
  ]),
  general: new Set([
    // Strategic level — approves plans and sets guidance.
    'set_strategic_guidance',
    'approve_opord',
    'reject_opord',
    // Can also issue orders directly when needed (rare).
    'issue_order',
    'set_intent',
    'demote',
    // Phase 2 (§10.4): a general can also direct comms-posture and deception
    // at the strategic level, and allocate battalions when no brigade tier
    // exists between them and the line.
    'allocate_battalion',
    'comms_posture',
    'plant_deception',
  ]),
  // Phase 2 (§10.3, §10.4): S-2 only emits intel briefs and deception flags.
  // No command verbs — they are an observer + summariser, not a giver of orders.
  staff_officer: new Set([
    'publish_intel_brief',
    'flag_deception',
  ]),
  // Phase 2 (§10.3): brigade allocates battalions and sets intent. They have
  // strategic verbs above general's tactical issue_order set. No demote at this
  // tier — replacement is a political-master decision.
  brigade_co: new Set([
    'allocate_battalion',
    'set_intent',
    'set_strategic_guidance',
    'comms_posture',
    'plant_deception',
    'commit_to_feint',
  ]),
  // Phase 2 (§10.3): division mirrors brigade verbs at a wider scope. Distinct
  // only by tick cadence and prompt framing.
  division_co: new Set([
    'allocate_battalion',
    'set_intent',
    'set_strategic_guidance',
    'comms_posture',
    'plant_deception',
    'commit_to_feint',
    'demote',
  ]),
  // Phase 2 (§10.3): political master speaks once, slowly, and only at the
  // strategic level. They cannot issue tactical orders or manipulate comms.
  political_master: new Set([
    'set_strategic_objective',
  ]),
  // Phase 3 (§10.10 / branches of arms).
  air_boss: new Set([
    'assign_cas',
    'assign_medevac',
    'refuse_air_request',
    'set_intent',
  ]),
  flight_lead: new Set([
    'execute_cas_run',
    'drive_to',                  // for repositioning
    'mount_vehicle',
  ]),
  fdc_chief: new Set([
    'prioritise_fire_mission',
    'task_battery',
    'set_intent',
    'refuse_air_request',        // shared verb — FDC also refuses unworkable missions
  ]),
  battery_co: new Set([
    'fire_for_effect',
    'set_intent',
  ]),
  armor_co: new Set([
    'issue_order',               // same C2 verb set as an infantry company CO
    'set_intent',
    'armor_posture',
    'request_reinforcement',
    'request_transport',
    'request_fire_support',
    'request_helo_extraction',
  ]),
  engineer_co: new Set([
    'engineer_task',
    'set_intent',
    'request_reinforcement',
    'request_transport',
    // Phase 4 (depot/logistics): engineer COs extend the friendly-origin
    // network forward. These verbs build buildings the depot recognises as
    // valid spawn origins once construction completes.
    'establish_outpost',
    'build_field_depot',
    'build_repair_point',
    'build_aid_station',
    'build_helipad',
  ]),
  sof_team_lead: new Set([
    'sof_task',
    'set_squad_waypoint',        // SOF teams are small; the lead acts like a squad lead
    'mount_vehicle',
    'drive_to',
    'request_helo_extraction',
    'set_engagement',
    'set_stance',
    'set_formation',
    'suppress_position',
  ]),
}

export function isVerbAllowed(rank: Rank, verb: string): boolean {
  return ALLOWED_VERBS[rank].has(verb)
}

export function allowedVerbsForRank(rank: Rank): string[] {
  return Array.from(ALLOWED_VERBS[rank])
}

// Auto-demotion threshold: this many unhandled scope violations triggers it.
export const AUTO_DEMOTION_THRESHOLD = 3

// Rank demotion ladder. Demoting from a rank drops to the next entry.
// base_co, general, staff_officer, political_master cannot be auto-demoted —
// staff are off the line-officer ladder; the political master is a civilian
// role replaced politically; the general is the top of the brass ladder.
const DEMOTION_LADDER: Record<Rank, Rank | null> = {
  political_master: null,
  division_co: 'brigade_co',
  brigade_co: 'battalion_co',
  general: 'battalion_co',
  battalion_co: 'company_co',
  company_co: 'platoon_lead',
  platoon_lead: 'squad_lead',
  squad_lead: null,
  base_co: null,
  staff_officer: null,
  // Phase 3: branch-of-arms ranks. Demotion is rare — a failed branch chief is
  // replaced, not stepped down. The ladders are stubbed null to keep auto-
  // demotion conservative.
  air_boss: 'flight_lead',
  flight_lead: null,
  fdc_chief: 'battery_co',
  battery_co: null,
  armor_co: null,                  // tank companies don't have a clear demote-to
  engineer_co: null,
  sof_team_lead: null,
}

export function nextRankDown(rank: Rank): Rank | null {
  return DEMOTION_LADDER[rank]
}
