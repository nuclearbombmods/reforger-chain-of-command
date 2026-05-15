// Squad-lead observation includes the squad's perception. We pull this from
// SCR_AIGroup's target cluster API (likely method per the BI wiki +
// Reforger sample mirrors).

class AiBridge_KnownTarget
{
	vector position;
	string composition;
	float ageSeconds;
	float confidence;

	void AiBridge_KnownTarget(vector p, string c, float age, float conf)
	{
		position = p;
		composition = c;
		ageSeconds = age;
		confidence = conf;
	}
}

class AiBridge_PerceptionExtractor
{
	static void Extract(SCR_AIGroup group, notnull array<ref AiBridge_KnownTarget> outTargets)
	{
		if (!group) return;

		// Perception lives on the group's SCR_AIGroupUtilityComponent.
		// SCR_AIGroupPerception exposes m_aTargetClusters publicly; each
		// cluster has m_State (SCR_AITargetClusterState) with center position,
		// age, and unit counts.
		SCR_AIGroupUtilityComponent util = SCR_AIGroupUtilityComponent.Cast(
			group.FindComponent(SCR_AIGroupUtilityComponent));
		if (!util || !util.m_Perception) return;

		array<ref SCR_AIGroupTargetCluster> clusters = util.m_Perception.m_aTargetClusters;
		if (!clusters) return;

		foreach (SCR_AIGroupTargetCluster cluster : clusters)
		{
			if (!cluster || !cluster.m_State) continue;
			SCR_AITargetClusterState state = cluster.m_State;
			state.ProcessTargets();

			vector pos = state.GetCenterPosition();
			float age = state.GetTimeSinceLastNewInformation();
			int count = state.m_iCountAlive;
			string comp = "" + count + " hostile(s)";

			float conf = 1.0;
			if (age > 30.0) conf = 0.5;
			if (age > 120.0) conf = 0.2;

			outTargets.Insert(new AiBridge_KnownTarget(pos, comp, age, conf));
		}

		if (outTargets.Count() > 0)
			Print(string.Format("[AiBridge] PerceptionExtractor: %1 target cluster(s)", outTargets.Count()));
	}

	static string ToJson(notnull array<ref AiBridge_KnownTarget> targets)
	{
		if (targets.Count() == 0) return "[]";
		string json = "[";
		for (int i = 0; i < targets.Count(); i++)
		{
			AiBridge_KnownTarget t = targets[i];
			if (i > 0) json += ",";
			json += string.Format(
				"{\"pos\":[%1,%2,%3],\"composition\":\"%4\",\"age\":%5,\"confidence\":%6}",
				t.position[0], t.position[1], t.position[2],
				t.composition, t.ageSeconds, t.confidence
			);
		}
		json += "]";
		return json;
	}
}
