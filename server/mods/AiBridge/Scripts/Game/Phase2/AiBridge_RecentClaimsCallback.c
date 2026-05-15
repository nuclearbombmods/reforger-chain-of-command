// Phase 2 (M9 hardening) — recent-claims callback.
//
// Helper for AiBridge_GroundTruthObserver. The observer fires an async GET
// for /commander/:id/recent-claims?topic=casualties; this callback parses the
// JSON, extracts the squad lead's recently-claimed casualty count, and feeds
// it back so the next reconciliation sweep can produce a real matchScore.
//
// Claim parsing is intentionally crude: we look for a small integer in the
// returned `monologue` / `notableComms` strings near the word "casualt". If
// nothing parses, the claim defaults to 0 and the next sweep's matchScore
// stays at 0 (neutral). That's the conservative outcome — trust shouldn't
// move because we couldn't read the claim.

class AiBridge_RecentClaimsCallback
{
	string m_commanderId;

	void AiBridge_RecentClaimsCallback(string commanderId)
	{
		m_commanderId = commanderId;
	}

	void OnSuccess(RestCallback cb)
	{
		string body = cb.GetData();
		if (body.Length() == 0) return;
		int claimed = ExtractClaimedCasualties(body);
		AiBridge_GroundTruthObserver.IngestClaim(m_commanderId, claimed);
		Print(string.Format("[AiBridge] recent-claims %1 -> claimed=%2", m_commanderId, claimed));
	}

	int ExtractClaimedCasualties(string body)
	{
		// Walk the body looking for digits adjacent to "casualt" or "killed".
		// Cheap and good enough for v0; the canonical fix is a structured
		// claims field on the sidecar side.
		string lower = body;
		// Manual lowercase walk — Enfusion string has no toLower in some builds.
		// We scan for the literal keywords as-typed by the prompt templates.
		int idx = body.IndexOf("casualt");
		if (idx < 0) idx = body.IndexOf("killed");
		if (idx < 0) idx = body.IndexOf("KIA");
		if (idx < 0) return 0;

		// Walk backwards from idx looking for a small integer.
		int start = idx - 8;
		if (start < 0) start = 0;
		string window = body.Substring(start, idx - start);
		string digits = "";
		for (int i = window.Length() - 1; i >= 0; i--)
		{
			string ch = window.Substring(i, 1);
			if (ch == "0" || ch == "1" || ch == "2" || ch == "3" || ch == "4" ||
			    ch == "5" || ch == "6" || ch == "7" || ch == "8" || ch == "9")
			{
				digits = ch + digits;
			}
			else if (digits.Length() > 0) break;
		}
		if (digits.Length() == 0) return 0;
		return digits.ToInt();
	}
}
