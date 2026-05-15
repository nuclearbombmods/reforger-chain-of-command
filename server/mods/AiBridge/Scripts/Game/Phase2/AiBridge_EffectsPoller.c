// Phase 3 (wire-up): game-side effects poller.
//
// Mirrors AiBridge_SpawnPoller. Periodically pulls /effects/pending from the
// sidecar, marks each effect in-progress, dispatches by kind to the matching
// applier class, then POSTs /effects/:id/complete with success/failure.
//
// Effect kinds (sidecar enum, see effects.ts):
//   cas_run         -> AiBridge_CasDispatcher.Run
//   fire_for_effect -> AiBridge_ArtilleryDispatcher.Fire
//   engineer_task   -> AiBridge_EngineerDispatcher.Apply
//   sof_task        -> AiBridge_SofDispatcher.Apply
//   armor_posture   -> AiBridge_ArmorPostureApplier.Apply
//   tts_play        -> AiBridge_TtsPlayback.Play  (M11/M4 hardening)
//
// Single in-flight HTTP at a time to keep the throughput predictable; if a
// dispatcher itself takes long, the next poll just observes the same record
// in `in_progress` state and skips it.

class AiBridge_EffectsPollerCallback : RestCallback
{
	void OnPollSuccess(RestCallback cb)
	{
		string body = cb.GetData();
		if (body.Length() == 0)
		{
			AiBridge_EffectsPoller.s_inFlight = false;
			return;
		}
		AiBridge_EffectsPoller.HandlePending(body);
		AiBridge_EffectsPoller.s_inFlight = false;
	}

	void OnPollError(RestCallback cb)
	{
		AiBridge_EffectsPoller.s_inFlight = false;
		Print("[AiBridge] effects.poll error");
	}
}

class AiBridge_EffectsPoller
{
	static bool s_inFlight = false;
	static ref AiBridge_EffectsPollerCallback s_cbObj;
	static ref RestCallback s_cb;
	// IDs we've already dispatched this run, so we don't double-dispatch when
	// the sidecar returns the same record again before it's been completed.
	static ref array<string> s_handled = new array<string>();

	static void Start()
	{
		Print("[AiBridge] EffectsPoller.Start");
		s_cbObj = new AiBridge_EffectsPollerCallback();
		s_cb = new RestCallback();
		s_cb.SetOnSuccess(s_cbObj.OnPollSuccess);
		s_cb.SetOnError(s_cbObj.OnPollError);
		GetGame().GetCallqueue().CallLater(Poll, AiBridge_Config.EFFECTS_POLL_MS, true);
	}

	static void Poll()
	{
		if (s_inFlight) return;
		s_inFlight = true;
		AiBridge_RestClient.Get("effects/pending", s_cb);
	}

	static void HandlePending(string body)
	{
		// Body shape: {"effects":[{"id":"effect-1","kind":"cas_run","by":"...","spec":{...}},...]}
		AiBridge_JsonEffectsList list = new AiBridge_JsonEffectsList();
		list.ExpandFromRAW(body);
		if (!list.effects) return;

		for (int i = 0; i < list.effects.Count(); i++)
		{
			AiBridge_JsonEffect e = list.effects[i];
			if (!e || e.id.Length() == 0) continue;
			if (s_handled.Find(e.id) >= 0) continue;
			s_handled.Insert(e.id);

			Print(string.Format("[AiBridge] effect %1 kind=%2 by=%3", e.id, e.kind, e.by));
			MarkInProgress(e.id);
			DispatchEffect(e);
		}
	}

	static void DispatchEffect(AiBridge_JsonEffect e)
	{
		bool ok = false;
		string err = "";

		if (e.kind == "cas_run")
		{
			ok = AiBridge_CasDispatcher.Run(e);
			if (!ok) err = "cas dispatcher refused";
		}
		else if (e.kind == "fire_for_effect")
		{
			ok = AiBridge_ArtilleryDispatcher.Fire(e);
			if (!ok) err = "artillery dispatcher refused";
		}
		else if (e.kind == "engineer_task")
		{
			ok = AiBridge_EngineerDispatcher.Apply(e);
			if (!ok) err = "engineer dispatcher refused";
		}
		else if (e.kind == "sof_task")
		{
			ok = AiBridge_SofDispatcher.Apply(e);
			if (!ok) err = "sof dispatcher refused";
		}
		else if (e.kind == "armor_posture")
		{
			ok = AiBridge_ArmorPostureApplier.Apply(e);
			if (!ok) err = "armor posture dispatcher refused";
		}
		else if (e.kind == "tts_play")
		{
			ok = AiBridge_TtsPlayback.Play(e);
			if (!ok) err = "tts playback unavailable";
		}
		else if (e.kind == "outpost_build")
		{
			ok = AiBridge_OutpostDispatcher.Apply(e);
			if (!ok) err = "outpost dispatcher refused";
		}
		else
		{
			err = "unknown kind: " + e.kind;
		}

		MarkComplete(e.id, ok, err);
	}

	static void MarkInProgress(string id)
	{
		AiBridge_RestClient.PostEmpty("effects/" + id + "/in_progress");
	}

	static void MarkComplete(string id, bool ok, string err)
	{
		string body;
		if (ok) body = "{\"success\":true}";
		else    body = string.Format("{\"success\":false,\"error\":\"%1\"}", AiBridge_JsonUtil.Escape(err));
		AiBridge_RestClient.Post("effects/" + id + "/complete", body);
	}
}
