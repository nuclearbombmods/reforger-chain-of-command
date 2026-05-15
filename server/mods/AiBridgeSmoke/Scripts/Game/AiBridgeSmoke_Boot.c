class AiBridge_HttpSmoke
{
	static ref RestCallback s_cb;

	static void OnHttpSuccess(RestCallback cb)
	{
		Print("[AiBridgeSmoke] OnHttpSuccess");
	}

	static void OnHttpError(RestCallback cb)
	{
		Print("[AiBridgeSmoke] OnHttpError");
	}

	static void FireOnce()
	{
		Print("[AiBridgeSmoke] FireOnce -> POST http://host.docker.internal:8787/commander/smoke/tick");

		if (!s_cb)
		{
			s_cb = new RestCallback();
			s_cb.SetOnSuccess(OnHttpSuccess);
			s_cb.SetOnError(OnHttpError);
		}

		RestContext ctx = GetGame().GetRestApi().GetContext("http://host.docker.internal:8787/");
		ctx.POST(s_cb, "commander/smoke/tick", "{\"hello\":\"reforger\",\"source\":\"AiBridgeSmoke\"}");
	}
}

modded class SCR_BaseGameMode
{
	override void OnGameStart()
	{
		super.OnGameStart();
		Print("[AiBridgeSmoke] SCR_BaseGameMode.OnGameStart fired");
		if (Replication.IsServer())
		{
			Print("[AiBridgeSmoke] server authority — firing HTTP smoke");
			AiBridge_HttpSmoke.FireOnce();
		}
		else
		{
			Print("[AiBridgeSmoke] non-server context — skipping HTTP smoke");
		}
	}
}
