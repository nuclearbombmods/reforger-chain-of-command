# LLM-driven NPCs in Arma Reforger — Design

Status: **draft, sections 1–3 + resolved decisions.** Agent model, action vocabulary, observation model, architecture, and milestones to follow.

**Design pivot (locked):** the LLM does *not* play individual soldiers. Stock Reforger AI handles all combat behavior (movement, cover, shooting, reload, casualty response). The LLM plays the **command and control structure** — squad leaders, platoon COs, company COs, battalion CO. Their job is to win the war: read the situation, form a plan, push orders down the chain, react when the plan breaks, report up.

---

## 1. Vision

This is not a combat-AI upgrade. It is **emergent command-and-control theater**: a director's-chair sandbox where two opposing chains of command — each a handful of named officers with their own dispositions, biases, and incomplete information — fight a war. You watch from above. The *show* is the chain of command thinking out loud: orders going down, sitreps going up, peer coordination across flanks, commanders second-guessing themselves and each other. The firefight is the consequence, not the focus.

Nearest analogues:

- *Crusader Kings* battles, but real-time and in 3D — characters with personalities making decisions that cascade.
- *Command: Modern Operations* with a live narrative layer — operational decisions, but you can hear the commanders argue.
- The director's-room scenes in any good war film, made live and procedural.

What it is **not**:

- Better aimbots / harder soldiers. Stock Reforger AI fights; we don't touch it.
- A scripted scenario tool. There are no preauthored beats. Commanders make their own beats.
- A chatbot demo. Every utterance is grounded in a commander's situation, persona, intel, and chain.

---

## 2. Pillars (the things that say "no")

1. **Persona is sacred.** Behavior must be consistent with who the character is. A coward runs. A fanatic dies in place. The LLM cannot quietly trade persona for tactical optimality — if it does, it is a bug.
2. **Memory is causal.** What happened ten minutes ago shapes what happens now. A sergeant who watched a private freeze under fire treats that private differently for the rest of the session.
3. **Reflex stays scripted.** Stock BTs handle "I just got shot, dive for cover." The LLM operates at *intent* — orders, plans, decisions, conversation. We do not let the LLM choose to flinch.
4. **Spectator-first legibility.** Every cognitive tick must produce something the director can perceive: a callout, a line of dialogue, a status change, a thought. Nothing happens in private.
5. **Latency is forgiving.** AI vs AI with a spectator means 1–5 second cognition cycles cost us nothing. We spend that budget on richer reasoning, not faster reactions.

These five constraints are the load-bearing parts of the design. Every later decision (action vocabulary, memory model, architecture) should be checked against them.

---

## 3. Gameplay scenarios

Two concrete sessions. Scenario A is the v1 target. Scenario B is the north star — useful for not architecting ourselves out of it, but not what we build first.

### Scenario A — "The Push" *(v1 target, ~50 v 50, ~1 hour)*

A single battalion-sized exchange in Conflict mode. Soviet side, ~50 soldiers, hierarchy:

- **Maj. Sokolov** — battalion CO. Cautious, two campaigns behind him, distrusts higher's intel.
- **Cpt. Ivanov** — 1st company, the assault element. Aggressive, wants promotion.
- **Cpt. Reznikov** — 2nd company, the holding element. Solid, by-the-book.
- 5–6 platoon leaders under each company, ~10 squad leaders.

NATO side: structurally symmetric, different personas.

**Beat 1 — Plan.** Sokolov reads the situation board (only what scouts have reported so far): NATO holds the bridge, strength unknown, a single sighting of an APC. He issues commander's intent: "secure the bridge by 1300, prevent NATO crossing of the river." He gives Ivanov the assault, Reznikov the screen.

**Beat 2 — Friction.** Ivanov's lead platoon takes heavy fire approaching the bridge. Platoon leader Vasiliev sends a sitrep up: "heavier than expected, two casualties, request reinforcement." Ivanov has a choice: commit reserves now, ask Sokolov for help from 2nd company, or push through. He pushes through — that fits his persona — but radios Sokolov for situational awareness.

**Beat 3 — Fog of war bites.** Sokolov, working from sitreps several minutes old, doesn't yet know NATO has reinforced. He greenlights Ivanov's push. Two minutes later, fresh sitreps from Reznikov's flank report NATO armor moving south — they're flanking. Sokolov now has to make a hard call: pull Ivanov back (waste the lives already spent), or commit Reznikov to block the flank (loses the screen).

**Beat 4 — Resolution.** Whatever Sokolov decides, the cost is paid in soldiers who don't come back, and replacements arrive slowly. The decision propagates: Reznikov gets the order, has his own reaction ("the screen will collapse if we move"), pushes back up the chain ("acknowledged, but request reconsideration"). Sokolov holds firm or relents — in character.

**The director's view.** Map view with fog-of-war respected per faction. A comms panel shows the chain — orders down, sitreps up, lateral coordination — as a scrolling captioned log. Each commander's internal monologue is a faint italic line, director-only ("*the kid is in over his head — but if I pull him out now Belov hears about it*"). You don't intervene. You watch the war happen.

### Scenario B — "The Campaign" *(north star, ~500 v 500, hours, slow replenishment)*

Full-scale Conflict mode. Two battalions of ~500 each. The session runs for hours. Replenishment is slow — measured in tens of minutes per soldier — so casualties carry real weight and a battalion at 60% strength fights differently than one at 95%. Commanders carry memory across the whole session: the colonel who lost his 1st company on a bad attack at hour two is more conservative at hour six. The other side's CO has learned what time of day this colonel pushes. Engagements happen in sequence across a wide map; not all 1000 men fight at once.

This is the upper bound. It requires durable session memory, careful compute budgeting (~140 commanders across both sides), real solutions for Reforger's AI count limits, and a stable replenishment model. v1 does not attempt this. It exists in the doc so we know where we're going.

### What scenarios are explicitly **not**

- "The AI does the optimal tactical thing." Bad calls made in character are the *product*, not a bug.
- "The director plays one side." You watch. If you want to play, that's a different game.
- "Every commander has equally rich inner life." Higher-rank commanders get more cognitive budget per tick. Squad leaders mostly execute.

---

## Resolved decisions

These are settled and downstream sections will assume them.

