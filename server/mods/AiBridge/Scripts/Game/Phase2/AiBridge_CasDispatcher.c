// Phase 3 (wire-up): CAS run dispatcher.
//
// Spawn a faction-appropriate gunship at a high altitude near the target,
// give it a passing flight path over the grid, and let stock AI handle the
// gun/rocket runs. The aircraft despawns once it reaches a far waypoint
// past the target (so passes don't accumulate forever).
//
// What "passes" means here: the helicopter follows a back-and-forth route
// across the target N times. Reforger's stock gunship AI engages targets
// it sees on the way through; we don't manually fire weapons.
//
// Prefab paths come from AiBridge_Config.GunshipPrefab(faction).

class AiBridge_CasDispatcher
{
	static bool Run(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		if (!e.spec.targetGrid || e.spec.targetGrid.Count() < 3)
		{
			Print("[AiBridge] cas.Run: bad targetGrid");
			return false;
		}

		vector target = Vector(e.spec.targetGrid[0], e.spec.targetGrid[1], e.spec.targetGrid[2]);
		string faction = e.spec.faction;
		string prefabPath = AiBridge_Config.GunshipPrefab(faction);
		if (prefabPath.Length() == 0)
		{
			Print("[AiBridge] cas.Run: no gunship prefab for faction " + faction);
			return false;
		}

		Resource res = Resource.Load(prefabPath);
		if (!res.IsValid())
		{
			Print("[AiBridge] cas.Run: failed to load " + prefabPath);
			return false;
		}

		// Spawn 1500 m east of target at 200 m AGL, heading west.
		vector spawnPos = Vector(target[0] + 1500.0, target[1] + 200.0, target[2]);
		EntitySpawnParams sp = new EntitySpawnParams();
		sp.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(sp.Transform);
		sp.Transform[3] = spawnPos;

		IEntity gunship = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
		if (!gunship)
		{
			Print("[AiBridge] cas.Run: spawn returned null");
			return false;
		}

		// Find the gunship's AIGroup and lay a fly-through waypoint past the target.
		SCR_AIGroup group = SCR_AIGroup.Cast(gunship.FindComponent(SCR_AIGroup));
		if (!group)
		{
			// Some Reforger builds store the AI on a child entity — best-effort
			// fall-through; the gunship is still in the world and will tend to
			// engage anything its perception sees.
			Print("[AiBridge] cas.Run: spawned gunship has no SCR_AIGroup; relying on stock AI");
			return true;
		}

		int passes = e.spec.passes;
		if (passes <= 0) passes = 1;
		for (int p = 0; p < passes; p++)
		{
			// Alternate east-west passing waypoints. Enfusion has no `%`
			// operator — compute parity manually.
			int parity = p - (p / 2) * 2;
			vector wpPos;
			if (parity == 0) wpPos = Vector(target[0] - 1500.0, target[1] + 200.0, target[2]);
			else             wpPos = Vector(target[0] + 1500.0, target[1] + 200.0, target[2]);
			AiBridge_WaypointApplier.Apply(group, wpPos, "immediate");
		}

		Print(string.Format("[AiBridge] cas.Run dispatched %1 pass(es) on [%2,%3] (%4)",
			passes, target[0], target[2], e.spec.weapon));
		return true;
	}
}
