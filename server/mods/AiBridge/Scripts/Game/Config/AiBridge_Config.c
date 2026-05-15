// Central config for AiBridge. Compile-time constants for now; a later
// milestone moves these to a JSON the entrypoint can bind-mount.

class AiBridge_Config
{
	// Sidecar base URL. The Reforger server runs in Docker on the Mac;
	// host.docker.internal resolves to the Mac itself.
	const static string SIDECAR_BASE_URL = "http://host.docker.internal:8787/";

	// Scenario to load into the sidecar on boot.
	const static string SCENARIO_ID = "the-push";

	// Per-commander tick intervals (ms). Squad leaders run fastest because
	// they execute most of the game-side action.
	const static int SQUAD_TICK_MS = 2000;
	const static int PLATOON_TICK_MS = 5000;
	const static int COMPANY_TICK_MS = 10000;
	const static int BATTALION_TICK_MS = 30000;
	const static int BASE_TICK_MS = 10000;

	// Spawn poller cadence — how often the mod asks the sidecar for approved
	// reinforcements / transports to dispatch.
	const static int SPAWN_POLL_MS = 5000;

	// Phase 3 (wire-up) — game-side effects poll cadence. CAS runs / artillery
	// / engineer tasks / SOF / armor posture switches queue here for in-world
	// dispatch.
	const static int EFFECTS_POLL_MS = 4000;

	// Phase 3 (wire-up) — capture-point + attrition sweep cadence. The mod
	// reads Conflict mode state and POSTs deltas to /campaign/*.
	const static int CAMPAIGN_SWEEP_MS = 30000;

	// Mirror say lines into SystemChat so spectators see them in Game Master,
	// not just in the server log.
	const static bool COMMS_TO_SYSTEM_CHAT = true;

	const static string DEFAULT_FACTION = "USSR";

	// -------- Phase 2 (§10.4, §10.9 M10): intercept emitter --------
	// When set, every say-line broadcast by an LLM commander is considered for
	// cross-faction intercept and may be POSTed to /intercept on the sidecar.
	// Intercept gating is intentionally simple in M10: open posture always
	// emits, restricted halves the probability, blackout suppresses entirely.
	// A future milestone gates by actual range to opposing units.
	const static bool ENABLE_INTERCEPT_EMITTER = true;

	// Per-posture intercept probabilities (0..1). Multiplied by the global
	// INTERCEPT_BASE_CHANCE to decide whether to POST.
	const static float INTERCEPT_BASE_CHANCE = 0.30;
	const static float INTERCEPT_OPEN_MULT = 1.00;
	const static float INTERCEPT_RESTRICTED_MULT = 0.50;
	const static float INTERCEPT_BLACKOUT_MULT = 0.00;

	// -------- Phase 3 (M10 hardening): range geometry on intercepts --------
	// Replace the pure probability gate with actual proximity to opposing
	// units. A line is "audible" to the other faction when at least one of
	// their registered units is within INTERCEPT_MAX_RANGE_M of the speaker.
	// Probability scales with distance: at 0 m it is INTERCEPT_BASE_CHANCE; at
	// INTERCEPT_MAX_RANGE_M it is 0.
	const static bool INTERCEPT_USE_RANGE = true;
	const static float INTERCEPT_MAX_RANGE_M = 1500.0;     // ~1.5 km

	// -------- Phase 2 (§10.5, §10.9 M9): trust reconciliation --------
	// Cadence at which the mod sweeps recent ground-truth deltas to the
	// sidecar. Sweep posts a /trust/reconcile call with anything collected
	// since the last sweep, then clears the local buffer.
	const static int RECONCILE_SWEEP_MS = 60000;        // every 60 s

	// -------- Phase 2 (§10.9 M12): session end --------
	// If true, when the game mode ends the mod POSTs /session/end so the
	// sidecar writes career-sheet entries before the process terminates.
	const static bool POST_SESSION_END_ON_GAMEMODE_END = true;

	// -------- Phase 1 (DESIGN.md §8.5): RestContext throughput probe --------
	// Fire N requests at /throughput/echo on boot and log requests/sec.
	const static bool ENABLE_THROUGHPUT_PROBE = false;
	const static int THROUGHPUT_PROBE_REQUESTS = 200;

	// -------- Phase 4 (wire-up): TTS playback --------
	// When true, the TTS playback dispatcher attempts engine-side audio
	// playback. The hook itself is a placeholder until we identify the
	// canonical runtime-audio call for the current Reforger build; until
	// then, even with this flag on, the dispatcher falls through to a hint
	// broadcast naming the audio URL.
	const static bool TTS_INGAME_PLAYBACK_ENABLED = false;

