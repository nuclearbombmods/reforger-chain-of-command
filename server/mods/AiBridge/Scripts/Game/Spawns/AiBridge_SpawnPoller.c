// Polls /spawns/pending and dispatches each approved reinforcement /
// transport via the engine's SpawnEntityPrefab + AIGroup.AddAIEntityToGroup
// pattern.

class AiBridge_SpawnPollerCallback
{
	static void OnSuccess(RestCallback cb)
	{
		string body = cb.GetData();
		if (body.Length() == 0) return;

		AiBridge_JsonPendingResponse resp = new AiBridge_JsonPendingResponse();
		resp.ExpandFromRAW(body);

		int spawnCount = 0;
		if (resp.spawns)
		{
			for (int i = 0; i < resp.spawns.Count(); i++)
			{
				AiBridge_JsonApprovedSpawn s = resp.spawns[i];
				if (!s || s.id.Length() == 0) continue;
				vector originPos = vector.Zero;
				bool haveOrigin = false;
				if (s.originPos && s.originPos.Count() >= 3)
				{
					originPos = Vector(s.originPos[0], s.originPos[1], s.originPos[2]);
					haveOrigin = true;
				}
				AiBridge_SpawnPoller.DispatchSpawn(s.id, s.requestFrom, s.count, haveOrigin, originPos);
				spawnCount++;
			}
		}

		int transportCount = 0;
		if (resp.transports)
		{
			for (int j = 0; j < resp.transports.Count(); j++)
			{
				AiBridge_JsonApprovedTransport t = resp.transports[j];
				if (!t || t.id.Length() == 0) continue;
				vector tOrigin = vector.Zero;
				bool tHaveOrigin = false;
				if (t.originPos && t.originPos.Count() >= 3)
				{
					tOrigin = Vector(t.originPos[0], t.originPos[1], t.originPos[2]);
					tHaveOrigin = true;
				}
				AiBridge_SpawnPoller.DispatchTransport(t.id, t.requestFrom, t.kind, t.units, tHaveOrigin, tOrigin);
				transportCount++;
			}
		}

		if (spawnCount > 0 || transportCount > 0)
			Print(string.Format("[AiBridge] SpawnPoller dispatched spawns=%1 transports=%2",
				spawnCount, transportCount));
	}

	static void OnError(RestCallback cb)
	{
		Print("[AiBridge] SpawnPoller OnError http=" + cb.GetHttpCode());
	}
}

class AiBridge_SpawnPoller
{
	static ref RestCallback s_pollCb;

	static void Start()
	{
		Print(string.Format("[AiBridge] SpawnPoller.Start interval=%1ms", AiBridge_Config.SPAWN_POLL_MS));
		GetGame().GetCallqueue().CallLater(AiBridge_SpawnPoller.Poll, AiBridge_Config.SPAWN_POLL_MS, true);
	}

	static void Poll()
	{
		if (!s_pollCb)
		{
			s_pollCb = new RestCallback();
			s_pollCb.SetOnSuccess(AiBridge_SpawnPollerCallback.OnSuccess);
			s_pollCb.SetOnError(AiBridge_SpawnPollerCallback.OnError);
		}
		AiBridge_RestClient.Get("spawns/pending", s_pollCb);
	}

