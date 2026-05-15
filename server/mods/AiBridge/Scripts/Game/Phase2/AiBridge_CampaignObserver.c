// Phase 3 (wire-up): campaign-state observer.
//
// Three sweeps drive the sidecar's /campaign/* surface:
//
//   1. Territory: walk Conflict mode's capture points (SCR_BaseCaptureArea or
//      SCR_BasesManager depending on the build) and POST owner changes.
//   2. Attrition: track AIGroup strength deltas per registered commander and
//      POST casualty deltas to /campaign/attrition/casualty.
//   3. Supply: tracked optimistically. Without a clean gameplay event for
//      ammo/fuel consumption we just decrement supply periodically by a
//      heuristic rate. A future patch hooks RplComponent on ammo crates.
//
// Sweep runs every CAMPAIGN_SWEEP_MS (30 s by default). Diff against the
// previous snapshot is what we POST — the sidecar already idempotently
// updates its own state on the receiving end.

class AiBridge_TerritorySnapshot
{
	string pointId;
	string name;
	string owner;
	// Phase 4 (depot/logistics): cache the world position we last reported so
	// we only re-POST when something material changed.
	vector pos;
}

class AiBridge_AttritionSnapshot
{
	string commanderId;
	int strengthAtLastSweep;
}

class AiBridge_CampaignObserver
{
	static ref map<string, ref AiBridge_TerritorySnapshot> s_lastTerritories = new map<string, ref AiBridge_TerritorySnapshot>();
	static ref map<string, ref AiBridge_AttritionSnapshot> s_lastAttrition = new map<string, ref AiBridge_AttritionSnapshot>();
	static bool s_running = false;

	static void Start()
	{
		if (s_running) return;
		s_running = true;
		GetGame().GetCallqueue().CallLater(Sweep, AiBridge_Config.CAMPAIGN_SWEEP_MS, true);
		Print("[AiBridge] CampaignObserver started");
	}

	static void Sweep()
	{
		SweepTerritories();
		SweepAttrition();
	}

	// ----------------- Territory -----------------
	//
	// Reforger 1.6 surfaces Conflict-mode bases through SCR_MilitaryBaseSystem
	// (NOT SCR_BaseManagerComponent — that's the wiki's older name). The
	// system is a world singleton; GetBases() drains all registered bases
	// into a caller-provided array, and each SCR_MilitaryBaseComponent exposes
	// GetCallsign(), GetFaction(), GetOwner() for the canonical id.
	// Note: `base` is a reserved word in Enfusion (refers to the superclass)
	// and `name` collides with the inherited Managed.name property when used
	// as an unqualified identifier — both have caused parser errors. We use
	// `baseComp` / `baseName` for locals and parameters.
	static void SweepTerritories()
	{
		SCR_MilitaryBaseSystem sys = SCR_MilitaryBaseSystem.GetInstance();
		if (!sys) return;

		array<SCR_MilitaryBaseComponent> bases = new array<SCR_MilitaryBaseComponent>();
		sys.GetBases(bases);
		for (int i = 0; i < bases.Count(); i++)
		{
			SCR_MilitaryBaseComponent baseComp = bases[i];
			if (!baseComp) continue;
			IEntity owner = baseComp.GetOwner();
			if (!owner) continue;

			string pointId = owner.GetID().ToString();
			// GetCallsign() returns an int (the callsign index); we want the
			// display string. GetCallsignDisplayNameOnly returns
			// LocalizedString — a typedef of string, so the assignment works.
			string baseName = baseComp.GetCallsignDisplayNameOnly();
			if (baseName.Length() == 0) baseName = "Base-" + pointId;

			Faction f = baseComp.GetFaction(false);
			string ownerKey = "";
			if (f) ownerKey = f.GetFactionKey();

			// Phase 4 (depot): include world position so the sidecar can range-
			// gate spawn approvals against the requester's location.
			vector pos = owner.GetOrigin();

			AiBridge_TerritorySnapshot prev = s_lastTerritories.Get(pointId);
			if (!prev || prev.owner != ownerKey || prev.name != baseName)
			{
				PostTerritoryChange(pointId, baseName, ownerKey, pos);
				AiBridge_TerritorySnapshot snap = new AiBridge_TerritorySnapshot();
				snap.pointId = pointId;
				snap.name = baseName;
				snap.owner = ownerKey;
				snap.pos = pos;
				s_lastTerritories.Set(pointId, snap);
			}
		}
	}

	static void PostTerritoryChange(string pointId, string baseName, string owner, vector pos)
	{
		string body = string.Format(
			"{\"pointId\":\"%1\",\"name\":\"%2\",\"owner\":\"%3\",\"position\":[%4,%5,%6]}",
			AiBridge_JsonUtil.Escape(pointId),
			AiBridge_JsonUtil.Escape(baseName),
			AiBridge_JsonUtil.Escape(owner),
			pos[0], pos[1], pos[2]
		);
		AiBridge_RestClient.Post("campaign/territories", body);
		Print(string.Format("[AiBridge] campaign.territory %1 -> %2 (%3) @ [%4,%5,%6]",
			pointId, owner, baseName, pos[0], pos[1], pos[2]));
	}

	// ----------------- Attrition -----------------
	static void SweepAttrition()
	{
		array<ref AiBridge_CommanderBinding> all = AiBridge_CommanderRegistry.All();
		for (int i = 0; i < all.Count(); i++)
		{
			AiBridge_CommanderBinding b = all[i];
			if (!b || !b.group) continue;
			int strength = b.group.GetAgentsCount();

			AiBridge_AttritionSnapshot prev = s_lastAttrition.Get(b.commanderId);
			if (!prev)
			{
				// First sight — record initial strength on the sidecar so it
				// has a baseline to compare to.
				AiBridge_AttritionSnapshot snap = new AiBridge_AttritionSnapshot();
				snap.commanderId = b.commanderId;
				snap.strengthAtLastSweep = strength;
				s_lastAttrition.Set(b.commanderId, snap);
				PostAttritionInit(b.commanderId, strength);
				continue;
			}
			int delta = prev.strengthAtLastSweep - strength;
			if (delta > 0)
			{
				PostAttritionCasualty(b.commanderId, "killed", delta);
				prev.strengthAtLastSweep = strength;
			}
			else if (delta < 0)
			{
				PostAttritionReplenish(b.commanderId, -delta);
				prev.strengthAtLastSweep = strength;
			}
		}
	}

	static void PostAttritionInit(string commanderId, int strength)
	{
		string body = string.Format("{\"commanderId\":\"%1\",\"startStrength\":%2}", commanderId, strength);
		AiBridge_RestClient.Post("campaign/attrition/init", body);
	}

	static void PostAttritionCasualty(string commanderId, string kind, int count)
	{
		string body = string.Format(
			"{\"commanderId\":\"%1\",\"kind\":\"%2\",\"count\":%3}",
			commanderId, kind, count
		);
		AiBridge_RestClient.Post("campaign/attrition/casualty", body);
		Print(string.Format("[AiBridge] campaign.casualty %1: %2 %3", commanderId, count, kind));
	}

	static void PostAttritionReplenish(string commanderId, int count)
	{
		string body = string.Format("{\"commanderId\":\"%1\",\"count\":%2}", commanderId, count);
		AiBridge_RestClient.Post("campaign/attrition/replenish", body);
		Print(string.Format("[AiBridge] campaign.replenish %1: +%2", commanderId, count));
	}
}
