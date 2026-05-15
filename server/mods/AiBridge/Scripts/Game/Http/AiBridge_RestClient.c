// Shared RestContext wrapper for AiBridge. Centralises base-URL config and
// keeps refs to in-flight callbacks so they aren't GC'd before the response
// lands.

class AiBridge_RestClient
{
	// Keep refs alive. Ring-buffer trim once we have more than 256 outstanding
	// — should never realistically happen but bounds memory.
	static ref array<ref RestCallback> s_inflight = new array<ref RestCallback>();

	static void TrimInflight()
	{
		while (s_inflight.Count() > 256)
			s_inflight.Remove(0);
	}

	// Fire-and-forget POST with body. Caller can use PostWithCb to attach callbacks.
	static void Post(string path, string body)
	{
		RestCallback cb = new RestCallback();
		s_inflight.Insert(cb);
		TrimInflight();

		RestContext ctx = GetGame().GetRestApi().GetContext(AiBridge_Config.SIDECAR_BASE_URL);
		ctx.POST(cb, path, body);
	}

	// POST with a pre-built callback (caller owns the callback's lifetime).
	static void PostWithCb(string path, string body, RestCallback cb)
	{
		s_inflight.Insert(cb);
		TrimInflight();
		RestContext ctx = GetGame().GetRestApi().GetContext(AiBridge_Config.SIDECAR_BASE_URL);
		ctx.POST(cb, path, body);
	}

	// Empty POST with a pre-built callback (for endpoints that take no body).
	static void PostEmptyWithCb(string path, RestCallback cb)
	{
		s_inflight.Insert(cb);
		TrimInflight();
		RestContext ctx = GetGame().GetRestApi().GetContext(AiBridge_Config.SIDECAR_BASE_URL);
		ctx.POST(cb, path, "");
	}

	// Fire-and-forget empty POST. Used for /spawns/:id/in_progress and
	// /spawns/:id/complete where we don't care about the response.
	static void PostEmpty(string path)
	{
		RestCallback cb = new RestCallback();
		s_inflight.Insert(cb);
		TrimInflight();
		RestContext ctx = GetGame().GetRestApi().GetContext(AiBridge_Config.SIDECAR_BASE_URL);
		ctx.POST(cb, path, "");
	}

	// GET with a caller-provided callback.
	static void Get(string path, RestCallback cb)
	{
		s_inflight.Insert(cb);
		TrimInflight();
		RestContext ctx = GetGame().GetRestApi().GetContext(AiBridge_Config.SIDECAR_BASE_URL);
		ctx.GET(cb, path);
	}
}
