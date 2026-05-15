// JSON parsing for the GET /spawns/pending response.
//
// Wire schema (kept in sync with sidecar/src/spawns.ts):
//
//   {
//     "spawns": [
//       { "id":"spawn-1", "requestFrom":"...", "approvedBy":"...", "count":5,
//         "status":"pending", "approvedAt":..., "eta":"...", "notes":"..." }
//     ],
//     "transports": [
//       { "id":"transport-1", "requestFrom":"...", "approvedBy":"...",
//         "kind":"truck"|"apc"|"helo", "units":5, "status":"pending", ... }
//     ]
//   }
//
// We only read the fields the dispatcher actually needs; extra fields in the
// JSON are ignored by JsonApiStruct.

class AiBridge_JsonApprovedSpawn : JsonApiStruct
{
	string id;
	string requestFrom;
	int count;
	// Phase 4 (depot/logistics): origin name + position. When present, spawn
	// at the friendly base/outpost instead of stacking on top of the requester.
	string originName;
	ref array<float> originPos;

	void AiBridge_JsonApprovedSpawn()
	{
		RegV("id");
		RegV("requestFrom");
		RegV("count");
		RegV("originName");
		RegV("originPos");
	}
}

class AiBridge_JsonApprovedTransport : JsonApiStruct
{
	string id;
	string requestFrom;
	string kind;
	int units;
	string originName;
	ref array<float> originPos;

	void AiBridge_JsonApprovedTransport()
	{
		RegV("id");
		RegV("requestFrom");
		RegV("kind");
		RegV("units");
		RegV("originName");
		RegV("originPos");
	}
}

class AiBridge_JsonPendingResponse : JsonApiStruct
{
	ref array<ref AiBridge_JsonApprovedSpawn> spawns;
	ref array<ref AiBridge_JsonApprovedTransport> transports;

	void AiBridge_JsonPendingResponse()
	{
		RegV("spawns");
		RegV("transports");
	}
}
