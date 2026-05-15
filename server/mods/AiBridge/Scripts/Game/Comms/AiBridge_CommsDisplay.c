// Comms display. Every say-line emitted by an LLM commander gets:
//  - Server log line (always)
//  - SystemChat / hint broadcast to all connected clients via RplRpc
//
// Server-authority pattern: a replicated component on the game mode declares
// an RplRpc(Broadcast) method; calling Rpc(method, args) from the server fans
// out to every client.

modded class SCR_BaseGameMode
{
	[RplRpc(RplChannel.Reliable, RplRcver.Broadcast)]
	protected void RpcDo_AiBridgeHint(string title, string body, float duration)
	{
		SCR_HintManagerComponent hm = SCR_HintManagerComponent.GetInstance();
		if (hm) hm.ShowCustomHint(body, title, duration);
	}

	void AiBridge_BroadcastHint(string title, string body, float duration)
	{
		if (!Replication.IsServer()) return;
		Rpc(RpcDo_AiBridgeHint, title, body, duration);
	}
}

class AiBridge_CommsLine
{
	string speakerId;
	string speakerName;
	string channel;
	string content;
	string faction;
}

class AiBridge_CommsDisplay
{
	static void Show(string speakerId, string speakerName, string channel, string content, string faction)
	{
		string serverLine = string.Format("[COMMS][%1][%2] %3: %4", faction, channel, speakerName, content);
		Print(serverLine);

		// Phase 2 (§10.4, §10.9 M10): consider the line for cross-faction intercept.
		// The emitter does its own posture check and probability roll; this call
		// is cheap when intercepts are disabled or rolled-out.
		AiBridge_InterceptEmitter.NoteSayLine(speakerId, speakerName, faction, channel, content);

		if (!AiBridge_Config.COMMS_TO_SYSTEM_CHAT) return;
		// Send as a hint with the speaker as title.
		SCR_BaseGameMode gm = SCR_BaseGameMode.Cast(GetGame().GetGameMode());
		if (gm) gm.AiBridge_BroadcastHint(speakerName + " — " + channel, content, 8.0);
	}

	static void ShowMonologue(string speakerId, string speakerName, string content, string faction)
	{
		string serverLine = string.Format("[MIND][%1] %2: %3", faction, speakerName, content);
		Print(serverLine);

		if (!AiBridge_Config.COMMS_TO_SYSTEM_CHAT) return;
		SCR_BaseGameMode gm = SCR_BaseGameMode.Cast(GetGame().GetGameMode());
		if (gm) gm.AiBridge_BroadcastHint(speakerName + " (thinking)", content, 6.0);
	}
}
