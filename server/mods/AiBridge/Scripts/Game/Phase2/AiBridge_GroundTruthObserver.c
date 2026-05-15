// Phase 2 (§10.5, M9 hardening) — ground-truth observer.
//
// The trust-reconciliation system needs an authoritative source for what
// *actually* happened so we can score how accurately each subordinate
// reported it. The sidecar holds belief; the mod holds truth. This observer
// is the truth-side ledger.
//
// What it tracks today:
//
//   - Casualties per squad (deaths only — wounded is a separate accounting
//     question we leave for later).
//   - First-contact reports per squad (who first reported contact and what
//     direction the actual contact was in).
//
// Both are written into AiBridge_ReconciliationPoster's pending buffer with
// matchScores derived from comparing the squad lead's previously reported
// claim to the observed truth. Reported claims are read from the sidecar's
// recent comms via /commander/:id/recent-claims (NOT IMPLEMENTED YET — see
// §10.8 #2). For M9 we record only the truth side and stamp a matchScore of
// 0.0 (no comparison) so the trust budget is exercised end-to-end without
// real signal until the claims-side endpoint lands.

class AiBridge_RecentCasualtyObservation
{
	string squadCommanderId;
	string parentCoId;
	int killedSinceLastSweep;
	int lastClaimedKilled;          // populated from sidecar pull, 0 until then
}

class AiBridge_GroundTruthObserver
{
	static ref map<string, ref AiBridge_RecentCasualtyObservation> s_byCommander = new map<string, ref AiBridge_RecentCasualtyObservation>();

	// Called by gameplay hooks when an AIAgent in a registered squad dies.
	// The hook itself is wired in AiBridge_PromotionHandler (which already
	// listens for character deaths in registered groups).
	static void NoteSquadDeath(string squadCommanderId, string parentCoId)
	{
		AiBridge_RecentCasualtyObservation o = s_byCommander.Get(squadCommanderId);
		if (!o)
		{
			o = new AiBridge_RecentCasualtyObservation();
			o.squadCommanderId = squadCommanderId;
			o.parentCoId = parentCoId;
			o.killedSinceLastSweep = 0;
			o.lastClaimedKilled = 0;
			s_byCommander.Set(squadCommanderId, o);
		}
		o.killedSinceLastSweep = o.killedSinceLastSweep + 1;
		Print(string.Format("[AiBridge] ground-truth: squad=%1 +1 killed (running=%2)",
			squadCommanderId, o.killedSinceLastSweep));
	}

	// Pull the claimed-casualty side from the sidecar before emitting deltas,
	// so matchScore actually compares two real numbers. Async — the result
	// arrives via the callback below, which then runs the comparison and
	// flushes deltas into the reconciliation buffer.
	static void RefreshClaimsForAllPending()
	{
		// Enfusion map: no GetKeyArray; iterate via foreach which yields
		// (key, value) pairs.
		foreach (string key, AiBridge_RecentCasualtyObservation o : s_byCommander)
		{
			if (!o || o.killedSinceLastSweep == 0) continue;
			AiBridge_RecentClaimsCallback cb = new AiBridge_RecentClaimsCallback(o.squadCommanderId);
			RestCallback raw = new RestCallback();
			raw.SetOnSuccess(cb.OnSuccess);
			AiBridge_RestClient.Get("commander/" + o.squadCommanderId + "/recent-claims?topic=casualties", raw);
		}
	}

	// Hand-off from the recent-claims callback: writes the parsed numeric
	// claim into the observation so the next EmitDeltasIntoPoster pass can
	// compute a real matchScore.
	static void IngestClaim(string squadCommanderId, int claimedKilled)
	{
		AiBridge_RecentCasualtyObservation o = s_byCommander.Get(squadCommanderId);
		if (!o) return;
		o.lastClaimedKilled = claimedKilled;
	}

	// Called by the reconciliation sweep. Walks every recorded observation,
	// emits a delta with matchScore reflecting (claimed vs observed), and
	// resets the running counter.
	static void EmitDeltasIntoPoster()
	{
		foreach (string key, AiBridge_RecentCasualtyObservation o : s_byCommander)
		{
			if (!o) continue;
			if (o.killedSinceLastSweep == 0) continue;

			float matchScore = 0.0;
			if (o.lastClaimedKilled > 0)
			{
				float claimed = o.lastClaimedKilled;
				float truth = o.killedSinceLastSweep;
				// Symmetric error: 1.0 if equal, dropping to -1.0 as the ratio
				// diverges. A 2x over-report sits around -0.5.
				float ratio;
				if (truth > claimed) ratio = claimed / truth;
				else ratio = truth / claimed;
				matchScore = (ratio * 2.0) - 1.0;
			}

			AiBridge_ReconciliationPoster.RecordDelta(
				"casualties since last sweep",
				string.Format("observed %1 killed", o.killedSinceLastSweep),
				o.squadCommanderId,
				o.parentCoId,
				matchScore,
				1.0
			);

			o.killedSinceLastSweep = 0;
			o.lastClaimedKilled = 0;
		}
	}
}
