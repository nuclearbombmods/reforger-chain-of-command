// Phase 2 (§10.5, §10.9 M9) — post-engagement trust reconciliation.
//
// The trust register is updated by comparing each subordinate's reported
// claims against ground truth. The mod is the only place that holds ground
// truth (§8.4); the sidecar is the only place that holds the reported
// claim. We reconcile by collecting deltas on the mod side and POSTing
// them to /trust/reconcile on a timer or at engagement boundaries.
//
// Open question (§10.8 #2): how the wall between mod-truth and sidecar-belief
// is breached. M9's compromise is that the breach is narrow and one-way: only
// matchScores (a [-1, 1] number per topic) cross over, not raw ground truth.
//
// For M9 the mod-side data source is a per-squad "what we actually saw"
// counter (casualties, sightings, contacts initiated). Gameplay hooks for
// each of these arrive in M9 hardening; this file lands the buffer + sweep
// plumbing so wiring those hooks is mechanical.

class AiBridge_GroundTruthDelta
{
	string topic;
	string groundTruth;
	string reportedBy;        // commander id whose report we are evaluating
	string parentId;          // their CO whose trust score moves
	float matchScore;         // [-1, 1]
	float weight;             // optional, default 1.0 — render at POST time
}

class AiBridge_ReconciliationPoster
{
	static ref array<ref AiBridge_GroundTruthDelta> s_pending = new array<ref AiBridge_GroundTruthDelta>();
	static bool s_sweepRunning = false;

	// Game-side code calls this when it has measured a delta between a
	// subordinate's report and ground truth. Examples worth recording:
	//   - Casualty over/under-report at an engagement
	//   - Contact composition mis-estimate
	//   - Fall-back timing claim vs. observed time
	static void RecordDelta(string topic, string groundTruth, string reportedBy, string parentId, float matchScore, float weight)
	{
		AiBridge_GroundTruthDelta d = new AiBridge_GroundTruthDelta();
		d.topic = topic;
		d.groundTruth = groundTruth;
		d.reportedBy = reportedBy;
		d.parentId = parentId;
		d.matchScore = matchScore;
		d.weight = weight;
		s_pending.Insert(d);
		Print(string.Format("[AiBridge] reconcile.record topic='%1' reportedBy=%2 matchScore=%3",
			topic, reportedBy, matchScore));
	}

	// Start the periodic sweep. Boot hook calls this once.
	static void Start()
	{
		if (s_sweepRunning) return;
		s_sweepRunning = true;
		GetGame().GetCallqueue().CallLater(Sweep, AiBridge_Config.RECONCILE_SWEEP_MS, true);
		Print("[AiBridge] reconciliation poster started");
	}

	static void Sweep()
	{
		// Phase 2 (M9 hardening): two-phase sweep.
		//   1. Kick off async fetches of each squad lead's recent claims.
		//   2. After a short delay (claims are async), flush deltas into
		//      the pending buffer and POST them.
		// The delay gives the GET calls time to land. If a claim doesn't
		// arrive in time, the next sweep picks it up — no signal is lost.
		AiBridge_GroundTruthObserver.RefreshClaimsForAllPending();
		GetGame().GetCallqueue().CallLater(SweepFlush, 2000, false);
	}

	static void SweepFlush()
	{
		AiBridge_GroundTruthObserver.EmitDeltasIntoPoster();
		if (s_pending.Count() == 0) return;
		string body = "{\"deltas\":[";
		for (int i = 0; i < s_pending.Count(); i++)
		{
			AiBridge_GroundTruthDelta d = s_pending[i];
			if (i > 0) body = body + ",";
			body = body + string.Format(
				"{\"topic\":\"%1\",\"groundTruth\":\"%2\",\"reportedBy\":\"%3\",\"parentId\":\"%4\",\"matchScore\":%5,\"weight\":%6}",
				EscapeJson(d.topic),
				EscapeJson(d.groundTruth),
				d.reportedBy,
				d.parentId,
				d.matchScore,
				d.weight
			);
		}
		body = body + "]}";

		Print(string.Format("[AiBridge] reconcile.sweep count=%1", s_pending.Count()));
		AiBridge_RestClient.Post("trust/reconcile", body);
		s_pending.Clear();
	}

	// See AiBridge_JsonUtil.Escape commentary. Sentinel-Substring approach
	// avoids the Enfusion lexer quirk that rejects single-char strings starting
	// with `\`. Newlines collapse to space (deltas are one-line).
	static string EscapeJson(string s)
	{
		string sentinel = "x\"\\y\n\r\tz";
		string qc = sentinel.Substring(1, 1);
		string bs = sentinel.Substring(2, 1);
		string nl = sentinel.Substring(4, 1);
		string cr = sentinel.Substring(5, 1);
		string tab = sentinel.Substring(6, 1);
		string buf = "";
		int n = s.Length();
		for (int i = 0; i < n; i++)
		{
			string ch = s.Substring(i, 1);
			if (ch == qc) buf = buf + bs + qc;
			else if (ch == bs) buf = buf + bs + bs;
			else if (ch == nl) buf = buf + " ";
			else if (ch == cr) buf = buf + " ";
			else if (ch == tab) buf = buf + " ";
			else buf = buf + ch;
		}
		return buf;
	}
}