	// Spawn `count` soldiers near the requesting unit and add them to its
	// AIGroup. SpawnEntityPrefab + AddAIEntityToGroup is the confirmed pattern.
	// Phase 4 (depot): if the sidecar told us an origin position, spawn there
	// instead of on top of the requester. Stock AI will move them toward the
	// rest of the squad as soon as they're added to the group.
	static void DispatchSpawn(string id, string requestFrom, int count, bool haveOrigin, vector originPos)
	{
		Print(string.Format("[AiBridge] DispatchSpawn id=%1 count=%2 for=%3", id, count, requestFrom));

		AiBridge_RestClient.PostEmpty("spawns/" + id + "/in_progress");

		AiBridge_CommanderBinding b = AiBridge_CommanderRegistry.GetById(requestFrom);
		if (!b || !b.group)
		{
			Print("[AiBridge] DispatchSpawn: no group for " + requestFrom + " — marking failed");
			AiBridge_RestClient.Post("spawns/" + id + "/complete", "{\"success\":false}");
			return;
		}

		string prefabPath = AiBridge_Config.RiflemanPrefab(b.faction);
		Resource res = Resource.Load(prefabPath);
		if (!res.IsValid())
		{
			Print("[AiBridge] DispatchSpawn: rifleman prefab not found at '" + prefabPath + "' for faction=" + b.faction);
			AiBridge_RestClient.Post("spawns/" + id + "/complete", "{\"success\":false}");
			return;
		}

		vector spawnPos;
		if (haveOrigin)
			spawnPos = originPos;
		else
			spawnPos = b.group.GetOrigin();
		int spawned = 0;
		for (int i = 0; i < count; i++)
		{
			EntitySpawnParams params = new EntitySpawnParams();
			params.TransformMode = ETransformMode.WORLD;
			Math3D.MatrixIdentity4(params.Transform);
			// Offset each spawn slightly so they don't stack.
			params.Transform[3] = spawnPos + Vector(i * 1.5, 0, 0);

			IEntity soldier = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), params);
			if (soldier)
			{
				b.group.AddAIEntityToGroup(soldier);
				spawned++;
			}
		}

		bool ok = spawned > 0;
		// Enfusion script has no ternary operator — expand the bool with if/else.
		string okStr;
		if (ok) okStr = "true";
		else    okStr = "false";
		string completeBody = "{\"success\":" + okStr + "}";
		AiBridge_RestClient.Post("spawns/" + id + "/complete", completeBody);
		Print(string.Format("[AiBridge] DispatchSpawn id=%1 spawned=%2/%3 success=%4", id, spawned, count, ok));
	}

	// Spawn a vehicle of the requested kind near the requesting commander's
	// group and queue it as a transport asset. The receiving commander will
	// mount/drive via their own LLM tick (`mount_vehicle` then `drive_to`).
	// Phase 4 (depot): if the sidecar told us an origin, spawn the vehicle at
	// that friendly base/outpost — the AI driver will move it toward the
	// requester when given a drive_to. Falls back to requester+25z otherwise.
	static void DispatchTransport(string id, string requestFrom, string kind, int units, bool haveOrigin, vector originPos)
	{
		Print(string.Format("[AiBridge] DispatchTransport id=%1 kind=%2 units=%3 for=%4", id, kind, units, requestFrom));

		AiBridge_RestClient.PostEmpty("spawns/" + id + "/in_progress");

		AiBridge_CommanderBinding b = AiBridge_CommanderRegistry.GetById(requestFrom);
		if (!b || !b.group)
		{
			Print("[AiBridge] DispatchTransport: no group for " + requestFrom + " — marking failed");
			AiBridge_RestClient.Post("spawns/" + id + "/complete", "{\"success\":false}");
			return;
		}

		string prefabPath = AiBridge_Config.VehiclePrefab(b.faction, kind);
		if (prefabPath.Length() == 0)
		{
			Print("[AiBridge] DispatchTransport: unknown kind '" + kind + "' for faction=" + b.faction);
			AiBridge_RestClient.Post("spawns/" + id + "/complete", "{\"success\":false}");
			return;
		}
		Resource res = Resource.Load(prefabPath);
		if (!res.IsValid())
		{
			Print("[AiBridge] DispatchTransport: vehicle prefab not found at '" + prefabPath + "' kind=" + kind + " faction=" + b.faction);
			AiBridge_RestClient.Post("spawns/" + id + "/complete", "{\"success\":false}");
			return;
		}

		vector spawnAt;
		if (haveOrigin)
			spawnAt = originPos;
		else
			spawnAt = b.group.GetOrigin() + Vector(0, 0, 25);
		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(params.Transform);
		params.Transform[3] = spawnAt;

		IEntity veh = GetGame().SpawnEntityPrefab(res, GetGame().GetWorld(), params);
		bool ok = (veh != null);

		// Enfusion has no ternary — see DispatchSpawn above.
		string okStr;
		if (ok) okStr = "true";
		else    okStr = "false";
		string completeBody = "{\"success\":" + okStr + "}";
		AiBridge_RestClient.Post("spawns/" + id + "/complete", completeBody);
		Print(string.Format("[AiBridge] DispatchTransport id=%1 kind=%2 success=%3", id, kind, ok));
	}
}
