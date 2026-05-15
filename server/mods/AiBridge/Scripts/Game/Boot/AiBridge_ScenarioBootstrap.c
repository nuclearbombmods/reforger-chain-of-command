// Server-side scenario bootstrap. On OnGameStart:
//  1. POST /scenario/load/<id> so the sidecar loads commanders + map.
//  2. Discover AIGroups in the world and register each against a commander id.
//  3. Instantiate per-binding AiBridge_SquadController and start its tick loop.
//
// Group discovery uses SCR_GroupsManagerComponent (confirmed via BI wiki +
// Reforger samples). For Conflict mode this is the faction-keyed accessor.

class AiBridge_ScenarioBootstrapCallback
{
	static void OnSuccess(RestCallback cb)
	{
		Print("[AiBridge] scenario load OK");
		GetGame().GetCallqueue().CallLater(AiBridge_ScenarioBootstrap.DiscoverAndBind, 3000, false);
	}

	static void OnError(RestCallback cb)
	{
		Print("[AiBridge] scenario load FAILED — sidecar unreachable? retry in 5s");
		GetGame().GetCallqueue().CallLater(AiBridge_ScenarioBootstrap.Run, 5000, false);
	}
}

class AiBridge_ScenarioBootstrap
{
	static ref RestCallback s_loadCb;
	static bool s_bindingComplete = false;

	// Squad-lead commander ids we expect to bind, in priority order. The
	// scenario JSON enumerates them; this array is a duplicated whitelist the
	// mod side uses to pick which discovered groups get a controller.
	// Update when scaling the scenario beyond Push.
	static const int EXPECTED_SQUAD_LEAD_COUNT = 16;
	static const string EXPECTED_SQUAD_LEAD_IDS[EXPECTED_SQUAD_LEAD_COUNT] = {
		"vasiliev", "smirnov", "andreyev", "mikhailov",
		"kozlov", "morozov", "novikov", "yegoryev",
		"lebedev", "fedorov", "sokov", "volkov",
		"bryant", "russell", "murphy", "sanders"
	};

	static void Run()
	{
		string path = "scenario/load/" + AiBridge_Config.SCENARIO_ID;
		Print("[AiBridge] Bootstrap.Run -> POST " + path);
		if (!s_loadCb)
		{
			s_loadCb = new RestCallback();
			s_loadCb.SetOnSuccess(AiBridge_ScenarioBootstrapCallback.OnSuccess);
			s_loadCb.SetOnError(AiBridge_ScenarioBootstrapCallback.OnError);
		}
		AiBridge_RestClient.PostEmptyWithCb(path, s_loadCb);
	}

	static void DiscoverAndBind()
	{
		if (s_bindingComplete) return;

		array<SCR_AIGroup> groups = new array<SCR_AIGroup>();
		FindAllAIGroups(groups);

		Print(string.Format("[AiBridge] DiscoverAndBind found %1 AIGroups", groups.Count()));

		int boundCount = 0;
		int expected = EXPECTED_SQUAD_LEAD_COUNT;

		for (int i = 0; i < groups.Count() && i < expected; i++)
		{
			string commanderId = EXPECTED_SQUAD_LEAD_IDS[i];
			AiBridge_CommanderRegistry.Register(
				commanderId, "squad_lead", AiBridge_Config.DEFAULT_FACTION, groups[i]
			);
			AiBridge_SquadController c = new AiBridge_SquadController(
				commanderId, groups[i], AiBridge_Config.SQUAD_TICK_MS
			);
			c.Start();
			boundCount++;
		}

		Print(string.Format("[AiBridge] DiscoverAndBind bound %1 / expected %2", boundCount, expected));

		if (boundCount < expected)
		{
			Print("[AiBridge] retrying discovery in 3s");
			GetGame().GetCallqueue().CallLater(AiBridge_ScenarioBootstrap.DiscoverAndBind, 3000, false);
		}
		else
		{
			s_bindingComplete = true;
		}
	}

	// Enumerate AIGroups in the world. Confirmed pattern via SCR_GroupsManager.
	static void FindAllAIGroups(notnull array<SCR_AIGroup> outGroups)
	{
		SCR_GroupsManagerComponent gm = SCR_GroupsManagerComponent.GetInstance();
		if (!gm)
		{
			Print("[AiBridge] FindAllAIGroups: SCR_GroupsManagerComponent.GetInstance() returned null");
			return;
		}

		// Current API: GetPlayableGroupsByFaction takes a Faction object and
		// returns the array directly. Resolve the Faction by key string first.
		FactionManager fm = GetGame().GetFactionManager();
		array<SCR_AIGroup> raw;
		if (fm)
		{
			Faction fac = fm.GetFactionByKey(AiBridge_Config.DEFAULT_FACTION);
			if (fac)
				raw = gm.GetPlayableGroupsByFaction(fac);
		}

		// Fallback: if faction lookup failed or returned nothing, pull every
		// playable group across all factions and let downstream code filter.
		if (!raw || raw.Count() == 0)
		{
			raw = new array<SCR_AIGroup>();
			gm.GetAllPlayableGroups(raw);
		}

		foreach (SCR_AIGroup g : raw)
		{
			if (g) outGroups.Insert(g);
		}

		Print(string.Format("[AiBridge] FindAllAIGroups: %1 groups via SCR_GroupsManagerComponent", outGroups.Count()));
	}
}
