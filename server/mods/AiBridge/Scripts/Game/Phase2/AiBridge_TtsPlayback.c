// Phase 4 (wire-up): TTS playback in-game.
//
// Honest scope note: Reforger's audio system loads sounds from compiled .acp
// banks. Playing an arbitrary WAV file from the sidecar's .tts-cache at
// runtime is not a one-liner — it needs an UnpackedFileAudioSource component
// (engine-version-dependent) or piping via the VOIP path.
//
// What we do here today, in order of fallback:
//
//   1. If AiBridge_Config.TTS_INGAME_PLAYBACK_ENABLED is true and the engine
//      surface for runtime WAV playback is wired (override Play() with your
//      build's call when you find it), play the audio at the speaker's
//      character entity.
//
//   2. Otherwise broadcast a director-visible hint that the audio is
//      available at the cached URL, so an external tool (OBS overlay, web
//      dashboard) can pull and play it.
//
// The sidecar fires `tts_play` effects only when AIBRIDGE_TTS != off, so this
// dispatcher only sees work when the operator has opted in.

class AiBridge_TtsPlayback
{
	static bool Play(AiBridge_JsonEffect e)
	{
		if (!e || !e.spec) return false;
		string url = e.spec.relativeUrl;
		string speakerName = e.spec.commanderId;
		string text = e.spec.text;
		string kind = e.spec.ttsKind;

		if (url.Length() > 0)
		{
			Print(string.Format("[AiBridge] tts.play %1 voice=%2 url=%3 kind=%4",
				speakerName, e.spec.voiceId, url, kind));
		}
		else
		{
			Print(string.Format("[AiBridge] tts.play %1 (no url, text='%2')", speakerName, text));
		}

		if (AiBridge_Config.TTS_INGAME_PLAYBACK_ENABLED)
		{
			// PLACEHOLDER for engine-specific runtime audio playback. The
			// canonical hook for Reforger is engine-version-dependent; once
			// found, replace this block with:
			//
			//   AudioSystem.PlaySound(<bank_event>) at speaker character
			//   OR
			//   UnpackedFileAudioSource(url) anchored at speaker character
			//
			// Until then, we narrate the playback via SystemChat so director
			// observers see it.
		}

		// Broadcast a hint with the URL so a director UI / OBS overlay can
		// fetch the audio from the sidecar's cache. Sidecar serves the WAV at
		// SIDECAR_BASE_URL + "tts-cache/" + relativeUrl (a TTS-static endpoint
		// will be added if this provider sees use).
		SCR_BaseGameMode gm = SCR_BaseGameMode.Cast(GetGame().GetGameMode());
		if (gm)
		{
			string title = speakerName + " (audio)";
			string body;
			if (url.Length() > 0) body = "Audio available: " + url;
			else body = "TTS: " + text;
			gm.AiBridge_BroadcastHint(title, body, 4.0);
		}
		return true;
	}
}
