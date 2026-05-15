// Mapping between sidecar commander ids ("vasiliev", "ivanov", ...) and
// in-game entities. Squad leaders are bound to an SCR_AIGroup; higher-rank
// commanders (company / battalion / base) have null group references — they
// exist only in the sidecar's chain orchestration.
//
// Populated at scenario start by AiBridge_ScenarioBootstrap; updated by
// AiBridge_PromotionHandler when a commander dies and a successor is
// promoted (id stays stable, only the bound entity changes if applicable).

class AiBridge_CommanderBinding
{
	string commanderId;
	string rank;
	string faction;
	SCR_AIGroup group;

	void AiBridge_CommanderBinding(string id, string rk, string fac, SCR_AIGroup g)
	{
		commanderId = id;
		rank = rk;
		faction = fac;
		group = g;
	}
}

class AiBridge_CommanderRegistry
{
	static ref array<ref AiBridge_CommanderBinding> s_bindings = new array<ref AiBridge_CommanderBinding>();

	static void Register(string commanderId, string rank, string faction, SCR_AIGroup group)
	{
		for (int i = 0; i < s_bindings.Count(); i++)
		{
			if (s_bindings[i].commanderId == commanderId)
			{
				s_bindings[i].rank = rank;
				s_bindings[i].faction = faction;
				s_bindings[i].group = group;
				Print("[AiBridge] Registry replaced binding for " + commanderId);
				return;
			}
		}
		s_bindings.Insert(new AiBridge_CommanderBinding(commanderId, rank, faction, group));
		Print("[AiBridge] Registry bound " + commanderId + " rank=" + rank + " faction=" + faction);
	}

	static AiBridge_CommanderBinding GetById(string commanderId)
	{
		for (int i = 0; i < s_bindings.Count(); i++)
		{
			if (s_bindings[i].commanderId == commanderId)
				return s_bindings[i];
		}
		return null;
	}

	static string GetIdForGroup(SCR_AIGroup g)
	{
		if (!g) return "";
		for (int i = 0; i < s_bindings.Count(); i++)
		{
			if (s_bindings[i].group == g)
				return s_bindings[i].commanderId;
		}
		return "";
	}

	static array<ref AiBridge_CommanderBinding> All()
	{
		return s_bindings;
	}

	static void RebindGroup(string commanderId, SCR_AIGroup newGroup)
	{
		AiBridge_CommanderBinding b = GetById(commanderId);
		if (b)
		{
			b.group = newGroup;
			Print("[AiBridge] Registry rebound group for " + commanderId);
		}
	}

	static void Unregister(string commanderId)
	{
		for (int i = s_bindings.Count() - 1; i >= 0; i--)
		{
			if (s_bindings[i].commanderId == commanderId)
			{
				s_bindings.Remove(i);
				Print("[AiBridge] Registry unbound " + commanderId);
			}
		}
	}
}
