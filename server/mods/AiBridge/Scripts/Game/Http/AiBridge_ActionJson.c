// JSON parsing for the Action payload returned by POST /commander/:id/tick.
//
// Wire schema (kept in sync with sidecar/src/schemas.ts):
//
//   {
//     "monologue": "...",
//     "say": [ { "channel": "...", "audience": ["..."], "content": "..." } ],
//     "commands": [
//       { "verb": "set_squad_waypoint", "spec": { "point":[x,y,z], "urgency":"..." } },
//       { "verb": "mount_vehicle",      "spec": { "vehicleId":"...", "role":"..." } },
//       { "verb": "drive_to",           "spec": { "point":[x,y,z], "urgency":"..." } }
//     ],
//     "state_updates": { ... }   // sidecar-internal; mod ignores
//   }
//
// Only squad-relevant verbs are dispatched by the mod. Higher-rank verbs
// (issue_order, publish_opord, approve_spawn, ...) take effect through the
// sidecar's event routing and only manifest in-game indirectly when the
// affected squad ticks next and sees the new event in its prompt.

// Spec object — flattened to cover the union across squad-applicable verbs.
// Fields not present in the wire JSON simply stay at their default empty
// values; the dispatcher branches on `verb`.
class AiBridge_JsonActionSpec : JsonApiStruct
{
	// Position-based commands: set_squad_waypoint, drive_to
	ref array<float> point;
	string urgency;
	// Vehicle commands: mount_vehicle
	string vehicleId;
	string role;

	void AiBridge_JsonActionSpec()
	{
		RegV("point");
		RegV("urgency");
		RegV("vehicleId");
		RegV("role");
	}
}

class AiBridge_JsonActionCommand : JsonApiStruct
{
	string verb;
	ref AiBridge_JsonActionSpec spec;

	void AiBridge_JsonActionCommand()
	{
		RegV("verb");
		RegV("spec");
	}
}

class AiBridge_JsonSayLine : JsonApiStruct
{
	string channel;
	string content;
	ref array<string> audience;

	void AiBridge_JsonSayLine()
	{
		RegV("channel");
		RegV("content");
		RegV("audience");
	}
}

class AiBridge_JsonAction : JsonApiStruct
{
	string monologue;
	ref array<ref AiBridge_JsonSayLine> say;
	ref array<ref AiBridge_JsonActionCommand> commands;

	void AiBridge_JsonAction()
	{
		RegV("monologue");
		RegV("say");
		RegV("commands");
	}
}