| # | Decision | Choice |
|---|---|---|
| D1 | LLM-cognized roles | Squad leader and up the chain (squad → platoon → company → battalion) |
| D2 | Fog of war | Only what has been reported to / observed by the commander personally |
| D3 | Game framing | Conflict mode (use existing capture points, supply lines, vehicles) |
| D4 | Director's seat | Silent observer above the chain — no intervention |
| D5 | Comms surfaces | Two channels: in-fiction comms (radio + face-to-face, captioned for director) + internal monologue (director-only) |
| D6 | Per-commander cognition | Reactive — commanders wake on events (sitrep in, order in, contact, named in comms) and tick at a rank-appropriate cadence while awake; idle otherwise |
| D7 | Scale target | v1: ~50 v 50, ~1 hr. North star: ~500 v 500, multi-hour. |
| D8 | Replenishment | Slow — casualties carry weight. Mechanism TBD (see open tensions) |
| D9 | Soldier-layer cognition | None. Stock Reforger AI handles everything below squad leader. |

---

## Open design tensions (to resolve before section 4)

The scale target and chain-of-command pivot opened a new set of questions. These shape the agent model and the architecture and should be settled before the verb design.

1. **Compute budget at scale.** At 500 v 500 there are ~140 commanders total (roughly 50 squad leaders + 15 platoon + 4 company + 1 battalion, per side). Even with reactive cognition, peak activity during a major engagement could spike to dozens of concurrent LLM calls. Local Ollama on the Mac will not do 140 req/s; it will plausibly do 5–20 req/s sustained. Resolution options:
   - **Tiered models.** Squad leaders use a tiny model (1–3B) with a tight verb set. Battalion CO uses something larger for strategy. Different latency budgets per rank.
   - **Strict event-driven cognition.** Idle commanders cost zero. A squad leader executing standing orders makes zero LLM calls until something changes. This is probably necessary regardless of tiering.
   - **Compute headroom.** v1 targets 50 v 50 (~15 commanders/side) which fits comfortably. We don't need to solve 500 v 500 compute in v1, only avoid architecting ourselves out of it.

2. **Reforger AI count ceiling.** Vanilla Reforger Conflict mode is known to struggle past a few hundred AI on a single server. 1000 stock AI soldiers is at or past the ceiling. Strategies that may be needed for the north star:
   - **LOD-style soldier abstraction.** Squads not currently in or near combat are simulated as stats (strength, ammo, morale) rather than as bodies in the world. They re-materialize when engaged.
   - **Sequenced engagements.** The 1000 men don't all fight simultaneously; the campaign is a sequence of engagements with the rest idle in garrison.
   - **Sharded server.** Multiple Reforger server instances each running one engagement, the campaign state lives in the sidecar. Largest hammer; probably overkill for v1 and even v2.
   This is independent of the LLM problem and worth verifying empirically on a Windows box before committing to 500 v 500 publicly.

3. **Conflict mode integration depth.** Reforger Conflict ships with its own simple faction AI (capture-this-point logic). Options:
   - **Override** — disable Conflict's faction AI entirely, our LLM commanders pick objectives from Conflict's existing capture-point list and direct AI groups.
   - **Augment** — Conflict's AI continues to set baseline objectives, our commanders override or refine them.
   Override is cleaner; augment is less work but the two systems will fight each other.

4. **Replenishment mechanics.** "Slow replenishment" needs to mean something concrete. Open questions: where do new soldiers spawn (HQ base, nearest friendly base, any friendly base)? Are they assigned to depleted squads automatically, or does a commander request them? Do they arrive as green/fresh personas, or filled in as generic? Conflict mode already has a respawn system tied to bases and supply — we probably slow it down and feed it through the commander's request loop.

5. **Reporting fidelity (fog of war implementation).** D2 says "only what has been reported." Concretely, a commander's situational awareness is built from:
   - What he himself can see / hear locally.
   - Sitreps received from subordinates.
   - Lateral comms from peer commanders.
   - Orders / intel pushed down from his superior.
   This means stock soldiers / squad leaders must *emit* observations into the comms stream. A squad leader is in the squad (LLM-controlled), so his observation feed = what his squad's stock-AI soldiers have visually detected (we read this from the AIGroup's perception). He decides what's worth reporting up. This is clean but requires that we surface the squad's perception data to its LLM leader at each tick.

6. **Persistent state across long sessions.** The north star is multi-hour. Memory must survive. v1 sidecar memory can be a `Map<commanderId, History>` in process; for the north star we'll want at least SQLite on the sidecar so a server restart doesn't wipe a 6-hour campaign.

---

## 4. Agent model (commander)

A commander is the unit of LLM cognition. Everything below squad leader is stock AI and has no agent model in our sense. Each commander has the following components.

### 4.1 Identity

Static for the session. Set at scenario creation.

- `id`, `name`, `rank` (`squad_lead` | `platoon_lead` | `company_co` | `battalion_co`), `faction`.
- `unit_id` — which game-side AIGroup (or aggregate of groups) they command.
- `parent` — the commander they report to. Null for battalion CO.
- `subordinates` — list of commander ids who report to them.
- `peers` — commanders at the same rank in the same parent (for lateral comms).

### 4.2 Persona

Five discrete axes, each on a -2 to +2 scale, plus a short free-text flavor note. The axes were chosen because each produces *visibly distinguishable* decisions in scenarios we care about. They aren't a model of leadership theory — they're handles for the LLM to grip.

| Axis | -2 ↔ +2 | Affects |
|---|---|---|
| **Aggression** | cautious ↔ aggressive | Speed and scale of commitment, attack vs. defend bias |
| **Information caution** | reckless ↔ paranoid | How much intel/confirmation required before deciding; recon-first vs. act-on-sighting |
| **Chain trust** | skeptical ↔ obedient | Push-back rate on orders received, micromanagement rate of subordinates |
| **Casualty tolerance** | low ↔ high | Willingness to pay in lives for an objective |
| **Tempo** | methodical ↔ fast | Cognitive cadence; willingness to act on partial info; tolerance for delay |

`flavor` is a free-text line for color the axes can't capture ("former NCO, distrusts officers from the academy"). It goes into the prompt verbatim.

Persona is mostly static but can drift slightly across a long session — a commander whose attacks fail repeatedly might creep toward cautious. Drift is one of the few things a commander's tick can do to its own state (and only by small steps).

### 4.3 Memory

Three layers, each pruned by different rules.

- **Episodic log.** Time-ordered events the commander participated in or witnessed (orders sent/received, sitreps, decisions, engagements). Recent events are kept verbatim; older events are summarized into a short paragraph per N minutes; very old events are dropped unless tagged important.
- **Impressions.** A one-liner per other commander the agent has interacted with. ("Ivanov pushes too hard. Last engagement he lost a squad rushing the bridge.") Updated by short LLM calls when an interaction produces something noteworthy.
- **Enemy patterns.** A short list of observations about how the other side fights. ("They reinforce the bridge crossing every time. They don't move armor before noon.") Populated opportunistically.

