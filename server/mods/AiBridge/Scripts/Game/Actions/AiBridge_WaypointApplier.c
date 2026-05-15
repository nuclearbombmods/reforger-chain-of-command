// Translate `set_squad_waypoint` into a real AIWaypoint on the SCR_AIGroup.
// Engine ships these waypoint prefabs (confirmed via Reforger samples):
//   Prefabs/AI/Waypoints/AIWaypoint_Move.et
//   Prefabs/AI/Waypoints/AIWaypoint_Patrol.et
//   Prefabs/AI/Waypoints/AIWaypoint_GetIn.et
//   Prefabs/AI/Waypoints/AIWaypoint_GetInNearest.et

class AiBridge_WaypointApplier
{
	// Vanilla move-waypoint prefab path. If Workbench resolves a different
	// GUID, swap this for the GUID form.
	const static string MOVE_WAYPOINT_PREFAB = "Prefabs/AI/Waypoints/AIWaypoint_Move.et";

	static void Apply(SCR_AIGroup group, vector point, string urgency)
	{
		if (!group)
		{
			Print("[AiBridge] WaypointApplier.Apply: null group");
			return;
		}
		if (!Replication.IsServer())
		{
			Print("[AiBridge] WaypointApplier.Apply: skipping (not server authority)");
			return;
		}

		Resource res = Resource.Load(MOVE_WAYPOINT_PREFAB);
		if (!res.IsValid())
		{
			Print("[AiBridge] WaypointApplier.Apply: failed to load " + MOVE_WAYPOINT_PREFAB);
			return;
		}

		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(params.Transform);
		params.Transform[3] = point;

		IEntity wpEnt = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), params);
		AIWaypoint wp = AIWaypoint.Cast(wpEnt);
		if (!wp)
		{
			Print("[AiBridge] WaypointApplier.Apply: spawned entity not an AIWaypoint");
			return;
		}

		wp.SetCompletionRadius(5.0);
		group.AddWaypoint(wp);

		// Movement urgency. Lives on AIGroupMovementComponent in current API
		// (engine moved this off SCR_AIGroup directly).
		AIGroupMovementComponent movComp = AIGroupMovementComponent.Cast(
			group.FindComponent(AIGroupMovementComponent));
		if (movComp)
		{
			if (urgency == "immediate")
				movComp.SetGroupCharactersWantedMovementType(EMovementType.SPRINT);
			else if (urgency == "priority")
				movComp.SetGroupCharactersWantedMovementType(EMovementType.RUN);
			else
				movComp.SetGroupCharactersWantedMovementType(EMovementType.WALK);
		}

		Print(string.Format("[AiBridge] WaypointApplier.Apply OK -> [%1,%2,%3] urgency=%4",
			point[0], point[1], point[2], urgency));
	}

	static void GotoPoint(SCR_AIGroup group, vector point)
	{
		Apply(group, point, "routine");
	}
}
