// Per-commander tick controller. Instantiated once per squad-lead binding by
// AiBridge_ScenarioBootstrap. Tick loop:
//
//   gather observation (pos, member count, perception)
//     -> POST /commander/<id>/tick
//   sidecar returns Action { monologue, say[], commands[], state_updates }
//     -> AiBridge_CommsDisplay.Show for each say
//     -> AiBridge_CommsDisplay.ShowMonologue for monologue
//     -> For each command: dispatch to the right applier
//        set_squad_waypoint -> AiBridge_WaypointApplier.Apply
//        mount_vehicle      -> AiBridge_VehicleManager.ApplyMount
//        drive_to           -> AiBridge_VehicleManager.ApplyDriveTo
//
// One in-flight request at a time; drop ticks that would overlap.

class AiBridge_SquadControllerCallback : RestCallback
{
	AiBridge_SquadController owner;

	void AiBridge_SquadControllerCallback(AiBridge_SquadController o)
	{
		owner = o;
	}

	void OnTickSuccess(RestCallback cb)
	{
		if (owner) owner.OnTickSuccessInst(cb);
	}

	void OnTickError(RestCallback cb)
	{
		if (owner)
		{
			owner.m_inFlight = false;
			Print("[AiBridge] tick OnError commander=" + owner.m_commanderId);
		}
	}
}

class AiBridge_SquadController
{
	string m_commanderId;
	SCR_AIGroup m_group;
	int m_tickMs;
	bool m_inFlight;
	ref AiBridge_SquadControllerCallback m_cbObj;
	ref RestCallback m_cb;

	void AiBridge_SquadController(string commanderId, SCR_AIGroup group, int tickMs)
	{
		m_commanderId = commanderId;
		m_group = group;
		m_tickMs = tickMs;
	}

	void Start()
	{
		Print(string.Format("[AiBridge] SquadController.Start commanderId=%1 tickMs=%2",
			m_commanderId, m_tickMs));

		// Build a per-instance callback so static-method routing finds the
		// right owner. (Enfusion RestCallbackFunc requires non-instance funcs,
		// so we route through a small wrapper class held by the controller.)
		m_cbObj = new AiBridge_SquadControllerCallback(this);
		m_cb = new RestCallback();
		m_cb.SetOnSuccess(m_cbObj.OnTickSuccess);
		m_cb.SetOnError(m_cbObj.OnTickError);

		GetGame().GetCallqueue().CallLater(this.Tick, m_tickMs, true);
	}

	void Stop()
	{
		GetGame().GetCallqueue().Remove(this.Tick);
		Print("[AiBridge] SquadController.Stop commanderId=" + m_commanderId);
	}

	void Tick()
	{
		if (!m_group)
		{
			Print("[AiBridge] tick aborted: group reference is null");
			return;
		}
		if (m_inFlight) return;

		// Observation
		vector pos = m_group.GetOrigin();
		int memberCount = m_group.GetPlayerCount() + m_group.GetAgentsCount();

		// Perception
		array<ref AiBridge_KnownTarget> targets = new array<ref AiBridge_KnownTarget>();
		AiBridge_PerceptionExtractor.Extract(m_group, targets);
		string targetsJson = AiBridge_PerceptionExtractor.ToJson(targets);

		string body = string.Format(
			"{\"commanderId\":\"%1\",\"pos\":[%2,%3,%4],\"memberCount\":%5,\"incomingEvents\":[],\"knownTargets\":%6}",
			m_commanderId, pos[0], pos[1], pos[2], memberCount, targetsJson
		);

		m_inFlight = true;
		AiBridge_RestClient.PostWithCb("commander/" + m_commanderId + "/tick", body, m_cb);
	}

