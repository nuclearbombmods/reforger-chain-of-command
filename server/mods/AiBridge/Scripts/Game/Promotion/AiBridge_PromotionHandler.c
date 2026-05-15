// Battlefield promotion. When the entity bound to an LLM commander dies, we
// POST /scenario/promote and the sidecar generates a fresh persona for the
// promoted soldier, mutating the existing CommanderState in place so chain
// links survive.
//
// Death detection: subscribe to SCR_CharacterDamageManagerComponent's
// OnDamageStateChanged for each tracked commander character.

class AiBridge_PromotionCallback
{
	static void OnSuccess(RestCallback cb) { Print("[AiBridge] promotion OK"); }
	static void OnError(RestCallback cb)   { Print("[AiBridge] promotion FAILED"); }
}

class AiBridge_DeathListener
{
	string commanderId;
	IEntity character;
	SCR_CharacterDamageManagerComponent dmg;

	void AiBridge_DeathListener(string cmdrId, IEntity chr, SCR_CharacterDamageManagerComponent d)
	{
		commanderId = cmdrId;
		character = chr;
		dmg = d;
	}

	void OnDamageStateChanged(EDamageState state)
	{
		if (state == EDamageState.DESTROYED)
		{
			vector loc = vector.Zero;
			if (character) loc = character.GetOrigin();
			Print(string.Format("[AiBridge] death detected for %1 at %2,%3,%4",
				commanderId, loc[0], loc[1], loc[2]));
			AiBridge_PromotionHandler.HandleDeath(commanderId, loc);
		}
	}
}

class AiBridge_PromotionHandler
{
	static ref RestCallback s_cb;
	static ref array<ref AiBridge_DeathListener> s_listeners = new array<ref AiBridge_DeathListener>();

	static void Init()
	{
		Print("[AiBridge] PromotionHandler.Init");
		// Defer subscription so registry is populated first.
		GetGame().GetCallqueue().CallLater(AiBridge_PromotionHandler.SubscribeAll, 5000, false);
	}

	static void SubscribeAll()
	{
		array<ref AiBridge_CommanderBinding> bindings = AiBridge_CommanderRegistry.All();
		int subscribed = 0;
		foreach (AiBridge_CommanderBinding b : bindings)
		{
			if (!b || !b.group) continue;
			// Get the group leader character entity.
			IEntity leader = b.group.GetLeaderEntity();
			if (!leader) continue;

			SCR_CharacterDamageManagerComponent dmg = SCR_CharacterDamageManagerComponent.Cast(
				leader.FindComponent(SCR_CharacterDamageManagerComponent));
			if (!dmg) continue;

			AiBridge_DeathListener listener = new AiBridge_DeathListener(b.commanderId, leader, dmg);
			dmg.GetOnDamageStateChanged().Insert(listener.OnDamageStateChanged);
			s_listeners.Insert(listener);
			subscribed++;
		}
		Print(string.Format("[AiBridge] PromotionHandler subscribed to %1 commander death events", subscribed));

		// Re-subscribe periodically — newly-promoted commanders (replacements)
		// need their own listeners.
		GetGame().GetCallqueue().CallLater(AiBridge_PromotionHandler.SubscribeAll, 30000, true);
	}

	static void HandleDeath(string oldCommanderId, vector location)
	{
		string body = string.Format(
			"{\"oldCommanderId\":\"%1\",\"reason\":\"KIA at grid %2/%3\"}",
			oldCommanderId, location[0], location[2]
		);
		if (!s_cb)
		{
			s_cb = new RestCallback();
			s_cb.SetOnSuccess(AiBridge_PromotionCallback.OnSuccess);
			s_cb.SetOnError(AiBridge_PromotionCallback.OnError);
		}
		AiBridge_RestClient.PostWithCb("scenario/promote", body, s_cb);
		Print("[AiBridge] PromotionHandler -> POST scenario/promote for " + oldCommanderId);

		// Phase 2 (M9 hardening) — record a ground-truth observation so the
		// trust reconciliation sweep can compare it against the squad lead's
		// reported claim. parentCoId resolution is a conservative heuristic
		// here: first non-squad commander in the same faction. A later patch
		// can plumb the real parent over from the sidecar.
		AiBridge_CommanderBinding b = AiBridge_CommanderRegistry.GetById(oldCommanderId);
		string parentCoId = "";
		if (b)
		{
			array<ref AiBridge_CommanderBinding> all = AiBridge_CommanderRegistry.All();
			for (int i = 0; i < all.Count(); i++)
			{
				if (!all[i]) continue;
				if (all[i].faction != b.faction) continue;
				if (all[i].rank == "squad_lead") continue;
				parentCoId = all[i].commanderId;
				break;
			}
		}
		AiBridge_GroundTruthObserver.NoteSquadDeath(oldCommanderId, parentCoId);
	}
}
