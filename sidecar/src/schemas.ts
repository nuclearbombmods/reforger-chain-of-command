import { z } from 'zod'

// Wire schemas between the Enfusion mod and the sidecar, and between sidecar
// internals. Keep aligned with the C++ JSON the mod emits / parses.

export const Vec3 = z.tuple([z.number(), z.number(), z.number()])

// ---------------- Events (chain-of-command messaging) ----------------

export const IncomingEvent = z.object({
  type: z.enum(['order', 'intent', 'sitrep', 'contact', 'situation_update', 'comms', 'coord']),
  from: z.string().optional(), // commander id of sender, or omitted for environment
  content: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
  ts: z.number().optional(),
  channel: z.enum(['squad_net', 'platoon_net', 'company_net', 'battalion_net', 'lateral', 'direct', 'intercept']).optional(),
})
export type IncomingEvent = z.infer<typeof IncomingEvent>

// ---------------- Observation (mod → sidecar OR sidecar-internal) ----------------

export const Observation = z.object({
  commanderId: z.string(),
  // Squad-lead only fields — higher ranks omit them.
  pos: Vec3.optional(),
  memberCount: z.number().int().nonnegative().optional(),
  // Chain-of-command context — populated by sidecar from the commander's event queue.
  incomingEvents: z.array(IncomingEvent).default([]),
})
export type Observation = z.infer<typeof Observation>

// ---------------- Commands (verbs an Action can contain) ----------------

export const SetSquadWaypoint = z.object({
  verb: z.literal('set_squad_waypoint'),
  spec: z.object({
    point: Vec3,
    urgency: z.enum(['routine', 'priority', 'immediate']).default('routine'),
  }),
})

export const IssueOrder = z.object({
  verb: z.literal('issue_order'),
  spec: z.object({
    target: z.string(), // subordinate commander id
    task: z.enum(['assault', 'defend', 'hold', 'screen', 'scout', 'withdraw', 'support', 'resupply']),
    objective: z.string().optional(),
    by: z.string().optional(), // timing: "+5min" | "1300" | "on_order"
    engagement: z.enum(['hold_fire', 'weapons_free', 'engage_known', 'self_defense_only']).optional(),
    coordination: z.string().optional(),
    priority: z.enum(['routine', 'priority', 'immediate']).default('routine'),
    free_text: z.string().optional(),
  }),
})

export const SetIntent = z.object({
  verb: z.literal('set_intent'),
  spec: z.object({
    content: z.string(),
    phase: z.string().optional(),
  }),
})

// Logistics verbs — gameplay actions, not comms. Routed to the faction's
// base/logistics commander (or battalion CO as fallback if none exists).
// The recipient decides to fulfill or refuse via their `say` response;
// downstream the mod can read approved requests and trigger Conflict's
// respawn / vehicle dispatch.

export const RequestReinforcement = z.object({
  verb: z.literal('request_reinforcement'),
  spec: z.object({
    for: z.string(),               // which unit is asking (text id or description)
    count: z.number().int().positive(),
    urgency: z.enum(['routine', 'priority', 'immediate']).default('routine'),
    reason: z.string(),
  }),
})

export const RequestTransport = z.object({
  verb: z.literal('request_transport'),
  spec: z.object({
    from: z.string(),              // location description
    to: z.string(),
    units: z.number().int().positive(),
    kind: z.enum(['truck', 'apc', 'helo']),
    urgency: z.enum(['routine', 'priority', 'immediate']).default('routine'),
  }),
})

// Vehicle verbs — squad-level tactical use. A squad lead can mount a nearby
// vehicle and drive it; what they CAN'T do is call a vehicle to them (that's
// request_transport, which routes through logistics).
export const MountVehicle = z.object({
  verb: z.literal('mount_vehicle'),
  spec: z.object({
    vehicleId: z.string(), // id of a nearby vehicle visible to the squad
    role: z.enum(['driver', 'gunner', 'commander', 'passenger']).default('driver'),
  }),
})

