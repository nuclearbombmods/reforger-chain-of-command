// Server boot entry. Hook OnGameStart on SCR_BaseGameMode (every shipped
// scenario inherits from this), then kick off the bootstrap + poller. Must
// be guarded by Replication.IsServer() because OnGameStart fires on all
// peers; we only want authority-side wiring.

modded class SCR_BaseGameMode
{
	override void OnGameStart()
	{
		super.OnGameStart();
		Print("[AiBridge] SCR_BaseGameMode.OnGameStart fired");

		if (!Replication.IsServer())
		{
			Print("[AiBridge] non-server context — skipping wiring");
			return;
		}

		// 1) Load scenario into sidecar, then discover + bind AIGroups, then
		//    start per-commander tick loops (chain handles itself from there).
		AiBridge_ScenarioBootstrap.Run();

		// 2) Start the spawn/transport poller (sidecar approved-queue -> game effect).
		AiBridge_SpawnPoller.Start();

		// 3) Wire up the promotion handler so we react to commander deaths.
		AiBridge_PromotionHandler.Init();

		// 4) Phase 2 — start the trust reconciliation sweep + hook the session
		//    end handler. The intercept emitter is event-driven via
		//    AiBridge_CommsDisplay.Show, so no explicit start is needed.
		AiBridge_ReconciliationPoster.Start();
		AiBridge_SessionEndHandler.RegisterGameModeListener();

		// 5) Phase 3 — game-side effects poller (CAS, artillery, engineer,
		//    SOF, armor posture, TTS) and the campaign observer (territory,
		//    attrition).
		AiBridge_EffectsPoller.Start();
		AiBridge_CampaignObserver.Start();

		// 6) Phase 1 (§8.5) — opt-in RestContext throughput probe. Runs once
		//    at boot when AiBridge_Config.ENABLE_THROUGHPUT_PROBE is true.
		AiBridge_ThroughputTester.Start();
	}
}
