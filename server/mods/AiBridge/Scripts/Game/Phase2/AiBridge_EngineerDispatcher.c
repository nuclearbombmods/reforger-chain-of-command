// Phase 3 (wire-up): engineer task dispatcher.
//
// Maps engineer_task.kind → in-world effect:
//   minefield        → spawn a 3x3 grid of mines around the location
//   fortify          → spawn sandbag walls in a ring around the location
//   demolition       → spawn an explosion at the location (after ETA delay)
//   breach_obstacle  → same as demolition; conceptual difference only
//   bridge           → no native bridge entity in stock Reforger; we log
//                      and acknowledge so the chain narrative moves forward
//
// All effects spawn server-side and replicate. ETA is honoured by delaying
// the spawn through the callqueue.

class AiBridge_EngineerDispatcher
{
	static bool Apply(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		if (!e.spec.location || e.spec.location.Count() < 3) return false;

		vector loc = Vector(e.spec.location[0], e.spec.location[1], e.spec.location[2]);
		string kind = e.spec.kind;
		int delayMs = ParseEtaToMs(e.spec.eta);

		if (kind == "minefield")
		{
			GetGame().GetCallqueue().CallLater(SpawnMinefield, delayMs, false, loc);
			return true;
		}
		if (kind == "fortify")
		{
			GetGame().GetCallqueue().CallLater(SpawnFortification, delayMs, false, loc);
			return true;
		}
		if (kind == "demolition" || kind == "breach_obstacle")
		{
			GetGame().GetCallqueue().CallLater(SpawnDemolition, delayMs, false, loc);
			return true;
		}
		if (kind == "bridge")
		{
			// No stock bridge entity; narrative-only acknowledgement.
			Print(string.Format("[AiBridge] engineer.bridge: acknowledged at [%1,%2] (no entity)", loc[0], loc[2]));
			return true;
		}
		Print("[AiBridge] engineer.Apply: unknown kind " + kind);
		return false;
	}

	static void SpawnMinefield(vector center)
	{
		Resource res = Resource.Load(AiBridge_Config.MINEFIELD_PREFAB);
		if (!res.IsValid()) { Print("[AiBridge] engineer: minefield prefab failed to load"); return; }
		for (int x = -1; x <= 1; x++)
		{
			for (int z = -1; z <= 1; z++)
			{
				vector p = Vector(center[0] + x * 5.0, center[1], center[2] + z * 5.0);
				EntitySpawnParams sp = new EntitySpawnParams();
				sp.TransformMode = ETransformMode.WORLD;
				Math3D.MatrixIdentity4(sp.Transform);
				sp.Transform[3] = p;
				GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
			}
		}
		Print(string.Format("[AiBridge] engineer.minefield placed 9 mines around [%1,%2]", center[0], center[2]));
	}

	static void SpawnFortification(vector center)
	{
		Resource res = Resource.Load(AiBridge_Config.SANDBAG_PREFAB);
		if (!res.IsValid()) { Print("[AiBridge] engineer: sandbag prefab failed to load"); return; }
		// Five sandbag walls in a rough ring; cheap fortification. Enfusion
		// has no C-style fixed-array literal — compute the angle per iteration.
		// Step is 2*PI/5 ≈ 1.2566 radians (~72°).
		float step = 1.2566;
		float r = 4.0;
		for (int i = 0; i < 5; i++)
		{
			float a = i * step;
			vector p = Vector(center[0] + Math.Cos(a) * r, center[1], center[2] + Math.Sin(a) * r);
			EntitySpawnParams sp = new EntitySpawnParams();
			sp.TransformMode = ETransformMode.WORLD;
			Math3D.MatrixIdentity4(sp.Transform);
			sp.Transform[3] = p;
			GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
		}
		Print(string.Format("[AiBridge] engineer.fortify placed sandbags around [%1,%2]", center[0], center[2]));
	}

	static void SpawnDemolition(vector loc)
	{
		Resource res = Resource.Load(AiBridge_Config.ARTILLERY_IMPACT_FX);
		if (!res.IsValid()) { Print("[AiBridge] engineer: explosion fx failed to load"); return; }
		EntitySpawnParams sp = new EntitySpawnParams();
		sp.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(sp.Transform);
		sp.Transform[3] = loc;
		GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
		Print(string.Format("[AiBridge] engineer.demolition blew [%1,%2]", loc[0], loc[2]));
	}

	// Very loose ETA parser. "+5min" / "+30s" / numeric grid time formats end up
	// translated into a milliseconds delay. Anything we can't parse becomes 0.
	static int ParseEtaToMs(string eta)
	{
		if (eta.Length() == 0) return 0;
		if (eta.IndexOf("+") == 0)
		{
			string rest = eta.Substring(1, eta.Length() - 1);
			if (rest.IndexOf("min") >= 0)
			{
				string num = rest.Substring(0, rest.IndexOf("min"));
				return num.ToInt() * 60 * 1000;
			}
			if (rest.IndexOf("s") >= 0)
			{
				string num2 = rest.Substring(0, rest.IndexOf("s"));
				return num2.ToInt() * 1000;
			}
			if (rest.IndexOf("hr") >= 0)
			{
				string num3 = rest.Substring(0, rest.IndexOf("hr"));
				return num3.ToInt() * 60 * 60 * 1000;
			}
		}
		return 0;
	}
}
