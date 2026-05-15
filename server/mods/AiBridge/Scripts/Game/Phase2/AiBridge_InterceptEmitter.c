// Phase 2 (§10.4, §10.9 M10) — intercept emitter.
//
// Every say-line that the sidecar produces lands on the mod via the squad /
// staff controllers' tick handler, then flows through AiBridge_CommsDisplay.
// CommsDisplay already serializes a server log + broadcasts a SystemChat hint.
// For Phase 2 we add a third tap: a probabilistic intercept POST that lets
// the *other* faction's S-2 (via the sidecar) receive a copy.
//
// Gating, in order:
//
//   1. Globally enabled via AiBridge_Config.ENABLE_INTERCEPT_EMITTER.
//   2. Skip if the line is unattributed (no speaker) — we only intercept named
//      traffic so the receiving S-2 has something to attribute.
//   3. Look up the speaker's current comms posture (sidecar truth). If
//      blackout, suppress entirely. If restricted, halve the chance.
//   4. Roll a probability gate. On hit, POST to /intercept with the receiving
//      faction set to the *opposite* of the speaker's faction.
//
// The mod does not know real range geometry yet (M10 hardening). For now the
// audible-range filter is the posture roll. That keeps us out of the
// "every line every time" trap that would dominate sidecar inference cost.

class AiBridge_InterceptEmitter
{
	// Cached posture per commanderId — lazily fetched from the sidecar via
	// a GET when we don't have a value yet. Pessimistic default is 'open'
	// so the system errs toward intercepts in tests; production runs may
	// flip the default to 'restricted'.
	static ref map<string, string> s_postureCache = new map<string, string>();

	static void NoteSayLine(string speakerId, string speakerName, string speakerFaction, string channel, string content)
	{
		if (!AiBridge_Config.ENABLE_INTERCEPT_EMITTER) return;
		if (speakerId.Length() == 0) return;
		if (content.Length() == 0) return;

		string posture = "open";
		string cached = s_postureCache.Get(speakerId);
		if (cached.Length() > 0)
		{
			posture = cached;
		}
		else
		{
			// First time we've seen this speaker — refresh asynchronously so
			// the next say-line uses the real posture. This line uses the
			// optimistic default and may emit an intercept that wouldn't
			// happen under a stricter posture. Acceptable noise floor.
			RefreshPosture(speakerId);
		}

		if (posture == "blackout") return;

		float chance = AiBridge_Config.INTERCEPT_BASE_CHANCE;
		if (posture == "restricted")
			chance = chance * AiBridge_Config.INTERCEPT_RESTRICTED_MULT;
		else
			chance = chance * AiBridge_Config.INTERCEPT_OPEN_MULT;

		string receivingFaction = OppositeFaction(speakerFaction);
		if (receivingFaction.Length() == 0) return;

		// Phase 3 (M10 hardening): use actual proximity to the opposing
		// faction's registered units. The closest enemy unit's distance scales
		// the base chance from full (at 0 m) to zero (at MAX_RANGE_M).
		if (AiBridge_Config.INTERCEPT_USE_RANGE)
		{
			float dist = ClosestEnemyDistance(speakerId, receivingFaction);
			if (dist < 0)
			{
				// No enemy units known to the registry — fall back to the
				// pure probability gate (treat as "anywhere").
			}
			else if (dist > AiBridge_Config.INTERCEPT_MAX_RANGE_M)
			{
				return;     // out of range, no intercept
			}
			else
			{
				float t = 1.0 - (dist / AiBridge_Config.INTERCEPT_MAX_RANGE_M);
				chance = chance * t;
			}
		}

		float roll = Math.RandomFloat(0.0, 1.0);
		if (roll > chance) return;

		// Quote-escape content; cheap pass that covers the common cases.
		string escaped = EscapeJson(content);

		string body = string.Format(
			"{\"sourceFaction\":\"%1\",\"sourceCommanderId\":\"%2\",\"receivingFaction\":\"%3\",\"channel\":\"%4\",\"content\":\"%5\"}",
			speakerFaction, speakerId, receivingFaction, channel, escaped
		);
		AiBridge_RestClient.Post("intercept", body);
	}

	// Refresh the cached posture for a single commander. Called opportunistically
	// (e.g. when a comms_posture command was just issued by the same commander).
	static void RefreshPosture(string commanderId)
	{
		AiBridge_PostureCallback cb = new AiBridge_PostureCallback(commanderId);
		RestCallback raw = new RestCallback();
		raw.SetOnSuccess(cb.OnSuccess);
		AiBridge_RestClient.Get("posture/" + commanderId, raw);
	}

	static string OppositeFaction(string f)
	{
		if (f == "USSR") return "US";
		if (f == "US") return "USSR";
		return "";
	}

	// Phase 3 (M10 hardening): walk the registry, find the speaker's binding,
	// find the closest binding from the opposing faction with a non-null
	// SCR_AIGroup. Returns distance in metres, or -1 if no enemy units are
	// registered (caller decides fallback).
	static float ClosestEnemyDistance(string speakerId, string receivingFaction)
	{
		AiBridge_CommanderBinding speaker = AiBridge_CommanderRegistry.GetById(speakerId);
		if (!speaker || !speaker.group) return -1;
		vector speakerPos = speaker.group.GetOrigin();

		array<ref AiBridge_CommanderBinding> all = AiBridge_CommanderRegistry.All();
		float best = -1;
		for (int i = 0; i < all.Count(); i++)
		{
			AiBridge_CommanderBinding b = all[i];
			if (!b || !b.group) continue;
			if (b.faction != receivingFaction) continue;
			vector p = b.group.GetOrigin();
			float dx = p[0] - speakerPos[0];
			float dz = p[2] - speakerPos[2];
			float d = Math.Sqrt(dx * dx + dz * dz);
			if (best < 0 || d < best) best = d;
		}
		return best;
	}

	// Minimal JSON-string escaper. See AiBridge_JsonUtil.Escape for the
	// commentary on the sentinel-Substring trick — Enfusion's lexer refuses
	// standalone single-char string literals whose first character is `\`,
	// even though the same escapes work inside longer string literals.
	static string EscapeJson(string s)
	{
		string sentinel = "x\"\\y\n\r\tz";
		string qc = sentinel.Substring(1, 1);
		string bs = sentinel.Substring(2, 1);
		string nl = sentinel.Substring(4, 1);
		string cr = sentinel.Substring(5, 1);
		string tab = sentinel.Substring(6, 1);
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

class AiBridge_PostureCallback
{
	string m_commanderId;

	void AiBridge_PostureCallback(string commanderId)
	{
		m_commanderId = commanderId;
	}

	void OnSuccess(RestCallback cb)
	{
		string body = cb.GetData();
		if (body.Length() == 0) return;
		// Naive parse — body shape is {"commanderId":"...","posture":"open"}.
		int i = body.IndexOf("\"posture\":\"");
		if (i < 0) return;
		int start = i + 11;
		// Enfusion string.IndexOf takes a single argument (no start position).
		// Slice from `start` first, search, then add `start` to the result.
		string tail = body.Substring(start, body.Length() - start);
		int endRel = tail.IndexOf("\"");
		if (endRel < 0) return;
		int end = start + endRel;
		string posture = body.Substring(start, end - start);
		AiBridge_InterceptEmitter.s_postureCache.Set(m_commanderId, posture);
		Print(string.Format("[AiBridge] posture refreshed commander=%1 -> %2", m_commanderId, posture));
	}
}