export const DriveTo = z.object({
  verb: z.literal('drive_to'),
  spec: z.object({
    point: Vec3,
    urgency: z.enum(['routine', 'priority', 'immediate']).default('routine'),
  }),
})

// Base-CO verbs for resolving requests. The text response goes via `say` for
// flavor; these structured verbs are what the mod reads to actually trigger
// Conflict's spawn / vehicle dispatch.
export const ApproveSpawn = z.object({
  verb: z.literal('approve_spawn'),
  spec: z.object({
    requestFrom: z.string(),  // commander id whose request is being approved
    count: z.number().int().positive(),
    eta: z.string().optional(), // "1130" or "+15min"
    notes: z.string().optional(),
  }),
})

export const ApproveTransport = z.object({
  verb: z.literal('approve_transport'),
  spec: z.object({
    requestFrom: z.string(),
    kind: z.enum(['truck', 'apc', 'helo']),
    units: z.number().int().positive(),
    eta: z.string().optional(),
    notes: z.string().optional(),
  }),
})

// Parent commanders can explicitly demote a misbehaving subordinate. Optional;
// the sidecar also auto-demotes after N scope violations.
export const Demote = z.object({
  verb: z.literal('demote'),
  spec: z.object({
    target: z.string(), // subordinate commander id
    reason: z.string(),
  }),
})

// Battalion-level plan verbs. PublishOpord declares the operations order with
// situation/mission/intent/phases. AdvancePhase moves to the next phase (or a
// named phase id). Both reachable only to battalion_co.
export const PublishOpord = z.object({
  verb: z.literal('publish_opord'),
  spec: z.object({
    situation: z.string(),
    mission: z.string(),
    intent: z.string(),
    phases: z.array(z.object({
      id: z.string(),
      name: z.string(),
      content: z.string(),
      expectedDuration: z.string().optional(),
    })).min(1),
  }),
})

export const AdvancePhase = z.object({
  verb: z.literal('advance_phase'),
  spec: z.object({
    targetPhaseId: z.string().optional(),
    reason: z.string().optional(),
  }),
})

// Base CO busy-work verbs. Petrov isn't fighting; he runs the rear. These let
// him do logistics maintenance even when no field commander has asked for
// anything specific.
export const AllocateAmmo = z.object({
  verb: z.literal('allocate_ammo'),
  spec: z.object({
    toUnit: z.string(),
    kind: z.enum(['small_arms', 'rocket', 'mortar', 'mg', 'mixed']),
    crates: z.number().int().positive(),
    notes: z.string().optional(),
  }),
})

export const ScheduleSupplyRun = z.object({
  verb: z.literal('schedule_supply_run'),
  spec: z.object({
    fromDepot: z.string(),
    toUnit: z.string(),
    eta: z.string(),
    contents: z.string(),
  }),
})

export const MotorPoolMaintenance = z.object({
  verb: z.literal('motor_pool_maintenance'),
  spec: z.object({
    vehicleClass: z.enum(['truck', 'apc', 'helo']),
    action: z.enum(['refuel', 'rearm', 'repair', 'inspect']),
    notes: z.string().optional(),
  }),
})

// ----------------- General-rank verbs (strategic / approval) -----------------

export const SetStrategicGuidance = z.object({
  verb: z.literal('set_strategic_guidance'),
  spec: z.object({
    content: z.string(),
  }),
})

export const ApproveOpord = z.object({
  verb: z.literal('approve_opord'),
  spec: z.object({
    comments: z.string().optional(),
  }),
})

export const RejectOpord = z.object({
  verb: z.literal('reject_opord'),
  spec: z.object({
    feedback: z.string(),
  }),
})

// ----------------- Helo / air verbs (FAC + air liaison) -----------------

export const RequestHeloInsertion = z.object({
  verb: z.literal('request_helo_insertion'),
  spec: z.object({
    units: z.string(),       // which unit to insert (commander id or unit name)
    pickup: Vec3,
    dropoff: Vec3,
    urgency: z.enum(['routine', 'priority', 'immediate']).default('priority'),
  }),
})

