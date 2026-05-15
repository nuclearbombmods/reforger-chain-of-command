// Phase 3 (wire-up): SOF task dispatcher.
//
// SOF teams in stock Reforger are just rifle squads with a different name.
// We translate the task into a behaviour-tree-friendly directive on the bound
// AIGroup: kind+objective become a position move + engagement profile.
//
//   recon          → quiet-mode patrol around the objective (no contact unless self-defence)
//   direct_action  → assault posture, weapons-free on the objective
//   sabotage       → move-and-detonate: position, then trigger a demolition fx
//   hostage_rescue → assault posture; engagement = weapons-free; same as direct_action
//
// `objective` is interpreted by sidecar-side prompt context as a free-text grid
// reference or named feature. The mod can't resolve that here, so SOF tasks
// just log the kind and rely on the SOF team's *own* squad-lead ticks (via
// AiBridge_SquadController) to issue waypoints. Effectively: the task lands
// here as an event on the team's queue, and the dispatcher is a no-op stub
// that returns success so the queue drains.
//
// A future patch can plumb the objective resolution (parse "BR-01" against
// scenario map features and emit a real waypoint here).

class AiBridge_SofDispatcher
{
	static bool Apply(AiBridge_JsonEffect e)
	{
		if (!Replication.IsServer()) return false;
		if (!e || !e.spec) return false;
		Print(string.Format("[AiBridge] sof.Apply kind=%1 objective='%2' deniable=%3 (sidecar-driven)",
			e.spec.kind, e.spec.objective, e.spec.deniable));
		// Success = the queue moves on. The actual operator behaviour is driven
		// by the SOF squad lead's own ticks.
		return true;
	}
}