In v1, all three live as in-memory JS structures on the sidecar. For the north star (multi-hour campaigns), they back to SQLite so a server restart doesn't lose six hours of war.

### 4.4 Intel / situational awareness

This is the commander's *belief state about the world*. Per D2, it is built only from things the commander has been told or has personally witnessed — never from ground truth.

- **Enemy contacts.** Each contact carries `who_reported_it`, `when`, `where`, `what` (composition estimate, confidence), and decays — old reports become stale and uncertain.
- **Friendly status.** For each subordinate unit: last reported position, strength, ammo/fuel if known, posture, current task. Built from incoming sitreps. Also decays.
- **Active orders.** Orders this commander has issued that are still in flight, with their assumed status ("Vasiliev's platoon is en route to the bridge — last sitrep 3 min ago").
- **Standing intent.** The most recent commander's intent received from their superior. ("Secure the bridge by 1300; prevent NATO crossing.")

Intel is rebuilt continuously from the incoming comms stream. The commander's prompt at decision time sees a *summary* of intel, not the raw event log — summarization is itself a small LLM call (cheap model) run when intel changes meaningfully.

### 4.5 Internal state

Three game-mechanical values that bias decisions without being persona.

- **Stress** (0–100). Rises with bad news (casualties, orders ignored, contact at unexpected location); decays slowly with quiet time. High stress narrows the verb set (the prompt nudges toward conservative, reactive choices) and shortens monologues.
- **Confidence** (0–100). Rises with successful operations; falls with failure. Adjusts effective aggression up or down a notch.
- **Fatigue** (0–100). Long-campaign only. Slows cognitive cadence and degrades decision quality.

These are not exposed directly to the LLM as numbers — they are translated into prompt modifiers ("you are exhausted and just lost a platoon") so the model reasons about feelings, not stats.

### 4.6 What "wake" means (per D6)

Idle commanders cost zero LLM. A commander enters the *awake* state when any of:

- A sitrep, order, or peer comm directed at them arrives.
- A unit under their command takes contact or sustains casualties.
- They are named in another commander's comms.
- A timer fires (rank-appropriate: battalion CO ticks every 5 min minimum just to take stock; squad lead has no idle timer).

Awake commanders tick at a rank-appropriate cadence (squad lead: ~5–15s, platoon: ~15–30s, company: ~30–60s, battalion: ~60–120s). After ~30s with no event and no pending action, they sleep.

---

## 5. Action vocabulary

This section defines the contract between sidecar and mod: what a commander's "decision" looks like, and what verbs are available at each rank.

### 5.1 Tick output shape

Every awake tick produces exactly one decision object:

```jsonc
{
  "monologue": "the kid is in over his head — but I have no better option",
  "say": [
    { "channel": "company_net", "audience": ["Vasiliev"],
      "content": "Push through. 2nd platoon will cover your flank." }
  ],
  "commands": [
    { "verb": "issue_order", "target": "Vasiliev_platoon",
      "spec": { "task": "assault", "objective": "BR-01", "by": "+5min",
                "engagement": "weapons_free", "coordination": "with 2nd_plt" } }
  ],
  "state_updates": {
    "stress_delta": +5,
    "impression_update": { "Vasiliev": "still too aggressive. May need closer supervision." }
  }
}
```

Rules:

- `monologue` is **always present**, even on otherwise-empty ticks. It's the spectator-first lever from Pillar 4 — silent thinking is invisible, invisible isn't a show.
- `say` is zero or more comms utterances. Each names a channel and audience. Captioned to the director.
- `commands` are the structured verbs that actually affect the game. Most ticks have zero; major decisions have one or two. The schema is validated on the sidecar before being forwarded to the mod.
- `state_updates` is the small set of things a tick can change about the commander's own state (drift impressions, log the tick's stress impact). Bounded by clamps.

Empty-ish tick (no comms, no commands, just thinking): `monologue` only, `say: []`, `commands: []`, `state_updates: {}`. That's allowed and common.

### 5.2 Comms channels (`say.channel`)

Channels determine who hears the line. Each commander has access to a fixed set based on their position.

| Channel | Who's on it | Used by |
|---|---|---|
| `squad_net` | Squad leader ↔ his soldiers (face-to-face / squad radio) | Squad lead |
| `platoon_net` | Platoon lead ↔ his squad leads | Platoon lead, squad leads |
| `company_net` | Company CO ↔ his platoon leads | Company CO, platoon leads |
| `battalion_net` | Battalion CO ↔ his company COs | Battalion CO, company COs |
| `lateral` | Peer-to-peer (e.g. Cpt. Ivanov calling Cpt. Reznikov direct) | Anyone, when situation warrants |
| `direct` | Private one-to-one, named audience | Anyone |

The director sees all channels, in a single captioned scrolling log color-coded by channel.

### 5.3 Verb sets by rank

Verbs are inherited downward — anything a squad lead can do, a platoon lead can also do. Each rank adds a few.

#### Squad lead (the most tactical)

The squad lead executes the platoon lead's orders. Their decisions are *how*, *when to report*, and *whether to push back*.

- `set_squad_waypoint(point, urgency)` — pick a specific destination consistent with the order. Translates to an `AIWaypoint` on the game side.
- `set_squad_posture(mode)` — `assault | hasty_defense | dug_in | road_march | concealed_movement`. Maps to existing Reforger BT modes.
- `set_engagement(mode)` — `hold_fire | weapons_free | engage_known | self_defense_only`.
- `report_contact(content, urgency)` — push a contact report up the chain. High urgency interrupts the platoon lead's tick.
- `report_sitrep(content)` — routine situation report to platoon lead.
- `respond_to_order(response, reason?)` — `comply | clarify | refuse`. Refusals must include a justification; the platoon lead's next tick is woken by the refusal.
- `request_support(kind, content)` — `fire | reinforce | medevac | resupply`.

#### Platoon lead (squad-lead verbs +)

Translates company intent into squad orders, coordinates squads.

- `issue_order(target_squad, spec)` — see 5.4 for `spec` shape.
- `set_platoon_intent(content)` — short text broadcast to all his squads. Each squad lead's next prompt sees it.
- `delegate(target_squad, scope)` — explicit "you decide" — useful when platoon lead can't centrally direct.

#### Company CO (platoon-lead verbs +)

- `set_intent(content)` — commander's intent published to all subordinate platoons.
- `commit_reserves(unit, mission)` — explicit reserve commitment, separate from `issue_order` because it changes the company's posture (no more reserves to throw).
- `request_intel(area, asset)` — direct a scout/recon asset to a given area.

#### Battalion CO (company-CO verbs +)