export const RequestHeloExtraction = z.object({
  verb: z.literal('request_helo_extraction'),
  spec: z.object({
    units: z.string(),
    pickup: Vec3,
    safeArea: Vec3,
    urgency: z.enum(['routine', 'priority', 'immediate']).default('immediate'),
  }),
})

export const RequestFireSupport = z.object({
  verb: z.literal('request_fire_support'),
  spec: z.object({
    target: Vec3,
    targetDescription: z.string(),
    type: z.enum(['gunship_run', 'mortar', 'artillery']),
    urgency: z.enum(['routine', 'priority', 'immediate']).default('priority'),
  }),
})

// ----------------- Phase 2 — higher-echelon and political verbs (§10.4) -----------------

// Brigade / division CO allocates a battalion to a front / mission. Battalion
// CO receives an order-like event but the freedom to plan within it is wide.
export const AllocateBattalion = z.object({
  verb: z.literal('allocate_battalion'),
  spec: z.object({
    target: z.string(),                       // battalion_co commander id
    mission: z.string(),                      // one-line mission (e.g. "hold the river crossing")
    intent: z.string().optional(),            // commander's intent paragraph
    by: z.string().optional(),                // "1300" | "+2hr"
    priority: z.enum(['routine', 'priority', 'immediate']).default('priority'),
  }),
})

// Political master sets a non-negotiable strategic objective for the faction.
// Renders verbatim at the top of every subordinate CO's prompt.
export const SetStrategicObjective = z.object({
  verb: z.literal('set_strategic_objective'),
  spec: z.object({
    content: z.string(),
    constraints: z.array(z.string()).default([]),
  }),
})

// Battalion+ comms posture decision. Trades intercept exposure for tempo.
export const SetCommsPosture = z.object({
  verb: z.literal('comms_posture'),
  spec: z.object({
    level: z.enum(['open', 'restricted', 'blackout']),
    reason: z.string().optional(),
  }),
})

// Deliberately plant a comms message intended for the enemy's intercept logs.
// Looks like a normal say line to the receiving faction's S-2; in truth it is
// fake and tagged in the deception log so we don't gaslight ourselves.
export const PlantDeception = z.object({
  verb: z.literal('plant_deception'),
  spec: z.object({
    targetFaction: z.string(),                // faction we hope intercepts this
    content: z.string(),                      // the fake comms content
    channel: z.enum(['battalion_net', 'company_net', 'lateral']).default('battalion_net'),
  }),
})

// Commit a sub-unit to a feint: subordinates execute the order genuinely, but
// the deception log knows the objective is fake. If a subordinate notices the
// inconsistency, the CO has some explaining to do.
export const CommitToFeint = z.object({
  verb: z.literal('commit_to_feint'),
  spec: z.object({
    target: z.string(),                       // subordinate commander id to execute the feint
    fakeObjective: z.string(),                // objective they will appear to assault
    realIntent: z.string(),                   // what the CO is actually trying to make the enemy do
    by: z.string().optional(),
  }),
})

// ----------------- Phase 3 — branches of arms (§10.10) -----------------

// Aviation cell. Air boss receives CAS / MEDEVAC / transport-helo requests
// (already routed via request_helo_*/request_fire_support), triages them, and
// assigns to a flight lead. Flight leads execute.

export const AssignCas = z.object({
  verb: z.literal('assign_cas'),
  spec: z.object({
    flightId: z.string(),                       // target flight_lead commander id
    targetDescription: z.string(),
    targetGrid: Vec3.optional(),
    requestingUnit: z.string(),                 // ground unit who called for fire
    rules: z.string().optional(),               // e.g. "danger close 50m east"
    by: z.string().optional(),
  }),
})

export const AssignMedevac = z.object({
  verb: z.literal('assign_medevac'),
  spec: z.object({
    flightId: z.string(),
    pickup: Vec3,
    casualties: z.number().int().nonnegative(),
    safeArea: Vec3,
    by: z.string().optional(),
  }),
})

export const RefuseAirRequest = z.object({
  verb: z.literal('refuse_air_request'),
  spec: z.object({
    requestFrom: z.string(),
    reason: z.string(),                         // "no airframe", "weather", "above threat ceiling"
  }),
})