	// -------- Prefab paths --------
	// These are canonical Reforger vanilla paths. If your Reforger build moves
	// any of these (it happens between releases), update here. Resource.Load
	// will log a clear error if the path doesn't resolve.

	// Per-faction rifleman prefab used for approved reinforcement spawns.
	static string RiflemanPrefab(string faction)
	{
		if (faction == "US")
			return "Prefabs/Characters/Factions/US/US_Army/Character_US_Rifleman.et";
		// USSR default.
		return "Prefabs/Characters/Factions/USSR/Soviet_Army/Character_USSR_Rifleman.et";
	}

	// Phase 3 (wire-up) — gunship prefab for CAS dispatch. Reforger's stock
	// inventory of armed rotary is limited; we use the armed UH-1H for US and
	// the Mi-8MT for USSR (the Mi-8MT is a transport with side gunners — a
	// real armed Hind variant lands in a Phase-4 prefab pull). If your
	// Reforger build provides better gunship variants, swap them in here.
	static string GunshipPrefab(string faction)
	{
		if (faction == "US")   return "Prefabs/Vehicles/Helicopters/UH1H/Vehicle_UH1H_armed.et";
		if (faction == "USSR") return "Prefabs/Vehicles/Helicopters/Mi8MT/Vehicle_Mi8MT.et";
		return "";
	}

	// Phase 3 (wire-up) — artillery effect prefab. Reforger ships a generic
	// explosion effect; we use it for direct on-target hits per round.
	const static string ARTILLERY_IMPACT_FX = "Prefabs/Effects/Explosions/E_Mortar.et";
	const static string ARTILLERY_SHELL_PREFAB = "Prefabs/Weapons/Shells/Shell_82mm_HE.et";

	// Phase 3 (wire-up) — engineer task prefabs.
	const static string MINEFIELD_PREFAB = "Prefabs/Items/Mines/Mine_TM62M.et";
	const static string SANDBAG_PREFAB   = "Prefabs/Props/Military/SandbagWall_small.et";

	// Phase 4 (depot / engineer base-extension): prefabs used by the outpost
	// dispatcher to compose each kind of forward construction. These are the
	// canonical Reforger stock paths; if a build moves them, update here.
	const static string OUTPOST_TENT_PREFAB    = "Prefabs/Structures/Military/Tents/USSR_CommandTent.et";
	const static string OUTPOST_FLAGPOLE_PREFAB = "Prefabs/Structures/Military/Flags/Flagpole.et";
	const static string DEPOT_AMMO_CRATE_PREFAB = "Prefabs/Items/Storage/AmmoCrate.et";
	const static string REPAIR_TOOLBOX_PREFAB   = "Prefabs/Items/Storage/Toolbox.et";
	const static string AID_MEDIC_TENT_PREFAB   = "Prefabs/Structures/Military/Tents/USSR_MedicTent.et";
	const static string HELIPAD_SMOKE_PREFAB    = "Prefabs/Effects/Smoke/Green_Smoke.et";

	// Phase 4 — sidecar base URL prefix used for /outposts/:id/* callbacks.
	// Same host as SIDECAR_BASE_URL; lifted into a constant so the outpost
	// dispatcher can build paths without hand-concatenating strings.

	// Per-faction transport-vehicle prefab. Kind ∈ {truck, apc, helo}.
	static string VehiclePrefab(string faction, string kind)
	{
		if (faction == "US")
		{
			if (kind == "truck") return "Prefabs/Vehicles/Wheeled/M923A1/Vehicle_M923A1_transport.et";
			if (kind == "apc")   return "Prefabs/Vehicles/Tracked/M113A3/Vehicle_M113A3.et";
			if (kind == "helo")  return "Prefabs/Vehicles/Helicopters/UH1H/Vehicle_UH1H_unarmed.et";
			return "";
		}
		// USSR default.
		if (kind == "truck") return "Prefabs/Vehicles/Wheeled/Ural4320/Vehicle_Ural4320_transport_open.et";
		if (kind == "apc")   return "Prefabs/Vehicles/Wheeled/BTR70/Vehicle_BTR70.et";
		if (kind == "helo")  return "Prefabs/Vehicles/Helicopters/Mi8MT/Vehicle_Mi8MT.et";
		return "";
	}
}