	void OnTickSuccessInst(RestCallback cb)
	{
		m_inFlight = false;

		string body = cb.GetData();
		if (body.Length() == 0)
		{
			Print("[AiBridge] tick commander=" + m_commanderId + " empty body");
			return;
		}

		AiBridge_JsonAction action = new AiBridge_JsonAction();
		action.ExpandFromRAW(body);

		AiBridge_CommanderBinding binding = AiBridge_CommanderRegistry.GetById(m_commanderId);
		string speakerName = m_commanderId;
		string faction = AiBridge_Config.DEFAULT_FACTION;
		if (binding)
		{
			speakerName = binding.commanderId;
			faction = binding.faction;
		}

		// Director-only monologue.
		if (action.monologue.Length() > 0)
			AiBridge_CommsDisplay.ShowMonologue(m_commanderId, speakerName, action.monologue, faction);

		// Broadcast every `say` line as a hint to spectators. Channel is the
		// chain-of-command audience; the sidecar already routed the comms to
		// the right recipient queues, this is just the visible side for the
		// director.
		if (action.say)
		{
			for (int i = 0; i < action.say.Count(); i++)
			{
				AiBridge_JsonSayLine line = action.say[i];
				if (!line || line.content.Length() == 0) continue;
				AiBridge_CommsDisplay.Show(m_commanderId, speakerName, line.channel, line.content, faction);
			}
		}

		// Dispatch each command. Squad-relevant verbs are the only ones the
		// sidecar emits for a squad commander; anything else is logged.
		int dispatched = 0;
		if (action.commands)
		{
			for (int j = 0; j < action.commands.Count(); j++)
			{
				AiBridge_JsonActionCommand cmd = action.commands[j];
				if (!cmd) continue;
				if (DispatchActionCommand(cmd)) dispatched++;
			}
		}

		// Enfusion script has no ternary — expand the null-guarded counts.
		int sayCount = 0;
		if (action.say) sayCount = action.say.Count();
		int cmdCount = 0;
		if (action.commands) cmdCount = action.commands.Count();
		Print(string.Format("[AiBridge] tick OK commander=%1 say=%2 commands=%3 dispatched=%4",
			m_commanderId, sayCount, cmdCount, dispatched));
	}

	// Returns true if the command was recognised and dispatched.
	bool DispatchActionCommand(AiBridge_JsonActionCommand cmd)
	{
		if (!cmd || !cmd.spec) return false;

		if (cmd.verb == "set_squad_waypoint")
		{
			if (!cmd.spec.point || cmd.spec.point.Count() < 3) return false;
			vector point = Vector(cmd.spec.point[0], cmd.spec.point[1], cmd.spec.point[2]);
			string urgency = cmd.spec.urgency;
			if (urgency.Length() == 0) urgency = "routine";
			AiBridge_WaypointApplier.Apply(m_group, point, urgency);
			return true;
		}
		if (cmd.verb == "mount_vehicle")
		{
			AiBridge_VehicleManager.ApplyMount(m_group, cmd.spec.vehicleId, cmd.spec.role);
			return true;
		}
		if (cmd.verb == "drive_to")
		{
			if (!cmd.spec.point || cmd.spec.point.Count() < 3) return false;
			vector point = Vector(cmd.spec.point[0], cmd.spec.point[1], cmd.spec.point[2]);
			string urgency = cmd.spec.urgency;
			if (urgency.Length() == 0) urgency = "routine";
			AiBridge_VehicleManager.ApplyDriveTo(m_group, point, urgency);
			return true;
		}
		// Phase 4 (deeper squad AI control): posture/engagement/formation/suppress.
		if (cmd.verb == "set_engagement")
			return AiBridge_PostureApplier.ApplyEngagement(m_group, cmd.spec.mode);
		if (cmd.verb == "set_stance")
			return AiBridge_PostureApplier.ApplyStance(m_group, cmd.spec.stance);
		if (cmd.verb == "set_formation")
			return AiBridge_PostureApplier.ApplyFormation(m_group, cmd.spec.formation);
		if (cmd.verb == "suppress_position")
		{
			if (!cmd.spec.point || cmd.spec.point.Count() < 3) return false;
			vector sp = Vector(cmd.spec.point[0], cmd.spec.point[1], cmd.spec.point[2]);
			return AiBridge_PostureApplier.ApplySuppress(m_group, sp, cmd.spec.durationSec);
		}

		// Verbs we don't actuate from a squad controller (higher-rank verbs
		// like issue_order, publish_opord, allocate_ammo, etc. live in the
		// sidecar's routing and never reach a squad controller). Log so the
		// director can see the mismatch.
		Print(string.Format("[AiBridge] tick commander=%1 ignored verb='%2' (not a squad-level verb)",
			m_commanderId, cmd.verb));
		return false;
	}
}