export const ExecuteCasRun = z.object({
  verb: z.literal('execute_cas_run'),
  spec: z.object({
    targetGrid: Vec3,
    weapon: z.enum(['rocket', 'gun', 'bomb']).default('rocket'),
    passes: z.number().int().positive().default(1),
  }),
})

// Fire direction center. Receives call-for-fire from forward observers
// (request_fire_support), prioritises, and tasks specific batteries.

export const PrioritiseFireMission = z.object({
  verb: z.literal('prioritise_fire_mission'),
  spec: z.object({
    missions: z.array(z.object({
      requestFrom: z.string(),
      target: Vec3,
      description: z.string(),
      priority: z.enum(['routine', 'priority', 'immediate']),
    })).min(1),
  }),
})

export const TaskBattery = z.object({
  verb: z.literal('task_battery'),
  spec: z.object({
    batteryId: z.string(),
    target: Vec3,
    targetDescription: z.string(),
    rounds: z.number().int().positive(),
    fuze: z.enum(['point', 'time', 'vt']).default('point'),
    by: z.string().optional(),
  }),
})

export const FireForEffect = z.object({
  verb: z.literal('fire_for_effect'),
  spec: z.object({
    target: Vec3,
    rounds: z.number().int().positive(),
  }),
})

// Armor company — same shape as infantry company but a few specific verbs.

export const ArmorPosture = z.object({
  verb: z.literal('armor_posture'),
  spec: z.object({
    mode: z.enum(['hull_down', 'leapfrog', 'breach', 'screen', 'road_march']),
    notes: z.string().optional(),
  }),
})

// Engineers — bridge / minefield / fortification verbs.

export const EngineerTask = z.object({
  verb: z.literal('engineer_task'),
  spec: z.object({
    kind: z.enum(['bridge', 'minefield', 'fortify', 'breach_obstacle', 'demolition']),
    location: Vec3,
    eta: z.string().optional(),
    notes: z.string().optional(),
  }),
})

// Phase 4 (depot/logistics): engineer-built friendly origins. Each verb costs
// build time (handled in depot.ts) and once active becomes a valid spawn origin
// for reinforcements and transport. This is the "control the area, then more
// can come in" mechanic — engineers push the logistics envelope forward.

export const EstablishOutpost = z.object({
  verb: z.literal('establish_outpost'),
  spec: z.object({
    name: z.string(),                       // callsign for the new outpost
    location: Vec3,
    notes: z.string().optional(),
  }),
})

export const BuildFieldDepot = z.object({
  verb: z.literal('build_field_depot'),
  spec: z.object({
    name: z.string(),
    location: Vec3,
    notes: z.string().optional(),
  }),
})

export const BuildRepairPoint = z.object({
  verb: z.literal('build_repair_point'),
  spec: z.object({
    name: z.string(),
    location: Vec3,
    notes: z.string().optional(),
  }),
})

export const BuildAidStation = z.object({
  verb: z.literal('build_aid_station'),
  spec: z.object({
    name: z.string(),
    location: Vec3,
    notes: z.string().optional(),
  }),
})

export const BuildHelipad = z.object({
  verb: z.literal('build_helipad'),
  spec: z.object({
    name: z.string(),
    location: Vec3,
    notes: z.string().optional(),
  }),
})

// Phase 4 (deeper squad-level AI control). These shape how a squad behaves
// between waypoints — engagement profile, stance, formation, and an explicit
// suppression burst on a position. Mod-side appliers map to the relevant
// AIGroup component settings; ones the build doesn't expose log a clear error
// and the dispatcher returns false so the LLM is told it didn't take effect.

export const SetEngagement = z.object({
  verb: z.literal('set_engagement'),
  spec: z.object({
    mode: z.enum(['hold_fire', 'return_fire', 'weapons_free']),
  }),
})

export const SetStance = z.object({
  verb: z.literal('set_stance'),
  spec: z.object({
    stance: z.enum(['stand', 'crouch', 'prone']),
  }),
})

