// Phase 4 (deeper squad AI control): set_engagement, set_stance, set_formation,
// suppress_position.
//
// Reforger's script-side AI surface is uneven across builds. The reliable
// knobs we can lean on:
//   - AIGroupMovementComponent.SetGroupCharactersWantedMovementType — movement
//     style (WALK / RUN / SPRINT). We already use this in WaypointApplier.
//   - AIWaypoint queueing via Resource.Load on the engine prefab paths.
// The knobs that DON'T have a stable script binding in vanilla 1.6 (which is
// what this build hit during compile):
//   - AICombatComponent / EAIWeaponsState (engagement profile)
//   - EAIGroupFormationType / SCR_AIGroup.SetGroupFormationType (formation)
// So engagement and formation log a clear warning and return false — the
// sidecar's next prompt tells the LLM "didn't take effect" and the rest of the
// chain keeps working. If a later Reforger release surfaces those types (or
// you locate the canonical names via Workbench's symbol search), the real
// implementation slots in here and the callers above don't change.

class AiBridge_PostureApplier
{
	static bool ApplyEngagement(SCR_AIGroup group, string mode)
	{
		if (!group || !Replication.IsServer()) return false;
		// No stable engagement-state binding in this Reforger build. Log so the
		// director can see the verb landed, and return false so the sidecar
		// tells the LLM it didn't take effect this tick.
		Print("[AiBridge] PostureApplier.Engagement: not actuated in this build (mode="
			+ mode + "). Leave hold_fire/weapons_free shaping to engagement bias on " +
			"issue_order until the formation/engagement script binding is wired.");
		return false;
	}

	static bool ApplyStance(SCR_AIGroup group, string stance)
	{
		if (!group || !Replication.IsServer()) return false;
		// Reforger has no group-level stance setter in script. We approximate
		// the LLM's intent via movement style: prone -> walk (slow, careful),
		// crouch -> walk, stand -> run. Crude, but movement style is what the
		// stock AI exposes consistently.
		AIGroupMovementComponent mov = AIGroupMovementComponent.Cast(group.FindComponent(AIGroupMovementComponent));
		if (!mov)
		{
			Print("[AiBridge] PostureApplier.Stance: no AIGroupMovementComponent");
			return false;
		}
		if (stance == "prone")
			mov.SetGroupCharactersWantedMovementType(EMovementType.WALK);
		else if (stance == "crouch")
			mov.SetGroupCharactersWantedMovementType(EMovementType.WALK);
		else if (stance == "stand")
			mov.SetGroupCharactersWantedMovementType(EMovementType.RUN);
		else
		{
			Print("[AiBridge] PostureApplier.Stance: unknown stance " + stance);
			return false;
		}
		Print("[AiBridge] PostureApplier.Stance OK stance=" + stance + " (movement-style fallback)");
		return true;
	}

	static bool ApplyFormation(SCR_AIGroup group, string formation)
	{
		if (!group || !Replication.IsServer()) return false;
		// No stable formation-type enum in this Reforger build. Log and return
		// false; the sidecar will tell the LLM the verb didn't take effect.
		Print("[AiBridge] PostureApplier.Formation: not actuated in this build (formation="
			+ formation + "). Stock AI formation behaviour will be used.");
		return false;
	}

	// Suppress: drop an immediate move waypoint on the target point so the
	// squad orients toward it. Reforger's stock engagement logic does the rest
	// when there is a real target there. Without a weapons-state binding we
	// can't force "fire whether you see something or not", but the orientation
	// alone usually produces visible suppression on whatever's in the lane.
	static bool ApplySuppress(SCR_AIGroup group, vector point, int durationSec)
	{
		if (!group || !Replication.IsServer()) return false;
		AiBridge_WaypointApplier.Apply(group, point, "immediate");
		if (durationSec <= 0) durationSec = 20;
		if (durationSec > 120) durationSec = 120;
		Print(string.Format("[AiBridge] PostureApplier.Suppress %1s toward [%2,%3]",
			durationSec, point[0], point[2]));
		return true;
	}
}
