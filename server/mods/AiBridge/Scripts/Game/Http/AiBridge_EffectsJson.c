// Phase 3 (wire-up): JSON wire types for /effects/pending payloads.
//
// The effect spec is a heterogeneous object: each effect kind has its own
// schema. JsonApiStruct doesn't model unions, so we declare every union-of-
// fields up-front; dispatchers read only the fields relevant to their kind.

class AiBridge_JsonEffectSpec : JsonApiStruct
{
	// Common
	string faction;

	// cas_run
	ref array<float> targetGrid;
	string weapon;
	int passes;

	// fire_for_effect
	ref array<float> target;
	int rounds;

	// engineer_task
	string kind;
	ref array<float> location;
	string eta;
	string notes;

	// sof_task
	string objective;
	bool deniable;

	// armor_posture
	string targetCommanderId;
	string mode;

	// tts_play (M11/M4 hardening — relative URL into the .tts-cache directory)
	string commanderId;
	string voiceId;
	string text;
	string ttsKind;
	string relativeUrl;

	// Phase 4 (depot/logistics) — outpost_build. `name` is the callsign, `kind`
	// is shared with engineer_task (already declared above), `location` reuses
	// the same field. outpostId is what the dispatcher POSTs back when the
	// build timer elapses so the sidecar can mark it active.
	string outpostId;
	string name;
	float completeAt;

	void AiBridge_JsonEffectSpec()
	{
		RegV("faction");
		RegV("targetGrid");
		RegV("weapon");
		RegV("passes");
		RegV("target");
		RegV("rounds");
		RegV("kind");
		RegV("location");
		RegV("eta");
		RegV("notes");
		RegV("objective");
		RegV("deniable");
		RegV("targetCommanderId");
		RegV("mode");
		RegV("commanderId");
		RegV("voiceId");
		RegV("text");
		RegV("ttsKind");
		RegV("relativeUrl");
		RegV("outpostId");
		RegV("name");
		RegV("completeAt");
	}
}

class AiBridge_JsonEffect : JsonApiStruct
{
	string id;
	string kind;           // 'cas_run' | 'fire_for_effect' | 'engineer_task' | 'sof_task' | 'armor_posture' | 'tts_play'
	string by;             // commander id who emitted
	ref AiBridge_JsonEffectSpec spec;

	void AiBridge_JsonEffect()
	{
		RegV("id");
		RegV("kind");
		RegV("by");
		RegV("spec");
	}
}

class AiBridge_JsonEffectsList : JsonApiStruct
{
	ref array<ref AiBridge_JsonEffect> effects;

	void AiBridge_JsonEffectsList()
	{
		RegV("effects");
	}
}

// Small helper used by the poller (and any caller wanting to build small
// JSON payloads by hand). Centralises the escape logic.
class AiBridge_JsonUtil
{
	// Two Enfusion-parser quirks shaped this implementation:
	//   1. `out` is a reserved word (parameter-direction modifier), so the
	//      accumulator is named `result`.
	//   2. The lexer refuses standalone single-character string literals whose
	//      first character is a backslash escape — `"\""`, `"\\"`, `"\n"`. The
	//      same escapes work fine *inside* longer string literals (every
	//      working RestClient body uses them). To address the special chars
	//      individually, we extract them by Substring from a `sentinel` string
	//      whose first character is a normal letter.
	// Same fix applied in AiBridge_InterceptEmitter.EscapeJson and
	// AiBridge_ReconciliationPoster.EscapeJson.
	static string Escape(string s)
	{
		string sentinel = "x\"\\y\n\r\tz";  // 8 chars: x " \ y NL CR TAB z
		string qc = sentinel.Substring(1, 1);   // "
		string bs = sentinel.Substring(2, 1);   // \
		string nl = sentinel.Substring(4, 1);   // newline
		string cr = sentinel.Substring(5, 1);   // carriage return
		string tab = sentinel.Substring(6, 1);  // tab
		string result = "";
		int n = s.Length();
		for (int i = 0; i < n; i++)
		{
			string ch = s.Substring(i, 1);
			if (ch == qc) result = result + bs + qc;
			else if (ch == bs) result = result + bs + bs;
			else if (ch == nl) result = result + bs + "n";
			else if (ch == cr) result = result + bs + "r";
			else if (ch == tab) result = result + bs + "t";
			else result = result + ch;
		}
		return result;
	}
}