export const SetFormation = z.object({
  verb: z.literal('set_formation'),
  spec: z.object({
    formation: z.enum(['column', 'wedge', 'line', 'vee', 'staggered_column']),
  }),
})

export const SuppressPosition = z.object({
  verb: z.literal('suppress_position'),
  spec: z.object({
    point: Vec3,
    durationSec: z.number().int().positive().max(120).default(20),
  }),
})

// Special operations cell — laterally attached to a battalion, off-record.

export const SofTask = z.object({
  verb: z.literal('sof_task'),
  spec: z.object({
    kind: z.enum(['recon', 'direct_action', 'sabotage', 'hostage_rescue']),
    objective: z.string(),
    deniable: z.boolean().default(true),
    by: z.string().optional(),
  }),
})

// ----------------- Phase 2 — staff officer (S-2) verbs (§10.4) -----------------

// S-2 emits a periodic intel brief that replaces the raw sitrep stream for
// battalion+ COs. Confidence is a discrete tier; rendered to prompts as prose.
export const PublishIntelBrief = z.object({
  verb: z.literal('publish_intel_brief'),
  spec: z.object({
    audience: z.array(z.string()).min(1),    // commander ids who should read this
    summary: z.string(),                     // S-2's narrative of the situation
    enemyEstimate: z.string().optional(),    // composition / disposition / intent
    confidence: z.enum(['low', 'medium', 'high']).default('medium'),
    biases: z.array(z.string()).default([]), // e.g. "discounted Vasiliev's report"
    expiresIn: z.string().optional(),        // "+15min", "+1hr"
  }),
})

// S-2 marks a specific intel item as suspect. Persists as a prompt hint on the
// receiving CO's next tick; does not block the underlying item.
export const FlagDeception = z.object({
  verb: z.literal('flag_deception'),
  spec: z.object({
    intelRef: z.string(),                    // id or short quote of the suspect item
    reason: z.string(),
    severity: z.enum(['watch', 'likely', 'almost_certain']).default('watch'),
  }),
})

export const Command = z.discriminatedUnion('verb', [
  SetSquadWaypoint,
  IssueOrder,
  SetIntent,
  RequestReinforcement,
  RequestTransport,
  MountVehicle,
  DriveTo,
  ApproveSpawn,
  ApproveTransport,
  Demote,
  PublishOpord,
  AdvancePhase,
  AllocateAmmo,
  ScheduleSupplyRun,
  MotorPoolMaintenance,
  SetStrategicGuidance,
  ApproveOpord,
  RejectOpord,
  RequestHeloInsertion,
  RequestHeloExtraction,
  RequestFireSupport,
  PublishIntelBrief,
  FlagDeception,
  AllocateBattalion,
  SetStrategicObjective,
  SetCommsPosture,
  PlantDeception,
  CommitToFeint,
  AssignCas,
  AssignMedevac,
  RefuseAirRequest,
  ExecuteCasRun,
  PrioritiseFireMission,
  TaskBattery,
  FireForEffect,
  ArmorPosture,
  EngineerTask,
  EstablishOutpost,
  BuildFieldDepot,
  BuildRepairPoint,
  BuildAidStation,
  BuildHelipad,
  SetEngagement,
  SetStance,
  SetFormation,
  SuppressPosition,
  SofTask,
])
export type Command = z.infer<typeof Command>

// ---------------- Action (sidecar → mod, also sidecar-internal LLM output) ----------------

export const Action = z.object({
  monologue: z.string(),
  say: z.array(z.object({
    // `intercept` is not a normal say-channel — commanders do not address it
    // directly. It exists in the union so events received via SIGINT can be
    // rendered through the same path as other comms.
    channel: z.enum(['squad_net', 'platoon_net', 'company_net', 'battalion_net', 'lateral', 'direct']),
    audience: z.array(z.string()).default([]),
    content: z.string(),
  })).default([]),
  commands: z.array(Command).default([]),
  state_updates: z.record(z.string(), z.unknown()).default({}),
})
export type Action = z.infer<typeof Action>
