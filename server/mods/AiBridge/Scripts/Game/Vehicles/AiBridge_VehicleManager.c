// Vehicle integration. Squad leaders can mount nearby vehicles and drive
// them. Implementation uses the engine's AIWaypoint_GetIn / GetInNearest
// for mounting, followed by AIWaypoint_Move for the actual drive.

class AiBridge_VehicleManager
{
	const static string GETIN_NEAREST_PREFAB = "Prefabs/AI/Waypoints/AIWaypoint_GetInNearest.et";
	const static string GETIN_PREFAB         = "Prefabs/AI/Waypoints/AIWaypoint_GetIn.et";
	const static string MOVE_PREFAB          = "Prefabs/AI/Waypoints/AIWaypoint_Move.et";

	// Mount the nearest vehicle within radius of the group's position.
	// `vehicleId` is the sidecar-known id; for M1 we use it as a hint but the
	// "nearest" waypoint actually selects whatever's closest. M3 adds a real
	// vehicle registry so the LLM can address a specific vehicle.
	static void ApplyMount(SCR_AIGroup group, string vehicleId, string role)
	{
		if (!group) return;
		if (!Replication.IsServer()) return;

		Resource res = Resource.Load(GETIN_NEAREST_PREFAB);
		if (!res.IsValid())
		{
			Print("[AiBridge] VehicleManager.ApplyMount: failed to load " + GETIN_NEAREST_PREFAB);
			return;
		}

		vector pos = group.GetOrigin();
		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(params.Transform);
		params.Transform[3] = pos;

		IEntity wpEnt = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), params);
		AIWaypoint wp = AIWaypoint.Cast(wpEnt);
		if (!wp)
		{
			Print("[AiBridge] VehicleManager.ApplyMount: spawn cast failed");
			return;
		}

		group.AddWaypoint(wp);
		Print(string.Format("[AiBridge] VehicleManager.ApplyMount queued GetInNearest at %1,%2,%3 role=%4",
			pos[0], pos[1], pos[2], role));
	}

	// Drive the group's currently-mounted vehicle to a point.
	// We queue a Move waypoint; if the group is in a vehicle, the AI driver
	// will execute it as a vehicle move.
	static void ApplyDriveTo(SCR_AIGroup group, vector point, string urgency)
	{
		if (!group) return;
		if (!Replication.IsServer()) return;

		Resource res = Resource.Load(MOVE_PREFAB);
		if (!res.IsValid())
		{
			Print("[AiBridge] VehicleManager.ApplyDriveTo: failed to load " + MOVE_PREFAB);
			return;
		}

		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(params.Transform);
		params.Transform[3] = point;

		IEntity wpEnt = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), params);
		AIWaypoint wp = AIWaypoint.Cast(wpEnt);
		if (!wp) return;

		wp.SetCompletionRadius(10.0);
		group.AddWaypoint(wp);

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

		Print(string.Format("[AiBridge] VehicleManager.ApplyDriveTo to=%1,%2,%3 urgency=%4",
			point[0], point[1], point[2], urgency));
	}
}
