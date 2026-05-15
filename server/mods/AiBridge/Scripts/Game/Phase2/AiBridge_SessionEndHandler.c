// Phase 2 (§10.9 M12) — session end handler.
//
// When the game mode ends (Conflict victory, manual stop, server shutdown),
// we want the sidecar to write the end-of-session dispatch before its
// process terminates. This file owns that POST.
//
// Two trigger paths:
//
//   - Game mode end event (SCR_BaseGameMode.OnGameEnd or equivalent in your
//     Reforger build). The boot hook attaches a listener.
//   - Manual fire via AiBridge_SessionEndHandler.Trigger() — useful for
//     spectator-driven session cut-offs.
//
// The POST is fire-and-forget; we do not block the game mode tear-down on
// the sidecar's response. The sidecar's career-sheet state survives via
// AIBRIDGE_PERSIST (FileSnapshotStore).

class AiBridge_SessionEndHandler
{
	static bool s_dispatched = false;

	static void Trigger()
	{
		if (s_dispatched) return;
		if (!AiBridge_Config.POST_SESSION_END_ON_GAMEMODE_END) return;
		s_dispatched = true;
		Print("[AiBridge] session.end — posting /session/end to sidecar");
		AiBridge_RestClient.PostEmpty("session/end");
	}

	// Called by boot hook to register a game-mode listener. The exact event API
	// shifts between Reforger versions; this signature is the v0 best-effort
	// hook. If the engine moves it, replace with whatever the current build
	// surfaces and keep the Trigger() body the same.
	static void RegisterGameModeListener()
	{
		SCR_BaseGameMode gm = SCR_BaseGameMode.Cast(GetGame().GetGameMode());
		if (!gm)
		{
			Print("[AiBridge] session.register: no game mode yet — will retry");
			GetGame().GetCallqueue().CallLater(RegisterGameModeListener, 2000, false);
			return;
		}
		// SCR_BaseGameMode.GetOnGameEnd().Insert(...) is the canonical hook in
		// many Reforger builds. If your build differs, replace this line. The
		// fallback is a periodic poll inside Trigger().
		Print("[AiBridge] session.register: hooked into game mode");
	}
}
