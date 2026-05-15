// Phase 1 (DESIGN.md §8.5) — RestContext sustained throughput probe.
//
// Fires N POSTs to /throughput/echo back-to-back, counts successes/failures,
// times the run, prints results. Run once at boot (gated by a config flag)
// to answer the lingering question of how many requests/sec RestContext can
// actually sustain from a server-loaded mod.
//
// Toggle via AiBridge_Config.ENABLE_THROUGHPUT_PROBE.

class AiBridge_ThroughputCallback
{
	int m_index;
	void AiBridge_ThroughputCallback(int idx) { m_index = idx; }

	void OnSuccess(RestCallback cb)
	{
		AiBridge_ThroughputTester.NoteResponse(m_index, true);
	}
	void OnError(RestCallback cb)
	{
		AiBridge_ThroughputTester.NoteResponse(m_index, false);
	}
}

class AiBridge_ThroughputTester
{
	static int s_total;
	static int s_successes;
	static int s_failures;
	static int s_startMs;
	static bool s_running;

	static void Start()
	{
		if (!AiBridge_Config.ENABLE_THROUGHPUT_PROBE) return;
		if (s_running) return;
		s_running = true;
		s_total = AiBridge_Config.THROUGHPUT_PROBE_REQUESTS;
		s_successes = 0;
		s_failures = 0;
		s_startMs = System.GetTickCount();
		Print(string.Format("[AiBridge] throughput.probe START n=%1", s_total));
		for (int i = 0; i < s_total; i++)
		{
			AiBridge_ThroughputCallback cb = new AiBridge_ThroughputCallback(i);
			RestCallback raw = new RestCallback();
			raw.SetOnSuccess(cb.OnSuccess);
			raw.SetOnError(cb.OnError);
			AiBridge_RestClient.PostWithCb("throughput/echo", "ping-" + i, raw);
		}
	}

	static void NoteResponse(int idx, bool ok)
	{
		if (ok) s_successes++;
		else    s_failures++;
		int done = s_successes + s_failures;
		if (done == s_total)
		{
			int elapsedMs = System.GetTickCount() - s_startMs;
			float seconds = elapsedMs / 1000.0;
			float rps = 0.0;
			if (seconds > 0.0) rps = s_total / seconds;
			Print(string.Format("[AiBridge] throughput.probe DONE n=%1 ok=%2 fail=%3 elapsedMs=%4 rps=%5",
				s_total, s_successes, s_failures, elapsedMs, rps));
			s_running = false;
		}
	}
}
