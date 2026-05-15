// Phase 3 (wire-up): artillery dispatcher.
//
// `fire_for_effect` queues this. We don't simulate ballistics — for the
// director-show purpose, what matters is rounds arriving on or near the
// target at a believable cadence. We spawn impact effects in a small
// scatter pattern around the target, one per round, spaced ~1.5 s apart.
//
// If your Reforger build has a real artillery battery prefab with a fire-
// mission API, that's the better integration; the explosion-spawn approach
// is a portable best-effort.

class AiBridge_ArtilleryDispatcher
{
	static bool Fire(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		if (!e.spec.target || e.spec.target.Count() < 3)
		{
			Print("[AiBridge] arty.Fire: bad target");
			return false;
		}
		int rounds = e.spec.rounds;
		if (rounds <= 0) return false;
		if (rounds > 50) rounds = 50;        // safety cap

		vector center = Vector(e.spec.target[0], e.spec.target[1], e.spec.target[2]);
		// Stagger each round into the callqueue so they don't all hit
		// simultaneously. 1.4 s between impacts is roughly mortar cadence.
		for (int i = 0; i < rounds; i++)
		{
			GetGame().GetCallqueue().CallLater(SpawnImpact, 1400 * i, false, center, i);
		}
		Print(string.Format("[AiBridge] arty.Fire scheduled %1 rounds on [%2,%3]",
			rounds, center[0], center[2]));
		return true;
	}

	static void SpawnImpact(vector center, int seedIdx)
	{
		// Scatter radius grows with round count to feel like a fire-for-effect
		// rather than a precision strike. Enfusion has no `%` operator, so do
		// the modulo by hand.
		int mod5 = seedIdx - (seedIdx / 5) * 5;
		float spread = 25.0 + mod5 * 5.0;
		float dx = Math.RandomFloat(-spread, spread);
		float dz = Math.RandomFloat(-spread, spread);
		vector impact = Vector(center[0] + dx, center[1], center[2] + dz);

		Resource res = Resource.Load(AiBridge_Config.ARTILLERY_IMPACT_FX);
		if (!res.IsValid())
		{
			Print("[AiBridge] arty.SpawnImpact: failed to load " + AiBridge_Config.ARTILLERY_IMPACT_FX);
			return;
		}
		EntitySpawnParams sp = new EntitySpawnParams();
		sp.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(sp.Transform);
		sp.Transform[3] = impact;
		GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), sp);
	}
}
