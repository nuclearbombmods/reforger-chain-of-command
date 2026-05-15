// Phase 4 (depot/logistics): engineer-built outposts.
//
// The sidecar enqueues an `outpost_build` effect with kind in
//   { outpost | field_depot | repair_point | aid_station | helipad }
// and a `completeAt` epoch-ms. We immediately spawn a "ground-breaking" marker
// (a flag) so the construction is visible to the director, then schedule the
// full composition to drop at completeAt. When the composition lands we POST
// /outposts/:id/active so the sidecar can start treating it as a valid spawn
// origin for reinforcements and transports.
//
// Compositions are deliberately small — we want the structure to read on the
// minimap, not to be a full BI base. Stock Reforger prefabs are used so this
// works on any vanilla Conflict server.

class AiBridge_OutpostDispatcher
{
	static bool Apply(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		if (!e.spec.location || e.spec.location.Count() < 3) return false;
		if (e.spec.outpostId.Length() == 0) return false;

		vector loc = Vector(e.spec.location[0], e.spec.location[1], e.spec.location[2]);
		string kind = e.spec.kind;
		string outpostId = e.spec.outpostId;
		string outpostName = e.spec.name;

		// Immediate ground-break marker so the director sees the construction
		// site from the moment the verb fires.
		Resource flag = Resource.Load(AiBridge_Config.OUTPOST_FLAGPOLE_PREFAB);
		if (flag.IsValid())
		{
			EntitySpawnParams sp = new EntitySpawnParams();
			sp.TransformMode = ETransformMode.WORLD;
			Math3D.MatrixIdentity4(sp.Transform);
			sp.Transform[3] = loc;
			GetGame().SpawnEntityPrefab(flag, GetGame().GetWorld(), sp);
		}
		else
		{
			Print("[AiBridge] outpost.Apply: flagpole prefab failed to load (non-fatal)");
		}

		// Schedule the rest of the composition for completeAt. completeAt is
		// epoch-ms; convert to a relative delay. CallLater treats negative
		// delays as immediate, which is what we want when the build timer has
		// already elapsed by the time the effect lands.
		float completeAtMs = e.spec.completeAt;
		int delayMs = (int)(completeAtMs - GetEpochMsNow());
		if (delayMs < 0) delayMs = 0;

		GetGame().GetCallqueue().CallLater(FinishOutpost, delayMs, false, loc, kind, outpostId, outpostName);
		Print(string.Format(
			"[AiBridge] outpost.Apply scheduled %1 (id=%2) at [%3,%4] in %5ms",
			kind, outpostId, loc[0], loc[2], delayMs
		));
		return true;
	}

	static void FinishOutpost(vector loc, string kind, string outpostId, string outpostName)
	{
		// Spawn the kind-specific composition. Each kind is a tiny cluster of
		// stock prefabs around the marker.
		if (kind == "outpost")
		{
			SpawnComposition(loc, AiBridge_Config.OUTPOST_TENT_PREFAB, 1, 0);
			SpawnComposition(loc, AiBridge_Config.SANDBAG_PREFAB, 6, 6.0);
		}
		else if (kind == "field_depot")
		{
			SpawnComposition(loc, AiBridge_Config.DEPOT_AMMO_CRATE_PREFAB, 8, 3.0);
			SpawnComposition(loc, AiBridge_Config.SANDBAG_PREFAB, 4, 5.0);
		}
		else if (kind == "repair_point")
		{
			SpawnComposition(loc, AiBridge_Config.REPAIR_TOOLBOX_PREFAB, 3, 2.5);
			SpawnComposition(loc, AiBridge_Config.SANDBAG_PREFAB, 4, 5.0);
		}
		else if (kind == "aid_station")
		{
			SpawnComposition(loc, AiBridge_Config.AID_MEDIC_TENT_PREFAB, 1, 0);
			SpawnComposition(loc, AiBridge_Config.SANDBAG_PREFAB, 4, 5.0);
		}
		else if (kind == "helipad")
		{
			SpawnComposition(loc, AiBridge_Config.HELIPAD_SMOKE_PREFAB, 1, 0);
		}
		else
		{
			Print("[AiBridge] outpost.FinishOutpost: unknown kind " + kind);
		}

		// Tell the sidecar this outpost is now active so future approvals can
		// use it as a friendly origin.
		AiBridge_RestClient.PostEmpty("outposts/" + outpostId + "/active");
		Print(string.Format("[AiBridge] outpost.FinishOutpost %1 '%2' active at [%3,%4]",
			kind, outpostName, loc[0], loc[2]));
	}

	// Place N copies of a prefab in a ring around `center`. `radius` of 0 just
	// puts a single copy at the center regardless of `count`.
	static void SpawnComposition(vector center, string prefabPath, int count, float radius)
	{
		Resource res = Resource.Load(prefabPath);
		if (!res.IsValid())
		{
			Print("[AiBridge] outpost.SpawnComposition: prefab failed to load: " + prefabPath);
			return;
		}
		if (count <= 0) return;
		if (radius <= 0.0)
		{
			SpawnAt(res, center);
			return;
		}
		// Even angular spacing, no `%` operator in Enfusion — divide rather than mod.
		float step = (2.0 * 3.14159) / count;
		for (int i = 0; i < count; i++)
		{
			float a = i * step;
			vector p = Vector(center[0] + Math.Cos(a) * radius, center[1], center[2] + Math.Sin(a) * radius);
			SpawnAt(res, p);
		}
	}

	static void SpawnAt(Resource res, vector p)
	{
		EntitySpawnParams sp = new EntitySpawnParams();
		sp.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(sp.Transform);
		sp.Transform[3] = p;
		GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
	}

	// Approximate epoch-ms. Enfusion has no Date.now() — use System.GetUnixTime
	// when available; fall back to the game's monotonic clock multiplied to ms.
	// The fallback drifts from real epoch but the sidecar uses completeAt only
	// to compute a relative delay, so as long as both sides use the same clock
	// the delay is correct. To keep them aligned, prefer the system epoch.
	static float GetEpochMsNow()
	{
		// System.GetUnixTime returns seconds since 1970. Multiply for ms.
		int now = System.GetUnixTime();
		return (float)now * 1000.0;
	}
}
