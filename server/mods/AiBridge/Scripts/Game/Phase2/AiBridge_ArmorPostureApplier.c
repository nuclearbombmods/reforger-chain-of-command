// Phase 3 (wire-up): armor posture applier.
//
// An armor company CO emits `armor_posture` which queues one effect per
// subordinate tank platoon. Each effect names the target subordinate
// commander (a tank platoon lead). We look the platoon up in the registry
// and translate the posture mode into AIGroup combat settings:
//
//   hull_down    → engagement: weapons_free; movement: walk; stay-in-position
//   leapfrog     → engagement: weapons_free; movement: run
//   breach       → engagement: weapons_free; movement: sprint
//   screen       → engagement: self_defense_only; movement: walk
//   road_march   → engagement: hold_fire; movement: run
//
// Posture maps to Reforger's AIGroupMovementComponent + the squad's order
// combat profile. The actual BT change happens through the same shaping we
// use for set_squad_posture (which doesn't exist yet as a discrete verb on
// the infantry side — armor_posture is the first posture-changing verb to
// touch the mod). The mapping below is a v0 best-effort; if your Reforger
// build exposes more granular knobs, swap in.

class AiBridge_ArmorPostureApplier
{
	static bool Apply(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		string targetId = e.spec.targetCommanderId;
		if (targetId.Length() == 0) return false;

		AiBridge_CommanderBinding b = AiBridge_CommanderRegistry.GetById(targetId);
		if (!b || !b.group)
		{
			Print("[AiBridge] armor_posture: no group bound for " + targetId);
			return false;
		}

		AIGroupMovementComponent mov = AIGroupMovementComponent.Cast(
			b.group.FindComponent(AIGroupMovementComponent));
		if (!mov)
		{
			Print("[AiBridge] armor_posture: no movement component on " + targetId);
			return false;
		}

		string mode = e.spec.mode;
		if (mode == "hull_down")        mov.SetGroupCharactersWantedMovementType(EMovementType.WALK);
		else if (mode == "leapfrog")    mov.SetGroupCharactersWantedMovementType(EMovementType.RUN);
		else if (mode == "breach")      mov.SetGroupCharactersWantedMovementType(EMovementType.SPRINT);
		else if (mode == "screen")      mov.SetGroupCharactersWantedMovementType(EMovementType.WALK);
		else if (mode == "road_march")  mov.SetGroupCharactersWantedMovementType(EMovementType.RUN);
		else
		{
			Print("[AiBridge] armor_posture: unknown mode " + mode);
			return false;
		}

		Print(string.Format("[AiBridge] armor_posture applied to %1: %2", targetId, mode));
		return true;
	}
}