- `set_phase(phase_name, content)` — operational phase shift ("we are now defending"). All subordinate commanders' next prompts see the phase change.
- `coordinate_with_peer(peer_id, content)` — really lateral comms but at the operational level; included for parity even though it duplicates `say(channel="lateral", ...)`. The structured version generates a "this is a formal request" framing.

### 5.4 Order spec

The `spec` field on `issue_order` and similar verbs is the structured intent. All fields optional except `task`.

```jsonc
{
  "task": "assault" | "defend" | "hold" | "screen" | "scout" | "withdraw" | "support" | "resupply",
  "objective": "<capture-point-id | grid-ref | named-feature>",
  "by": "+5min" | "1300" | "on_order",
  "engagement": "hold_fire" | "weapons_free" | "engage_known" | "self_defense_only",
  "coordination": "<free text — 'with 2nd_plt', 'after 1st_plt is in position'>",
  "priority": "routine" | "priority" | "immediate",
  "free_text": "<short clarifying note from the issuer>"
}
```

The free_text field is escape valve for nuance the structured fields can't capture. Sidecar validates structured fields, passes free_text through unchanged.

### 5.5 How commands hit the game

Per D9, the mod doesn't have an LLM agent on the soldier side. Commands translate to Reforger primitives:

- `set_squad_waypoint` → `AIWaypoint` placed on the squad's `AIGroup`.
- `set_squad_posture` → set the relevant Behavior Tree mode / order combat profile on the AIGroup.
- `set_engagement` → engagement rules on the AIGroup.
- `issue_order` issued by a platoon lead to a squad → arrives at the squad leader's tick as an *event*. The squad leader's LLM call decides how to execute, then emits squad-level verbs that translate as above.

In other words: orders flow as *messages between commander agents*, not directly to soldiers. Only the squad lead's verbs touch the AIGroup. This keeps a single integration point with the Reforger AI system.

### 5.6 Validation and refusal

The sidecar validates every command before forwarding to the mod:

- Schema (correct fields, correct value ranges).
- Authority (a platoon lead can't issue orders to another platoon's squads).
- Sanity (an objective must exist on the current map; a target unit must be alive).
- Sanity-of-self (a commander can't issue contradictory orders within a single tick).

Validation failures generate a self-monologue line for the next tick ("I almost ordered Vasiliev to two places at once — focus") and the command is dropped. We do not silently fix the command; the dropped command's absence is itself an event the commander reacts to.

---

## 6. Observation model

What a commander's tick prompt actually sees. Constructed by the sidecar from the commander's belief state — never from ground truth, per D2.

### 6.1 Common across all ranks

- **Self.** Identity (name, rank, unit), persona axes (rendered as a short prose description, not numbers), flavor note, internal state translated to feeling ("you are tense and just received bad news").
- **Wake reason.** Why this tick is happening. One short line: *"sitrep from Vasiliev: 2 casualties at the bridge, requesting reinforcement."* This is the most important part of the prompt — it frames the whole decision.
- **Intel summary.** Current beliefs, summarized to prose: known enemy contacts with age and source, known friendly status, active orders out, standing intent from above.
- **Recent comms.** Last ~15 entries from channels the commander is on, with timestamps and speakers.
- **Memory excerpts.** Impressions of any commanders mentioned in the wake reason or recent comms. Up to 3 relevant enemy patterns.
- **Time.** Session elapsed; in-game time; time since the most recent prior decision.
- **Action contract.** The verb set available to this rank, as the JSON schema Ollama uses to constrain output.

### 6.2 Rank-specific additions

- **Squad lead only:** *AIGroup perception feed* — what his soldiers can currently see (contacts, last seen positions, recent fire taken). This is the only place ground-truth-ish data enters the system, and it enters only at the bottom of the chain. Squad lead decides what's worth reporting up.
- **Platoon lead +:** none beyond common.
- **Company CO +:** map of Conflict mode capture points with current status (held / contested / unknown).
- **Battalion CO +:** strategic resources available — reserves remaining, supply state from Conflict, current replenishment rate.

### 6.3 What is deliberately excluded

- **Ground truth enemy positions.** A commander never sees the enemy's actual state, only what's been reported.
- **Other-side comms.** Even the lateral channel doesn't bridge factions.
- **Stock-AI internal state.** A platoon lead doesn't see "soldier 7's ammo is at 12 rounds" unless his squad lead reported it.
- **Numerical persona / stress values.** Translated to prose before reaching the prompt.

### 6.4 How observations are gathered

- Mod side emits **events** into the sidecar: a sitrep arrived, a contact was reported, an AI soldier was killed. These update the relevant commander's belief state immediately.
- For squad leaders, the mod also includes a periodic perception snapshot (the AIGroup's current detected-targets list) as part of the wake observation.
- The sidecar holds belief state; the mod holds ground truth. They never directly share — the sidecar pulls only the slice of ground truth the commander is allowed to see (via squad lead perception, sitreps from below, comms received).

---

## 7. Constraints

Concrete budgets to size the build against. These are targets, not guarantees.

### 7.1 Latency per rank

How fast a commander's tick needs to round-trip before the show feels broken.

| Rank | Target | Hard ceiling | Rationale |
|---|---|---|---|
| Squad lead | 1–3 s | 5 s | Tactical; soldiers in contact are waiting on orders |
| Platoon lead | 3–10 s | 20 s | Coordinating squads; some delay is realistic |
| Company CO | 5–20 s | 60 s | Operational tempo; pauses to think are in character |
| Battalion CO | 10–30 s | 120 s | Strategic; long deliberation is fine, even desirable |

### 7.2 Compute headroom

At the **v1 target (50v50)**: ~15 commanders/side, ~30 total. Peak concurrent activity during a major engagement: ~10 commanders. Local Ollama with `llama3.2:3b` handles this comfortably.

At the **north star (500v500)**: ~70 commanders/side, ~140 total. Peak concurrent: 40–60. Local Ollama on a single Mac will not sustain this. Required strategies (not committed in v1):

- **Model tiering.** Squad lead = 1B model (fast tactical reactions). Platoon/company = 3B–7B. Battalion = larger/hosted. Lower ranks are the bulk of the call volume but need the least sophistication.
- **Stricter event-driven cognition.** Idle commanders cost zero. Routine tick-just-to-take-stock for battalion CO is the only timer-driven wake; everything else is event-driven.
- **Possibly: hosted model for high-rank cognition.** Battalion CO is one call per few minutes, smartness matters most — Claude Haiku or similar makes sense at that level even with local-first elsewhere.

### 7.3 Token budgets (target, not ceiling)

| Rank | Input | Output |
|---|---|---|
| Squad lead | ~500 | ~150 |
| Platoon lead | ~800 | ~250 |
| Company CO | ~1500 | ~400 |
| Battalion CO | ~2500 | ~500 |

Memory excerpts and recent comms are the main input-size variable. Aggressive summarization (cheap separate LLM call when intel changes meaningfully) keeps these stable.

### 7.4 Per-commander state size

In-memory state for v1: a few KB per commander. At 50v50 that's <100 KB; at 500v500 it's a few MB — trivial to hold in process. SQLite persistence becomes useful at multi-hour sessions, not for size reasons.

---

## 8. Technical architecture

### 8.1 Components

```
┌─────────────────────────────────────────┐
│  Windows: Arma Reforger + mod           │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │  CommanderRegistry              │    │
│  │  (maps AIGroup → commanderId)   │    │
│  └─────────────────────────────────┘    │
│  ┌─────────────────────────────────┐    │
│  │  CommanderControllerComponent   │    │
│  │  per commanded AIGroup          │    │
│  │   - tick scheduler              │    │
│  │   - observation collector       │    │
│  │   - command executor            │    │
│  └─────────────────────────────────┘    │
│  ┌─────────────────────────────────┐    │
│  │  CommsRouter                    │    │
│  │   - routes "say" by channel     │    │
│  │   - generates captions          │    │
│  │   - emits to director UI        │    │
│  └─────────────────────────────────┘    │
│  ┌─────────────────────────────────┐    │
│  │  CommanderEventBus              │    │
│  │   - wakes on events             │    │
│  └─────────────────────────────────┘    │
└──────────────────┬──────────────────────┘
                   │ HTTP/JSON (LAN or Tailscale)
                   ▼
┌─────────────────────────────────────────┐
│  Mac: Sidecar (Node + Hono + Zod)       │
│                                         │
│  POST /commander/:id/tick               │
│  POST /commander/:id/event              │
│  GET  /director/comms (SSE)             │
│  GET  /director/state                   │
│                                         │
│  Per-commander state (Map for v1)       │
│   - identity, persona, memory           │
│   - intel / belief state                │
│   - internal state                      │
│                                         │
│  Prompt builder (per rank + view)       │
│  Action validator (Zod + authority)     │
│  Memory summarizer (cheap LLM)          │
└──────────────────┬──────────────────────┘
                   │ Local HTTP (11434)
                   ▼
┌─────────────────────────────────────────┐
│  Mac: Ollama                            │
│   - llama3.2:3b (default)               │
│   - JSON-schema constrained output      │
└─────────────────────────────────────────┘
```

### 8.2 Mod-side responsibilities (Enfusion Script)

- `CommanderRegistry` — at scenario load, designates which `AIGroup`s have LLM commanders and assigns each a `commanderId`. Records the chain (subordinate → parent) once.
- `CommanderControllerComponent` (one per commanded `AIGroup`) — owns the tick lifecycle. On wake, collects observation (own state, AIGroup perception for squad leads, current orders), POSTs to sidecar, applies returned decision: executes `commands` via `OrderExecutor`, dispatches `say` lines via `CommsRouter`.
- `OrderExecutor` — translates structured commands into Reforger AI primitives. The only place `AIWaypoint` / `AIOrder` / posture changes get applied. Lives on squad-lead controllers; higher-rank `issue_order` commands instead emit *events* to the sidecar for the target commander.
- `CommsRouter` — every `say` produces (a) an in-game radio/voice effect if the channel is in-fiction, (b) a caption entry routed to the director UI. Faction-scoped (no cross-faction leakage).
- `CommanderEventBus` — emits wake events to the sidecar: sitrep received, order received, contact, casualty, named in comms.
- `DirectorOverlay` (optional v1, required for full experience) — in-game UI showing comms log, intel snapshot per commander, current orders. v1 acceptable substitute: external web dashboard served by the sidecar.

### 8.3 Sidecar responsibilities (Node + Hono + Zod)

- **Endpoints.** `POST /commander/:id/tick`, `POST /commander/:id/event`, `GET /director/comms` (SSE), `GET /director/state`, `POST /scenario/init` (sets up all commanders for a session).
- **State store.** In-process `Map<commanderId, CommanderState>` for v1. Snapshot to disk on a timer for crash recovery. SQLite when north-star sessions become real.
- **Prompt builder.** One function per rank that takes a `CommanderState` and recent events and renders the system+user prompt. Templates kept in `prompts/` as plain `.md` files for hot-edit during dev.
- **Action validator.** Zod schema per verb generates the JSON schema passed to Ollama's `format` parameter. After Ollama responds, a second pass checks authority (rank can issue this verb to this target) and sanity (target exists, objective on map, no self-contradiction within the tick).
- **Memory summarizer.** When the episodic log exceeds a threshold or intel materially changes, a cheap separate LLM call summarizes recent events into a paragraph and prunes the verbatim log.
- **Director feeds.** Every `say` and every `commands` outcome is published to the SSE stream consumed by the director UI.

### 8.4 The pure-fiction contract

The sidecar never sees ground truth. The mod never builds prompts. The interface between them is:

- Mod → sidecar: *observations and events* (what this commander knows, what just happened to him).
- Sidecar → mod: *decisions* (what this commander does and says).

This separation matters because: (a) it makes fog of war structurally enforced rather than convention; (b) the mod stays dumb and stable while prompts iterate fast on the sidecar; (c) we can swap the cognitive backend (Ollama → Claude Haiku for top ranks, or a custom fine-tune) without touching the mod.

### 8.5 Unknowns to verify before building

Status as of M0:

- ✅ **Reforger Linux dedicated server perf under Rosetta 2.** Resolved. Steady 60 FPS (server cap) with **~1250 AI** auto-spawned by Conflict on Everon, frame avg 16.7 ms, max ~25 ms, ~4.5 GB RAM. We're at least 6× past the AI count threshold I was sizing against; no perf headroom concerns at v1 scale.
- ⏳ **`RestContext` sustained throughput (~10 req/s).** Untested. Cannot test until mod actually loads (see below). Low-priority risk — we only need ~10 req/s, well below what an async HTTP client should sustain.
- ⚠️ **Enfusion-mod outbound HTTP from a server-loaded mod.** **Partially.** A hand-rolled addon directory is *parsed* (engine reads the `.gproj`, mounts the dir, compiles the `.c` scripts), but the engine fails to initialize the game when actively loaded via `-addons` — almost certainly because there's no `resourceDatabase.rdb`, which is generated by Enfusion Workbench at build time. Definitive answer to the HTTP-out question requires building the mod via Workbench (Windows-only) first. Deferred to M1.
- ⏳ **`AIGroup` perception exposure.** Untested. M1 work.
- ⏳ **`AIWaypoint` + posture programmatic control fidelity.** Untested. M1 work.

**Operational knowledge gained in M0** that wasn't in the design:

- **SteamCMD segfaults under Rosetta** inside the container. The working pattern is: SteamCMD natively on the macOS host (with `+@sSteamCmdForcePlatformType linux`) downloads the server files; container bind-mounts them and skips the in-container SteamCMD update via a one-line entrypoint override.
- **`config_editor.py` in the sknnr image can update existing JSON keys but not add new ones**, so `publicAddress` has to be inserted directly into `ServerConfig.json` (the default example config doesn't include it). One-line Python edit; restart picks it up.
- **`rcon.address` is schema-required** even for dev where RCON isn't used. Must be set via `RCON_ADDRESS` env var.
- **Hand-rolled addons cannot be loaded with `-addons` on the server** — they must be built via Enfusion Workbench first to generate `resourceDatabase.rdb`. Bare presence in the workshop dir is fine; active load is what breaks.

### 8.6 Deployment (v1)

Concrete machine layout:

```
┌──────────────────────────────────────┐         ┌─────────────────────────────────────────────────┐
│  Windows PC                          │         │  Mac Studio                                      │
│  (RTX 5090, i9 24-core)              │         │                                                  │
│                                      │         │  ┌────────────────────────────────────────────┐ │
│  Arma Reforger client                │◄────────┤  │  Docker                                    │ │
│   - Game Master view                 │ LAN     │  │   ┌────────────────────────────────────┐   │ │
│   - Connects to server on Mac        │ (game   │  │   │  Reforger Linux dedicated server   │   │ │
│   - Director's window into the world │  port)  │  │   │   (x86_64 under Rosetta 2)         │   │ │
│                                      │         │  │   │   - Conflict mode                  │   │ │
└──────────────────────────────────────┘         │  │   │   - Our mod                        │   │ │
                                                 │  │   │   - RestContext → 127.0.0.1:8787   │   │ │
                                                 │  │   └────────────────────────────────────┘   │ │
                                                 │  └────────────────────────────────────────────┘ │
                                                 │                                                  │
                                                 │  Sidecar (Node + Hono)                           │
                                                 │   - Listening on 127.0.0.1:8787                  │
                                                 │   - Calls Ollama on 127.0.0.1:11434              │
                                                 │                                                  │
                                                 │  Ollama                                          │
                                                 │   - llama3.2:3b                                  │
                                                 │   - 127.0.0.1:11434                              │
                                                 └─────────────────────────────────────────────────┘
```

Notes:

- **Everything server-side is on the Mac Studio.** The Windows PC is just a game client.
- **Mod-to-sidecar is localhost.** The mod's `RestContext` posts to `http://127.0.0.1:8787`. No LAN hop, no firewall, no Tailscale.
- **Sidecar-to-Ollama is localhost.** Same box, no overhead.
- **Windows-to-Mac is a vanilla Reforger client-to-server connection** over LAN. Nothing custom.
- **The mod sees its own host as "localhost"** even though the player is on a different machine — that's fine, the mod runs in the server process.

This topology means the entire AI cognition pipeline lives on one box. Simpler to operate, snapshot, and restart. The risk concentration is benchmark-able and addressed by §8.5.

---

## 9. Milestones

Each milestone is a vertical slice — playable / watchable end-to-end. Later milestones build on earlier ones; we don't stage horizontal layers.

### M0 — "It runs" (load-bearing prereq)

Stand up the deployment described in §8.6 and benchmark before any mod work starts. Specifically:

- Reforger Linux dedicated server in Docker on the Mac Studio. Verify it boots, loads a Conflict scenario, accepts a connection from the Windows client.
- Sidecar (Node + Hono) running on the Mac, responding on `127.0.0.1:8787` to a smoke endpoint.
- Ollama running on the Mac, `llama3.2:3b` pulled, responding on `127.0.0.1:11434`.
- AI count perf curve on the Mac: spawn `{10, 50, 100, 200}` AI in Conflict and measure server tick rate / frame timing.

**Done when:** the Windows client connects to the Mac server, plays a vanilla Conflict scenario with 100 AI at acceptable performance, and we have a benchmark curve to size against M4/M5/M6.

If the curve looks bad at 50 AI, the deployment topology has to change before M1 starts.

### M1 — "It moves" (1–2 weeks, after M0)

The smallest end-to-end loop. One `AIGroup` in Game Master, a `CommanderControllerComponent` attached, the sidecar returns a single hardcoded "go to this point" response. No LLM yet. The point is to prove the round-trip and the remaining unknowns in §8.5.

**Done when:** a Game Master operator can place a squad, the sidecar sends a waypoint, the squad moves there.

### M2 — "It talks" (1–2 weeks)

Replace the hardcoded sidecar with Ollama + a real prompt. One squad lead, persona, memory in-process. Full tick output (monologue + say + commands). Director UI is a web page showing the comms log. No platoon/company above yet.

**Done when:** you can watch a single squad behave in character on patrol. The radio chatter and monologue make sense given the persona. Commands translate to AI behavior.

### M3 — "Chain of command" (2–3 weeks)

Two-tier hierarchy: one platoon lead, three squad leads under him. Orders flow down (platoon → squad), sitreps flow up. Memory and impressions across the chain. Single faction, no enemy yet — just a patrol with the platoon lead reacting to its own squads.

**Done when:** the platoon lead issues an order, a squad lead in character either complies or pushes back, and the resolution is visible on the director's comms log.

### M4 — "First battle" (3–4 weeks)

Both factions LLM-led. One company per side. Conflict mode on a small map with one or two capture points. Fog of war working — each side's intel is built only from its own sitreps. Replenishment off; one engagement, sudden death.

**Done when:** Scenario A ("The Push") plays out without scripting. A spectator can watch the two chains of command fight a battle, hear them think and argue, and feel the war unfold from above.

### M5 — "Full battalion" (4–6 weeks)

Scale to ~50v50 with all four ranks. Replenishment mechanic in. Longer session (~1 hour). Stability and pacing pass — no commander goes silent, no infinite loops in the chain, no exhausted token budgets.

**Done when:** v1 target is reached. A director can start a session, walk away to make coffee, come back, and the war has continued sensibly in their absence.

### M6+ — "The Campaign" (open-ended)

The north star. 500v500, multi-hour, persistent state. Requires LOD-style soldier abstraction (independent of the LLM problem), model tiering, possibly sharded servers. This is its own phase, sized after M5 lands.

---

## 10. Phase 2 — sustained command theater (M7–M12)

M0–M6 lands a one-shot battle as character drama. Phase 2 turns the show into a *campaign*: multi-session, with staff officers between the brass and the comms firehose, deliberate information warfare, and commanders who remember each other across battles. This section supersedes the one-paragraph M6+ placeholder above.

### 10.1 The bundle

Phase 2 is the **A+C+D** scope-up from the scope menu: verticality, information warfare, and persistence. The three reinforce each other — careers (D) are flat without trust shifting between officers over time, and trust (C) is shallow without the higher echelons and political pressure (A) that make subordinate honesty consequential.

What Phase 2 deliberately *isn't*: branches of arms (B — air / armor / artillery), TTS / portraits / multi-seat director (E), doctrine asymmetry (F), or the multi-host compute fleet (G). Each is its own phase after M12.

### 10.2 Pillar extensions

The five pillars from §2 still hold. Phase 2 adds two:

6. **Reporting is unreliable by design.** Sitreps are *narratives*, not measurements. They distort as they pass up the chain. Ground truth lives only in the mod and the director-only forensic view. If we ever hand a CO clean data, it's a bug.
7. **History accumulates across sessions.** A commander who survived session 3 walks into session 4 with the same name, scars, and impressions of his peers. Continuity is structural, not narrative-only.

### 10.3 New agent types

Four new roles. None replace existing commanders — they sit *between* or *beside* them.

- **Staff officer (S-2 intel).** One per battalion+. Reads raw sitreps and intercepts; emits a periodic *intel brief* the CO actually reads. Persona axes from §4.2, weighted on **information caution** — a paranoid S-2 produces different briefs than a reckless one. Cheap model tier (~3B).
- **Political master.** One per faction. Civilian / general-staff voice from above the brass. Tick cadence slow (≥10 min). Single verb `set_strategic_objective(content, constraints)`. Constraints land as hard text in every subordinate CO's prompt and cannot be argued away on a single tick.
- **Named soldier.** Up to ~1 per squad, optional and LOD-gated (see §10.8 #4). The medic, the FNG, the gunner. Lightweight LLM (1B-class). Tiny verb set: `panic`, `freeze`, `drag_wounded`, `refuse_to_advance`, `report_up_chain`. Output is *episodic color* — the squad lead's wake reason can read "Doc froze when the LT got hit."
- **Civilian / non-combatant.** Mayors, refugees, journalists in the AO. Emit events into the comms graph; receive nothing. Generate moral-terrain pressure — a mayor's plea to spare the church becomes an event on the company CO's queue and a constraint the political master may later cite.

All four inherit the §4 agent model (identity / persona / memory / intel / internal state / wake rules) with role-specific defaults.

### 10.4 New verbs and channels

Extends §5 minimally.

| Verb | Available to | Purpose |
|---|---|---|
| `publish_intel_brief(content, confidence)` | Staff officer (S-2) | Replaces raw sitrep stream as CO's intel input |
| `flag_deception(intel_id, reason)` | S-2 | Mark received intel as suspect; persists as prompt hint |
| `set_strategic_objective(content, constraints)` | Political master | Top-level intent; constraints carry to every subordinate CO |
| `allocate_battalion(target, mission)` | Brigade / division CO | New tier above battalion |
| `comms_posture(level)` | Battalion+ | `open` / `restricted` / `blackout`. Trades intercept exposure for tempo |
| `plant_deception(content, channel, target)` | Battalion+ | Emit fake comms intended to be intercepted |
| `commit_to_feint(unit, fake_objective)` | Battalion+ | Sub-unit orders look real to subordinates; flagged truth-side |
| `panic` / `freeze` / `drag_wounded` / `refuse_to_advance` | Named soldier | Episodic friction at the rifleman layer |

New channel: `intercept` — a faction-scoped inbox of *the other side's* comms that landed in range with insufficient OPSEC. Visible only to the receiving side's S-2 by default.

### 10.5 New observation surfaces

- **Intel brief slot.** For battalion+ COs, the §6.1 "intel summary" block is replaced by *their S-2's most recent brief*, not raw sitreps. Raw sitreps still arrive but go through S-2 first.
- **Trust register.** Every commander carries a per-subordinate trust score (0–100). Rendered in prompts as prose ("Vasiliev has consistently overreported casualties — discount his last report"). Updated by an offline pass that compares historical reports against later ground truth or peer-corroborated reports.
- **Strategic constraints.** Top of every CO prompt below the political master shows the active strategic objective + constraints verbatim, marked non-negotiable.
- **Career sheet.** For persistent commanders, prompts gain a one-paragraph career summary (campaigns served, decorations, major failures, surviving peers). Generated by an end-of-session LLM pass and frozen until the next session.

### 10.6 Persistence model

In-process `Map<commanderId, State>` is retired at M11.

- **SQLite** for structured state: commander identities, personas, impressions, intel items, trust scores, campaign territory and attrition.
- **Embedding store** (sqlite-vec or similar, local) for episodic recall. Each tick's monologue + decision is embedded; prompt context retrieves top-K relevant past moments via cheap nearest-neighbor query.
- **Compression curve.** Verbatim events for the last N minutes; summary-per-engagement for the last session; summary-per-session for older. Drops nothing; just compresses.
- **Cross-session continuity.** Commander IDs are stable. KIA officers stay dead; successors inherit the role with a fresh persona but a memory of the predecessor through *other* officers' impressions.

### 10.7 Phase-2 resolved decisions

Extends the §3 table.

| # | Decision | Choice |
|---|---|---|
| D10 | LLM-cognized layer above battalion | Brigade + division CO. Corps / theater is out of scope until post-M12. |
| D11 | Political master count | Exactly one per faction. Slow tick. Not subject to refusal on a single tick. |
| D12 | Sitrep distortion mechanism | LLM rewrite at each hop up the chain, persona-conditioned. Director sees both truth and distortion. |
| D13 | Trust score model | Per-pair (commander × subordinate), 0–100, updated offline against ground truth + peer corroboration. Rendered to prompt as prose. |
| D14 | Cross-session persistence | SQLite for structured state, embeddings for episodic. Single local DB file. |
| D15 | KIA officer rule | Stays dead. Successor inherits role, never persona. Memories of the predecessor live on through other officers' impressions, not as ghost-reincarnation. |

### 10.8 Phase-2 open tensions

1. **Distortion budget.** Every sitrep up the chain costs an extra LLM call to rewrite. A platoon→company→battalion sitrep is 3 calls instead of 0. At 50 squads × frequent sitreps this could dominate the inference budget. Likely fix: only rewrite on persona-axis-meaningful sitreps; pass routine ones verbatim. Threshold TBD in M9.
2. **Trust updates vs. the pure-fiction contract.** Updating trust requires comparing reported-state to later-true-state. Sidecar holds belief; mod holds ground truth (§8.4). Either we relax the wall (sidecar reads selected ground-truth deltas, post-engagement only) or trust drifts on weaker signals (peer corroboration only). Probably the former, narrowly scoped to a `POST /campaign/reconcile` call between engagements.
3. **Political master vs. persona refusal.** D11 says political constraints can't be argued away on a tick — but pillar 1 says persona is sacred, and a sufficiently mutinous CO should be able to disobey. Resolution: constraints are *binding intent*, not deterministic blocks. A CO can comply, comply-and-resent, foot-drag, or in extremis disobey (which becomes a major story event — court martial, replacement). Refusal is rare and consequential.
4. **Named soldier scale.** ~1 named soldier per squad × 50 squads/side = 100 extra agents/side. Even at 1B each and event-driven cognition, this is a real budget hit. Likely fix: named soldiers exist only in squads currently in or near combat (LOD-style) — promoted at engagement start, demoted afterward, their persona/memory preserved between activations.
5. **Campaign restart granularity.** A 5-session campaign: what crosses session boundaries? Territory and casualties yes. Standing orders no — each session opens with a fresh OPORD. Active deceptions decay over the inter-session gap. Specific rules per system, decided per-mechanic in M12.
6. **Forensic UI requirements.** "Director sees both truth and distortion" implies a scrub-able timeline UI that doesn't exist today (§8.2 `DirectorOverlay` is optional in v1). M9's done-criteria assume this — it becomes load-bearing at M9 and a hard prerequisite at M10.

### 10.9 Milestones — M7 through M12

Same shape as §9: vertical slices, end-to-end, each one runnable. Calendar estimates assume one engineer plus the existing M0–M6 infrastructure in place.

#### M7 — "Staff and signal" (3–4 weeks, after M6)

Introduce the staff-officer layer. Foundation for everything downstream.

- New `staff_officer` role with `S2_intel` sub-role and its own prompt template.
- Route raw sitreps to S-2; S-2 emits periodic intel briefs.
- Battalion+ CO prompts swap raw intel for the S-2 brief.
- Trust register schema added; values fixed at 50 (neutral) for M7 — actual updates land in M9.

**Done when:** two LLM battalions fight the same engagement. Each has an S-2 with a distinct persona. Director can compare both S-2s' briefs to ground truth and see different distortions of the same underlying war.

#### M8 — "Echelons above" (3–4 weeks)

Vertical scope-up. The chain now goes higher.

- New ranks `brigade_co`, `division_co` with the `allocate_battalion` verb. Tick cadence 5–10 min.
- New role `political_master` with `set_strategic_objective`. Constraints render verbatim and non-negotiable in every CO prompt.
- Scenario format supports 2 battalions per side.
- Echelon channel between brigade and political master surfaced to the director.

**Done when:** a 2-battalion-per-side scenario plays end-to-end. The brigade CO visibly allocates between two fronts. A political constraint ("no civilian casualties at the rail station") demonstrably narrows CO behavior — at least one CO refuses an order that would breach it.

#### M9 — "Rumor and trust" (2–3 weeks)

Information distortion through the chain. Pillar 6 lands.

- Sitrep rewrite at each hop, persona-conditioned. Threshold logic per §10.8 #1.
- Trust scores update post-engagement against reconciled ground truth.
- Director forensic UI: ground-truth event log next to each commander's belief log, scrubbable timeline.
- Prompts render trust as prose hints.

**Done when:** a director can replay an engagement and observe a battalion CO acting on a measurably distorted picture, with the distortion attributable to specific subordinate personas. Trust scores shift visibly over the session.

#### M10 — "SIGINT and deception" (3–5 weeks)

Cross-faction information warfare.

- Radio intercept gated by range + comms posture.
- `comms_posture` verb on every CO.
- `plant_deception` and `commit_to_feint` at battalion+.
- S-2 receives the `intercept` inbox and emits low-confidence intel from it.
- Forensic UI gains a "deception trail" view.

**Done when:** in a scripted-seed scenario, faction A runs a feint that faction B's S-2 reports as a credible main attack, and B's CO commits reserves to the wrong sector. The full chain of cause (A's deception verb → intercept → S-2 brief → CO decision) is traceable in the director forensic UI.

#### M11 — "Persistent memory" (2–3 weeks)

Replace process-memory with SQLite + embeddings.

- SQLite schema for commanders, impressions, intel, trust, campaign state.
- Embedding store for episodic memory; top-K semantic retrieval into prompt context.
- Restart-safe: kill the sidecar mid-engagement, restart, war resumes without state loss.
- Compression pass that summarizes old events on a schedule.

**Done when:** mid-session sidecar restart resumes the war without commanders losing impressions or trust. Late in a long session a commander recalls a specific prior incident in monologue, sourced from semantic recall and grep-able back to the original tick.

#### M12 — "Campaign" (open-ended)

Multi-session war. Phase 2's payoff.

- Persistent territory, attrition, supply between sessions.
- Commander careers — full bios across sessions. KIA stays dead; successors inherit role, not persona.
- End-of-session dispatch: an LLM writes the official history from each side. Becomes scenario seed for the next session.
- Inter-session rumor + obituary pass: surviving officers' impressions of fallen peers update offline.
- Optional polish: political-master objectives for session N+1 derive from session N's outcome + a faction propaganda cycle.

**Done when:** a 3-session campaign runs end-to-end. Officers visibly carry history between sessions — a CO who lost his 1st company in session 1 fights differently in session 3. At least one mid-campaign officer death is felt by surviving peers in a later session's comms.

---

### 10.10 Out of scope for Phase 2 (deliberate)

These belong to phases after M12 and are noted only so we don't accidentally architect against them.

- **Branches of arms (B).** Aviation cell, FDC, armor, engineers, SOF. Phase 3 candidate; reuses the agent model and only adds verbs + comms surfaces.
- **Spectator polish (E).** TTS, portraits, highlight reel, multi-seat director, map sketches. Phase 4; mostly UI / media work, low risk to the agent model.
- **Doctrine asymmetry (F).** Soviet deep-battle vs NATO maneuver vs insurgent. Phase 3 candidate, can ship alongside B.
- **Compute fleet (G).** Multi-host, hosted-model tiering, sharded Reforger instances. Pulled in piecewise as M11/M12 reveal which axis (latency, throughput, memory) actually binds first; not pre-built.

