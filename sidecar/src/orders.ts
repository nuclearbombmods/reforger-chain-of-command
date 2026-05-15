import type { Action, IncomingEvent } from './schemas.js'
import {
  pushEvent,
  setStandingIntent,
  recordActiveOrder,
  getCommander,
  listCommanders,
  incrementScopeViolations,
  demoteCommander,
  setMountedVehicle,
  findStaffOfficerFor,
  type CommanderState,
} from './state.js'
import { isVerbAllowed, AUTO_DEMOTION_THRESHOLD, nextRankDown } from './scope.js'
import { approveSpawn, approveTransport, inFlightSpawns, inFlightTransports } from './spawns.js'
import {
  quoteSpawnDelivery,
  quoteTransportDelivery,
  consumeRiflemen,
  consumeVehicle,
  incrementOutstanding,
  registerOutpost,
  type Vec3,
  type Outpost,
} from './depot.js'
import {
  publishOpord,
  submitOpordForApproval,
  approveOpord,
  rejectOpord,
  advancePhase,
  getPendingOpord,
  setStrategicObjective,
} from './plan.js'
import {
  setCommsPosture as setCommsPostureState,
  logDeceptionPlant,
  logFeintCommit,
} from './deception.js'
import { distortSitrep, distortionEnabled } from './distortion.js'
import { speak, ttsEnabled, voiceIdFor } from './tts.js'
import { enqueueEffect } from './effects.js'

type Channel = NonNullable<IncomingEvent['channel']>

function resolveTarget(targetRaw: string): string | null {
  if (getCommander(targetRaw)) return targetRaw
  const norm = targetRaw.toLowerCase().trim()

  const stripped = norm.replace(/\s*\(.*?\)\s*/g, ' ').trim()
  if (stripped && stripped !== norm) {
    if (getCommander(stripped)) return stripped
    for (const word of stripped.split(/\s+/)) {
      if (getCommander(word)) return word
    }
  }

  for (const word of norm.split(/[\s.,]+/)) {
    if (word && getCommander(word)) return word
  }

  for (const c of listCommanders()) {
    const cname = c.name.toLowerCase()
    if (cname === norm) return c.id
    if (cname.includes(norm) || norm.includes(cname)) return c.id
  }
  return null
}

function findLogisticsHandler(faction: string): CommanderState | null {
  const factionCmdrs = listCommanders().filter((c) => c.faction === faction)
  return (
    factionCmdrs.find((c) => c.rank === 'base_co') ??
    factionCmdrs.find((c) => c.rank === 'battalion_co') ??
    null
  )
}

function findGeneral(faction: string): CommanderState | null {
  return listCommanders().find((c) => c.faction === faction && c.rank === 'general') ?? null
}

// Phase 2 (§10.3, §10.5): when an upward report would land on a battalion+ CO
// who has an S-2 attached, redirect it to the S-2. The S-2 then summarises and
// emits an intel brief which lands on the CO. Routine downward orders, intent,
// approvals, and logistics traffic bypass the staff. Events from the CO's own
// staff or peers also bypass (we don't want self-loops).
function redirectThroughStaff(
  targetId: string,
  event: IncomingEvent
): { recipient: string; redirected: boolean } {
  const tgt = getCommander(targetId)
  if (!tgt) return { recipient: targetId, redirected: false }

  // Only upward sitrep / contact / comms reports from subordinates pass through staff.
  const isUpwardReport =
    (event.type === 'sitrep' || event.type === 'contact' || event.type === 'comms') &&
    !!event.from &&
    tgt.subordinates.includes(event.from)
  if (!isUpwardReport) return { recipient: targetId, redirected: false }

  // CO must be battalion+ to warrant a staff layer.
  if (tgt.rank !== 'battalion_co' && tgt.rank !== 'brigade_co' && tgt.rank !== 'division_co') {
    return { recipient: targetId, redirected: false }
  }

  const s2 = findStaffOfficerFor(targetId, 's2_intel')
  if (!s2) return { recipient: targetId, redirected: false }

  return { recipient: s2.id, redirected: true }
}

function deriveAudience(
  speaker: CommanderState,
  channel: Channel,
  explicitAudience: string[]
): string[] {
  if (channel === 'direct') {
    return explicitAudience
      .map(resolveTarget)
      .filter((id): id is string => !!id && id !== speaker.id)
  }

  const reach = new Set<string>()
  if (channel === 'lateral') {
    for (const p of speaker.peers) reach.add(p)
  } else {
    if (speaker.parent) reach.add(speaker.parent)
    for (const s of speaker.subordinates) reach.add(s)
    if (channel === 'platoon_net' || channel === 'company_net' || channel === 'battalion_net') {
      for (const p of speaker.peers) reach.add(p)
    }
  }
  reach.delete(speaker.id)

  if (explicitAudience.length === 0) return Array.from(reach)

  const resolvedExplicit = explicitAudience
    .map(resolveTarget)
    .filter((id): id is string => !!id)
  return resolvedExplicit.filter((id) => reach.has(id))
}

/**
 * Emit a scope_violation event on the offender's parent (or environment if
 * they have no parent). After AUTO_DEMOTION_THRESHOLD unhandled violations,
 * the offender is auto-demoted one rank.
 */
function handleScopeViolation(offender: CommanderState, verb: string): string | null {
  const count = incrementScopeViolations(offender.id)
  console.warn(
    `[scope] ${offender.id} (${offender.rank}) emitted out-of-rank verb '${verb}' — violations=${count}`
  )

  // Push a violation event on the parent so the chain narrates the moment.
  if (offender.parent) {
    pushEvent(offender.parent, {
      type: 'sitrep',
      from: offender.id,
      content: `SCOPE VIOLATION: ${offender.name} emitted out-of-rank verb '${verb}' (violations=${count}/${AUTO_DEMOTION_THRESHOLD})`,
      data: { kind: 'scope_violation', verb, count },
      ts: Date.now(),
    })
  }

  if (count >= AUTO_DEMOTION_THRESHOLD) {
    const newRank = nextRankDown(offender.rank)
    if (newRank) {
      demoteCommander(
        offender.id,
        `auto-demoted after ${count} scope violations (last: '${verb}')`,
        newRank
      )
      console.warn(`[scope] ${offender.id} AUTO-DEMOTED ${offender.rank} -> ${newRank}`)
      // Wake the demoted commander so they can react in character.
      pushEvent(offender.id, {
        type: 'situation_update',
        content: `You have been auto-demoted to ${newRank} after repeatedly emitting actions outside your authority. The last offence was '${verb}'.`,
        ts: Date.now(),
      })
      if (offender.parent) {
        pushEvent(offender.parent, {
          type: 'situation_update',
          content: `${offender.name} has been auto-demoted to ${newRank} for repeated scope violations.`,
          ts: Date.now(),
        })
      }
      return offender.parent ?? null
    }
  }

  return offender.parent ?? null
}

export async function routeAction(fromCommanderId: string, action: Action): Promise<string[]> {
  const wokenIds = new Set<string>()
  const from = getCommander(fromCommanderId)
  if (!from) return []

  for (const cmd of action.commands) {
    // Scope check first. `say` is always allowed (it's not in commands anyway).
    if (!isVerbAllowed(from.rank, cmd.verb)) {
      const wokenParent = handleScopeViolation(from, cmd.verb)
      if (wokenParent) wokenIds.add(wokenParent)
      continue // out-of-scope verb is dropped
    }

    if (cmd.verb === 'set_intent') {
      for (const subId of from.subordinates) {
        pushEvent(subId, {
          type: 'intent',
          from: fromCommanderId,
          content: cmd.spec.content,
          data: cmd.spec.phase ? { phase: cmd.spec.phase } : undefined,
          ts: Date.now(),
        })
        setStandingIntent(subId, cmd.spec.content)
        wokenIds.add(subId)
      }
    } else if (cmd.verb === 'issue_order') {
      const resolved = resolveTarget(cmd.spec.target)
      if (!resolved) {
        console.warn(`[route] ${fromCommanderId} issue_order to unknown '${cmd.spec.target}' — dropped`)
        continue
      }
      if (resolved !== cmd.spec.target) {
        console.log(`[route] ${fromCommanderId} addressed '${cmd.spec.target}' -> id '${resolved}'`)
      }
      recordActiveOrder(fromCommanderId, { target: resolved, spec: cmd.spec })
      const taskSummary = cmd.spec.objective ? `${cmd.spec.task} ${cmd.spec.objective}` : cmd.spec.task
      pushEvent(resolved, {
        type: 'order',
        from: fromCommanderId,
        content: `Order: ${taskSummary}` + (cmd.spec.free_text ? ` — ${cmd.spec.free_text}` : ''),
        data: cmd.spec,
        ts: Date.now(),
      })
      wokenIds.add(resolved)
    } else if (cmd.verb === 'request_reinforcement') {
      const handler = findLogisticsHandler(from.faction)
      if (!handler) {
        console.warn(`[route] ${fromCommanderId} request_reinforcement: no logistics handler for ${from.faction} — dropped`)
        continue
      }
      pushEvent(handler.id, {
        type: 'sitrep',
        from: fromCommanderId,
        content: `REQUEST REINFORCEMENT: ${cmd.spec.count} men for ${cmd.spec.for}, ${cmd.spec.urgency}. Reason: ${cmd.spec.reason}`,
        data: { requestKind: 'reinforcement', ...cmd.spec },
        ts: Date.now(),
      })
      wokenIds.add(handler.id)
    } else if (cmd.verb === 'request_transport') {
      const handler = findLogisticsHandler(from.faction)
      if (!handler) {
        console.warn(`[route] ${fromCommanderId} request_transport: no logistics handler — dropped`)
        continue
      }
      pushEvent(handler.id, {
        type: 'sitrep',
        from: fromCommanderId,
        content: `REQUEST TRANSPORT: ${cmd.spec.kind} for ${cmd.spec.units} units, ${cmd.spec.from} -> ${cmd.spec.to}, ${cmd.spec.urgency}`,
        data: { requestKind: 'transport', ...cmd.spec },
        ts: Date.now(),
      })
      wokenIds.add(handler.id)
    } else if (cmd.verb === 'mount_vehicle') {
      setMountedVehicle(fromCommanderId, { vehicleId: cmd.spec.vehicleId, role: cmd.spec.role })
      console.log(`[vehicle] ${fromCommanderId} mounted ${cmd.spec.vehicleId} as ${cmd.spec.role}`)
      // No event routing — mod-side will read mountedVehicle on next /tick to actuate.
    } else if (cmd.verb === 'drive_to') {
      console.log(`[vehicle] ${fromCommanderId} drive_to [${cmd.spec.point.join(',')}] ${cmd.spec.urgency}`)
      // No event routing — mod-side reads from the /tick response payload.
    } else if (cmd.verb === 'set_engagement') {
      console.log(`[squad-posture] ${fromCommanderId} set_engagement ${cmd.spec.mode}`)
      // Mod-side AiBridge_SquadController dispatches this from the /tick response.
    } else if (cmd.verb === 'set_stance') {
      console.log(`[squad-posture] ${fromCommanderId} set_stance ${cmd.spec.stance}`)
    } else if (cmd.verb === 'set_formation') {
      console.log(`[squad-posture] ${fromCommanderId} set_formation ${cmd.spec.formation}`)
    } else if (cmd.verb === 'suppress_position') {
      console.log(`[squad-posture] ${fromCommanderId} suppress_position [${cmd.spec.point.join(',')}] dur=${cmd.spec.durationSec}s`)
    } else if (cmd.verb === 'approve_spawn') {
      const requestFromId = resolveTarget(cmd.spec.requestFrom)
      if (!requestFromId) {
        console.warn(`[route] approve_spawn requestFrom unknown '${cmd.spec.requestFrom}' — dropped`)
        continue
      }
      const requester = getCommander(requestFromId)
      const requesterPos = (requester?.startPos as Vec3 | undefined) ?? undefined
      const quote = quoteSpawnDelivery(from.faction, requestFromId, cmd.spec.count, requesterPos)
      if (!quote.ok) {
        // Logistics refused — push the reason back to the base CO and the
        // requester so the LLMs see the constraint and can react.
        pushEvent(fromCommanderId, {
          type: 'situation_update',
          content: `Logistics refused your spawn approval for ${requestFromId}: ${quote.reason}`,
          data: { kind: 'spawn_refused', requestFrom: requestFromId },
          ts: Date.now(),
        })
        pushEvent(requestFromId, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `Reinforcement request denied by logistics: ${quote.reason}`,
          data: { kind: 'spawn_refused' },
          ts: Date.now(),
        })
        wokenIds.add(requestFromId)
        console.warn(`[depot] ${fromCommanderId} approve_spawn for ${requestFromId} refused: ${quote.reason}`)
        continue
      }
      consumeRiflemen(from.faction, cmd.spec.count)
      incrementOutstanding(requestFromId)
      const rec = approveSpawn(
        fromCommanderId,
        requestFromId,
        cmd.spec.count,
        cmd.spec.eta,
        cmd.spec.notes,
        { etaMs: quote.etaMs, originName: quote.origin.name, originPos: quote.origin.position }
      )
      const etaMin = Math.round(quote.etaMs / 60_000)
      console.log(
        `[spawn] ${fromCommanderId} approved ${rec.id}: ${rec.count} men for ${requestFromId} from ${quote.origin.name} ETA ${etaMin}m`
      )
      pushEvent(requestFromId, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `Reinforcement approved: ${cmd.spec.count} men inbound from ${quote.origin.name}, ETA ${etaMin} min.`,
        data: { kind: 'spawn_approved', spawnId: rec.id, count: rec.count, originName: quote.origin.name, etaMs: quote.etaMs },
        ts: Date.now(),
      })
      wokenIds.add(requestFromId)
    } else if (cmd.verb === 'approve_transport') {
      const requestFromId = resolveTarget(cmd.spec.requestFrom)
      if (!requestFromId) {
        console.warn(`[route] approve_transport requestFrom unknown '${cmd.spec.requestFrom}' — dropped`)
        continue
      }
      const requester = getCommander(requestFromId)
      const requesterPos = (requester?.startPos as Vec3 | undefined) ?? undefined
      const quote = quoteTransportDelivery(from.faction, requestFromId, cmd.spec.kind, cmd.spec.units, requesterPos)
      if (!quote.ok) {
        pushEvent(fromCommanderId, {
          type: 'situation_update',
          content: `Logistics refused your transport approval for ${requestFromId}: ${quote.reason}`,
          data: { kind: 'transport_refused', requestFrom: requestFromId },
          ts: Date.now(),
        })
        pushEvent(requestFromId, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `Transport request denied by logistics: ${quote.reason}`,
          data: { kind: 'transport_refused' },
          ts: Date.now(),
        })
        wokenIds.add(requestFromId)
        console.warn(`[depot] ${fromCommanderId} approve_transport for ${requestFromId} refused: ${quote.reason}`)
        continue
      }
      consumeVehicle(from.faction, cmd.spec.kind)
      incrementOutstanding(requestFromId)
      const rec = approveTransport(
        fromCommanderId,
        requestFromId,
        cmd.spec.kind,
        cmd.spec.units,
        cmd.spec.eta,
        cmd.spec.notes,
        { etaMs: quote.etaMs, originName: quote.origin.name, originPos: quote.origin.position }
      )
      const etaMin = Math.round(quote.etaMs / 60_000)
      console.log(
        `[transport] ${fromCommanderId} approved ${rec.id}: ${rec.kind} for ${requestFromId} from ${quote.origin.name} ETA ${etaMin}m`
      )
      pushEvent(requestFromId, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `Transport approved: ${cmd.spec.kind} for ${cmd.spec.units} units from ${quote.origin.name}, ETA ${etaMin} min.`,
        data: { kind: 'transport_approved', transportId: rec.id, originName: quote.origin.name, etaMs: quote.etaMs },
        ts: Date.now(),
      })
      wokenIds.add(requestFromId)
    } else if (cmd.verb === 'demote') {
      const targetId = resolveTarget(cmd.spec.target)
      if (!targetId) {
        console.warn(`[demote] target unknown '${cmd.spec.target}' — dropped`)
        continue
      }
      const target = getCommander(targetId)
      if (!target) continue
      const newRank = nextRankDown(target.rank)
      if (!newRank) {
        console.warn(`[demote] ${targetId} already at lowest demotable rank`)
        continue
      }
      demoteCommander(targetId, `demoted by ${fromCommanderId}: ${cmd.spec.reason}`, newRank)
      console.log(`[demote] ${fromCommanderId} demoted ${targetId} ${target.rank} -> ${newRank}`)
      pushEvent(targetId, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `You have been demoted to ${newRank}. Reason: ${cmd.spec.reason}`,
        ts: Date.now(),
      })
      wokenIds.add(targetId)
    } else if (cmd.verb === 'publish_opord') {
      // If a general exists in this faction, OPORDs go through approval first.
      // Otherwise they activate immediately (backward-compatible for scenarios
      // without a general).
      const general = findGeneral(from.faction)
      if (general) {
        submitOpordForApproval({
          scenarioId: '(pending)',
          publishedBy: fromCommanderId,
          situation: cmd.spec.situation,
          mission: cmd.spec.mission,
          intent: cmd.spec.intent,
          phases: cmd.spec.phases,
        })
        pushEvent(general.id, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `Battalion CO ${fromCommanderId} has submitted a new OPORD for your approval. Mission: ${cmd.spec.mission}. ${cmd.spec.phases.length} phases. Review and decide.`,
          data: { kind: 'opord_pending' },
          ts: Date.now(),
        })
        wokenIds.add(general.id)
        console.log(`[plan] ${fromCommanderId} submitted OPORD for general ${general.id} approval`)
      } else {
        const op = publishOpord({
          scenarioId: '(active)',
          publishedBy: fromCommanderId,
          situation: cmd.spec.situation,
          mission: cmd.spec.mission,
          intent: cmd.spec.intent,
          phases: cmd.spec.phases,
        })
        console.log(`[plan] ${fromCommanderId} published OPORD with ${op.phases.length} phases. Mission: ${op.mission}`)
        for (const subId of from.subordinates) {
          pushEvent(subId, {
            type: 'intent',
            from: fromCommanderId,
            content: `OPORD published. Mission: ${op.mission}. Intent: ${op.intent}. Phase 1: ${op.phases[0]!.name} — ${op.phases[0]!.content}`,
            data: { kind: 'opord_published', mission: op.mission },
            ts: Date.now(),
          })
          setStandingIntent(subId, op.intent)
          wokenIds.add(subId)
        }
      }
    } else if (cmd.verb === 'approve_opord') {
      const op = approveOpord(fromCommanderId, cmd.spec.comments)
      if (!op) {
        console.warn(`[plan] approve_opord but no pending OPORD`)
        continue
      }
      console.log(`[plan] ${fromCommanderId} approved OPORD by ${op.publishedBy}: ${op.mission}`)
      // Notify the battalion CO who submitted.
      pushEvent(op.publishedBy, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `OPORD APPROVED${cmd.spec.comments ? ' — ' + cmd.spec.comments : ''}. Execute.`,
        data: { kind: 'opord_approved' },
        ts: Date.now(),
      })
      wokenIds.add(op.publishedBy)
      // Propagate intent to all the battalion CO's subordinates.
      const bn = getCommander(op.publishedBy)
      if (bn) {
        for (const subId of bn.subordinates) {
          pushEvent(subId, {
            type: 'intent',
            from: op.publishedBy,
            content: `OPORD approved by command. Mission: ${op.mission}. Intent: ${op.intent}. Phase 1: ${op.phases[0]!.name} — ${op.phases[0]!.content}`,
            data: { kind: 'opord_published' },
            ts: Date.now(),
          })
          setStandingIntent(subId, op.intent)
          wokenIds.add(subId)
        }
      }
    } else if (cmd.verb === 'reject_opord') {
      const result = rejectOpord(fromCommanderId, cmd.spec.feedback)
      if (!result) {
        console.warn(`[plan] reject_opord but no pending OPORD`)
        continue
      }
      console.log(`[plan] ${fromCommanderId} rejected OPORD by ${result.rejected.publishedBy}: ${cmd.spec.feedback}`)
      pushEvent(result.rejected.publishedBy, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `OPORD REJECTED. Feedback: ${cmd.spec.feedback}. Revise and resubmit.`,
        data: { kind: 'opord_rejected' },
        ts: Date.now(),
      })
      wokenIds.add(result.rejected.publishedBy)
    } else if (cmd.verb === 'set_strategic_guidance') {
      console.log(`[plan] ${fromCommanderId} set strategic guidance: ${cmd.spec.content}`)
      // Broadcast to all battalion COs in this faction.
      for (const c of listCommanders()) {
        if (c.faction === from.faction && c.rank === 'battalion_co') {
          pushEvent(c.id, {
            type: 'intent',
            from: fromCommanderId,
            content: `Strategic guidance from command: ${cmd.spec.content}`,
            data: { kind: 'strategic_guidance' },
            ts: Date.now(),
          })
          setStandingIntent(c.id, cmd.spec.content)
          wokenIds.add(c.id)
        }
      }
    } else if (cmd.verb === 'request_helo_insertion' || cmd.verb === 'request_helo_extraction' || cmd.verb === 'request_fire_support') {
      // Route helo/fire-support requests to the logistics handler (base_co)
      // who decides whether to dispatch. M3 will split air support to a
      // dedicated FAC role.
      const handler = findLogisticsHandler(from.faction)
      if (!handler) {
        console.warn(`[route] ${fromCommanderId} ${cmd.verb}: no logistics handler — dropped`)
        continue
      }
      const summary = cmd.verb === 'request_helo_insertion'
        ? `HELO INSERTION: ${cmd.spec.units} from [${cmd.spec.pickup}] -> [${cmd.spec.dropoff}], ${cmd.spec.urgency}`
        : cmd.verb === 'request_helo_extraction'
        ? `HELO EXTRACTION: ${cmd.spec.units} from [${cmd.spec.pickup}] -> safe [${cmd.spec.safeArea}], ${cmd.spec.urgency}`
        : `FIRE SUPPORT: ${cmd.spec.type} on [${cmd.spec.target}] — ${cmd.spec.targetDescription}, ${cmd.spec.urgency}`
      pushEvent(handler.id, {
        type: 'sitrep',
        from: fromCommanderId,
        content: summary,
        data: { requestKind: cmd.verb, ...cmd.spec },
        ts: Date.now(),
      })
      wokenIds.add(handler.id)
    } else if (cmd.verb === 'advance_phase') {
      const result = advancePhase(cmd.spec.targetPhaseId, fromCommanderId)
      if (!result.ok) {
        console.warn(`[plan] advance_phase failed: ${result.error}`)
        continue
      }
      console.log(`[plan] ${fromCommanderId} advanced to phase '${result.phase!.id}': ${result.phase!.name}`)
      for (const subId of from.subordinates) {
        pushEvent(subId, {
          type: 'intent',
          from: fromCommanderId,
          content: `Phase change: now in '${result.phase!.name}'. ${result.phase!.content}${cmd.spec.reason ? ' Reason: ' + cmd.spec.reason : ''}`,
          data: { kind: 'phase_change', phaseId: result.phase!.id },
          ts: Date.now(),
        })
        wokenIds.add(subId)
      }
    } else if (cmd.verb === 'allocate_ammo') {
      console.log(`[logistics] ${fromCommanderId} allocate_ammo: ${cmd.spec.crates} crates of ${cmd.spec.kind} -> ${cmd.spec.toUnit}`)
      // Inform target unit if it resolves to a commander.
      const toCommander = resolveTarget(cmd.spec.toUnit)
      if (toCommander) {
        pushEvent(toCommander, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `Ammo allocated: ${cmd.spec.crates} crates of ${cmd.spec.kind}. ${cmd.spec.notes ?? ''}`,
          ts: Date.now(),
        })
        wokenIds.add(toCommander)
      }
    } else if (cmd.verb === 'schedule_supply_run') {
      console.log(`[logistics] ${fromCommanderId} schedule_supply_run: ${cmd.spec.fromDepot} -> ${cmd.spec.toUnit} ETA ${cmd.spec.eta}`)
      const toCommander = resolveTarget(cmd.spec.toUnit)
      if (toCommander) {
        pushEvent(toCommander, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `Supply run scheduled: ${cmd.spec.contents} arriving from ${cmd.spec.fromDepot} ETA ${cmd.spec.eta}`,
          ts: Date.now(),
        })
        wokenIds.add(toCommander)
      }
    } else if (cmd.verb === 'motor_pool_maintenance') {
      console.log(`[logistics] ${fromCommanderId} motor_pool_maintenance: ${cmd.spec.action} on ${cmd.spec.vehicleClass}`)
      // No external routing — internal action.
    } else if (cmd.verb === 'publish_intel_brief') {
      // Phase 2 (§10.4): S-2 publishes a brief that lands on each named CO.
      // Encoded as a situation_update so it bypasses the staff redirect (we
      // do NOT want briefs themselves to ricochet back through S-2).
      console.log(`[s2] ${fromCommanderId} published intel brief (${cmd.spec.confidence}) for ${cmd.spec.audience.join(', ')}`)
      const briefBody = [
        `INTEL BRIEF [${cmd.spec.confidence.toUpperCase()}] from ${from.name}:`,
        cmd.spec.summary,
        cmd.spec.enemyEstimate ? `Enemy estimate: ${cmd.spec.enemyEstimate}` : null,
        cmd.spec.biases.length ? `Biases applied: ${cmd.spec.biases.join('; ')}` : null,
        cmd.spec.expiresIn ? `Stale by: ${cmd.spec.expiresIn}` : null,
      ].filter(Boolean).join('\n')
      for (const audienceRaw of cmd.spec.audience) {
        const audienceId = resolveTarget(audienceRaw)
        if (!audienceId) {
          console.warn(`[s2] intel brief audience unknown '${audienceRaw}' — dropped`)
          continue
        }
        pushEvent(audienceId, {
          type: 'situation_update',
          from: fromCommanderId,
          content: briefBody,
          data: { kind: 'intel_brief', confidence: cmd.spec.confidence },
          ts: Date.now(),
        })
        wokenIds.add(audienceId)
      }
    } else if (cmd.verb === 'allocate_battalion') {
      // Phase 2 (§10.4): brigade/division allocates a battalion to a mission.
      // Materialises as an order-like event on the battalion CO's queue and
      // sets their standing intent.
      const targetId = resolveTarget(cmd.spec.target)
      if (!targetId) {
        console.warn(`[allocate] target unknown '${cmd.spec.target}' — dropped`)
        continue
      }
      const target = getCommander(targetId)
      if (!target || target.rank !== 'battalion_co') {
        console.warn(`[allocate] target ${targetId} is not a battalion_co — dropped`)
        continue
      }
      recordActiveOrder(fromCommanderId, { target: targetId, spec: cmd.spec })
      pushEvent(targetId, {
        type: 'intent',
        from: fromCommanderId,
        content: `BATTALION ALLOCATION (${cmd.spec.priority}): ${cmd.spec.mission}${cmd.spec.intent ? ' — ' + cmd.spec.intent : ''}${cmd.spec.by ? ' [' + cmd.spec.by + ']' : ''}`,
        data: { kind: 'allocate_battalion', ...cmd.spec },
        ts: Date.now(),
      })
      if (cmd.spec.intent) setStandingIntent(targetId, cmd.spec.intent)
      else setStandingIntent(targetId, cmd.spec.mission)
      wokenIds.add(targetId)
      console.log(`[allocate] ${fromCommanderId} -> ${targetId}: ${cmd.spec.mission}`)
    } else if (cmd.verb === 'set_strategic_objective') {
      // Phase 2 (§10.4): political master sets faction-wide objective + constraints.
      setStrategicObjective(from.faction, {
        content: cmd.spec.content,
        constraints: cmd.spec.constraints,
        setBy: fromCommanderId,
        setAt: Date.now(),
      })
      console.log(`[strategic] ${fromCommanderId} set objective for ${from.faction}: ${cmd.spec.content}`)
      // Wake every CO in the faction so they can react to the new objective.
      for (const c of listCommanders()) {
        if (
          c.faction === from.faction &&
          (c.rank === 'general' ||
           c.rank === 'division_co' ||
           c.rank === 'brigade_co' ||
           c.rank === 'battalion_co')
        ) {
          pushEvent(c.id, {
            type: 'intent',
            from: fromCommanderId,
            content: `STRATEGIC OBJECTIVE from political leadership: ${cmd.spec.content}${cmd.spec.constraints.length ? ' Constraints: ' + cmd.spec.constraints.join(' | ') : ''}`,
            data: { kind: 'strategic_objective' },
            ts: Date.now(),
          })
          wokenIds.add(c.id)
        }
      }
    } else if (cmd.verb === 'comms_posture') {
      // Phase 2 (§10.4): set this commander's broadcast discipline. The
      // intercept emitter on the mod side reads this to decide whether to
      // POST an intercept event when comms cross the line.
      setCommsPostureState(fromCommanderId, cmd.spec.level, cmd.spec.reason)
    } else if (cmd.verb === 'plant_deception') {
      // Phase 2 (§10.4): emit fake comms intended for enemy intercept. We log
      // it in the deception register; the mod's intercept emitter will see
      // this commander's say-traffic and route it cross-faction (gated by
      // posture/range as usual). The CO's own subordinates do NOT see it.
      logDeceptionPlant(fromCommanderId, cmd.spec.targetFaction, cmd.spec.channel, cmd.spec.content)
      // Materialise as a same-faction comms event so the mod-side intercept
      // emitter has something to detect. We do NOT push to our own
      // subordinates' queues — fake comms must not enter our own belief state.
      // The mod handles cross-faction propagation via /intercept.
      console.log(`[deception] plant from ${fromCommanderId} on ${cmd.spec.channel} -> ${cmd.spec.targetFaction}`)
    } else if (cmd.verb === 'commit_to_feint') {
      // Phase 2 (§10.4): direct a subordinate to a fake objective. They execute
      // it for real (so the enemy sees movement); we record the truth.
      const targetId = resolveTarget(cmd.spec.target)
      if (!targetId) {
        console.warn(`[feint] target unknown '${cmd.spec.target}' — dropped`)
        continue
      }
      logFeintCommit(fromCommanderId, targetId, cmd.spec.fakeObjective, cmd.spec.realIntent)
      pushEvent(targetId, {
        type: 'order',
        from: fromCommanderId,
        content: `Order: assault ${cmd.spec.fakeObjective}${cmd.spec.by ? ' by ' + cmd.spec.by : ''}`,
        data: { kind: 'feint_visible', objective: cmd.spec.fakeObjective },
        ts: Date.now(),
      })
      wokenIds.add(targetId)
    } else if (cmd.verb === 'assign_cas' || cmd.verb === 'assign_medevac') {
      // Phase 3: air boss tasks a specific flight. The flight lead becomes
      // active and decides how to execute (execute_cas_run, etc.).
      const flightId = resolveTarget(cmd.spec.flightId)
      if (!flightId) {
        console.warn(`[air] ${cmd.verb} flight unknown '${cmd.spec.flightId}' — dropped`)
        continue
      }
      const summary = cmd.verb === 'assign_cas'
        ? `CAS TASK from ${from.name}: target ${cmd.spec.targetDescription}${cmd.spec.rules ? ' (' + cmd.spec.rules + ')' : ''}, supporting ${cmd.spec.requestingUnit}${cmd.spec.by ? ' by ' + cmd.spec.by : ''}`
        : `MEDEVAC TASK from ${from.name}: ${cmd.spec.casualties} casualties at ${JSON.stringify(cmd.spec.pickup)}, safe area ${JSON.stringify(cmd.spec.safeArea)}${cmd.spec.by ? ' by ' + cmd.spec.by : ''}`
      pushEvent(flightId, {
        type: 'order',
        from: fromCommanderId,
        content: summary,
        data: { kind: cmd.verb, ...cmd.spec },
        ts: Date.now(),
      })
      wokenIds.add(flightId)
      console.log(`[air] ${fromCommanderId} ${cmd.verb} -> ${flightId}`)
    } else if (cmd.verb === 'refuse_air_request') {
      const reqFromId = resolveTarget(cmd.spec.requestFrom)
      if (!reqFromId) {
        console.warn(`[air] refuse_air_request requester unknown — dropped`)
        continue
      }
      pushEvent(reqFromId, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `Air request DENIED. Reason: ${cmd.spec.reason}`,
        data: { kind: 'air_refused', reason: cmd.spec.reason },
        ts: Date.now(),
      })
      wokenIds.add(reqFromId)
      console.log(`[air] ${fromCommanderId} refused request from ${reqFromId}: ${cmd.spec.reason}`)
    } else if (cmd.verb === 'execute_cas_run') {
      // Phase 3: flight lead actuates a gun/rocket run. Queues a game effect
      // for the mod's AiBridge_EffectsPoller to dispatch in-world.
      console.log(`[air] ${fromCommanderId} CAS run on ${JSON.stringify(cmd.spec.targetGrid)} (${cmd.spec.weapon}, ${cmd.spec.passes} passes)`)
      enqueueEffect('cas_run', fromCommanderId, {
        targetGrid: cmd.spec.targetGrid,
        weapon: cmd.spec.weapon,
        passes: cmd.spec.passes,
        faction: from.faction,
      })
    } else if (cmd.verb === 'prioritise_fire_mission') {
      // Phase 3: FDC chief publishes its priority order to itself + record for
      // forensics. Each ranked mission lands as a situation_update on the
      // requesting commander so they know where they sit in queue.
      console.log(`[fdc] ${fromCommanderId} prioritised ${cmd.spec.missions.length} mission(s)`)
      cmd.spec.missions.forEach((m, idx) => {
        const reqId = resolveTarget(m.requestFrom)
        if (!reqId) return
        pushEvent(reqId, {
          type: 'situation_update',
          from: fromCommanderId,
          content: `FDC queue: your call-for-fire ranked #${idx + 1} (${m.priority}). ${m.description}`,
          data: { kind: 'fdc_queue', queuePosition: idx + 1, priority: m.priority },
          ts: Date.now(),
        })
        wokenIds.add(reqId)
      })
    } else if (cmd.verb === 'task_battery') {
      const battId = resolveTarget(cmd.spec.batteryId)
      if (!battId) {
        console.warn(`[fdc] task_battery battery unknown '${cmd.spec.batteryId}' — dropped`)
        continue
      }
      pushEvent(battId, {
        type: 'order',
        from: fromCommanderId,
        content: `FIRE MISSION: ${cmd.spec.rounds} rounds on ${cmd.spec.targetDescription} (${cmd.spec.fuze ?? 'point'})${cmd.spec.by ? ' by ' + cmd.spec.by : ''}`,
        data: { kind: 'task_battery', ...cmd.spec },
        ts: Date.now(),
      })
      wokenIds.add(battId)
      console.log(`[fdc] ${fromCommanderId} tasked ${battId}: ${cmd.spec.rounds} rounds`)
    } else if (cmd.verb === 'fire_for_effect') {
      // Phase 3: battery acks the mission and queues a game effect.
      console.log(`[fdc] ${fromCommanderId} firing ${cmd.spec.rounds} rounds on ${JSON.stringify(cmd.spec.target)}`)
      enqueueEffect('fire_for_effect', fromCommanderId, {
        target: cmd.spec.target,
        rounds: cmd.spec.rounds,
        faction: from.faction,
      })
      // Acknowledgement back to FDC.
      if (from.parent) {
        pushEvent(from.parent, {
          type: 'sitrep',
          from: fromCommanderId,
          content: `Rounds away: ${cmd.spec.rounds} on grid.`,
          data: { kind: 'fire_for_effect_ack' },
          ts: Date.now(),
        })
        wokenIds.add(from.parent)
      }
    } else if (cmd.verb === 'armor_posture') {
      // Phase 3: armour CO sets the company posture. Sidecar updates intent
      // downstream and queues a BT-switch effect for each tank subordinate.
      console.log(`[armor] ${fromCommanderId} -> ${cmd.spec.mode}${cmd.spec.notes ? ': ' + cmd.spec.notes : ''}`)
      for (const subId of from.subordinates) {
        pushEvent(subId, {
          type: 'intent',
          from: fromCommanderId,
          content: `Armour posture: ${cmd.spec.mode}${cmd.spec.notes ? ' — ' + cmd.spec.notes : ''}`,
          data: { kind: 'armor_posture', mode: cmd.spec.mode },
          ts: Date.now(),
        })
        wokenIds.add(subId)
        enqueueEffect('armor_posture', fromCommanderId, {
          targetCommanderId: subId,
          mode: cmd.spec.mode,
          notes: cmd.spec.notes,
        })
      }
    } else if (cmd.verb === 'engineer_task') {
      console.log(`[engineer] ${fromCommanderId} task=${cmd.spec.kind} at ${JSON.stringify(cmd.spec.location)}${cmd.spec.eta ? ' ETA ' + cmd.spec.eta : ''}`)
      enqueueEffect('engineer_task', fromCommanderId, {
        kind: cmd.spec.kind,
        location: cmd.spec.location,
        eta: cmd.spec.eta,
        notes: cmd.spec.notes,
        faction: from.faction,
      })
      // Notify the parent (battalion liaison) of the commitment.
      if (from.parent) {
        pushEvent(from.parent, {
          type: 'sitrep',
          from: fromCommanderId,
          content: `Engineer task accepted: ${cmd.spec.kind} at ${JSON.stringify(cmd.spec.location)}${cmd.spec.eta ? ' ETA ' + cmd.spec.eta : ''}${cmd.spec.notes ? ' — ' + cmd.spec.notes : ''}`,
          data: { eventKind: 'engineer_task', ...cmd.spec },
          ts: Date.now(),
        })
        wokenIds.add(from.parent)
      }
    } else if (cmd.verb === 'sof_task') {
      console.log(`[sof] ${fromCommanderId} task=${cmd.spec.kind} obj='${cmd.spec.objective}' deniable=${cmd.spec.deniable}`)
      enqueueEffect('sof_task', fromCommanderId, {
        kind: cmd.spec.kind,
        objective: cmd.spec.objective,
        deniable: cmd.spec.deniable,
        faction: from.faction,
      })
      // SOF tasks are self-directed; the team executes. Liaison is notified
      // only if not deniable.
      if (!cmd.spec.deniable && from.parent) {
        pushEvent(from.parent, {
          type: 'sitrep',
          from: fromCommanderId,
          content: `SOF task underway: ${cmd.spec.kind} on ${cmd.spec.objective}${cmd.spec.by ? ' by ' + cmd.spec.by : ''}`,
          data: { eventKind: 'sof_task', ...cmd.spec },
          ts: Date.now(),
        })
        wokenIds.add(from.parent)
      }
    } else if (
      cmd.verb === 'establish_outpost' ||
      cmd.verb === 'build_field_depot' ||
      cmd.verb === 'build_repair_point' ||
      cmd.verb === 'build_aid_station' ||
      cmd.verb === 'build_helipad'
    ) {
      // Phase 4 (depot/logistics): engineer-built friendly origins. We register
      // the outpost in the depot module immediately so the build queue is
      // visible in subsequent prompts, then enqueue a game-side effect so the
      // mod can spawn the matching prefabs at the location after the build
      // timer elapses. Once the outpost is active, the depot uses it as a
      // valid spawn origin for reinforcements and transport.
      const kindMap = {
        establish_outpost: 'outpost' as const,
        build_field_depot: 'field_depot' as const,
        build_repair_point: 'repair_point' as const,
        build_aid_station: 'aid_station' as const,
        build_helipad: 'helipad' as const,
      }
      const kind = kindMap[cmd.verb as keyof typeof kindMap]
      const rec: Outpost = registerOutpost(
        fromCommanderId,
        from.faction,
        kind,
        cmd.spec.name,
        cmd.spec.location as Vec3
      )
      console.log(
        `[engineer-build] ${fromCommanderId} ${cmd.verb} '${cmd.spec.name}' at ${JSON.stringify(cmd.spec.location)} ETA ${Math.round((rec.completeAt - rec.builtAt) / 60_000)}m`
      )
      enqueueEffect('outpost_build', fromCommanderId, {
        outpostId: rec.id,
        faction: from.faction,
        kind,
        name: cmd.spec.name,
        location: cmd.spec.location,
        completeAt: rec.completeAt,
        notes: cmd.spec.notes ?? '',
      })
      // Notify parent (battalion liaison) of the commitment.
      if (from.parent) {
        pushEvent(from.parent, {
          type: 'sitrep',
          from: fromCommanderId,
          content: `Engineer construction underway: ${kind} '${cmd.spec.name}' at ${JSON.stringify(cmd.spec.location)}, ETA ${Math.round((rec.completeAt - rec.builtAt) / 60_000)} min.`,
          data: { eventKind: 'outpost_build', outpostId: rec.id, kind, name: cmd.spec.name },
          ts: Date.now(),
        })
        wokenIds.add(from.parent)
      }
    } else if (cmd.verb === 'flag_deception') {
      // Phase 2 (§10.4): S-2 flags an intel item as suspect. The flag is
      // delivered to the CO they serve as a prompt-time hint. severity decides
      // tone of the wake event.
      const co = from.parent ? getCommander(from.parent) : null
      if (!co) {
        console.warn(`[s2] flag_deception emitted by ${fromCommanderId} but no parent CO — dropped`)
        continue
      }
      const tag = cmd.spec.severity === 'almost_certain'
        ? 'DECEPTION SUSPECTED (HIGH)'
        : cmd.spec.severity === 'likely'
        ? 'DECEPTION SUSPECTED'
        : 'DECEPTION WATCH'
      console.log(`[s2] ${fromCommanderId} flagged deception for ${co.id}: ${cmd.spec.intelRef}`)
      pushEvent(co.id, {
        type: 'situation_update',
        from: fromCommanderId,
        content: `${tag} — re: "${cmd.spec.intelRef}". Reason: ${cmd.spec.reason}`,
        data: { kind: 'deception_flag', severity: cmd.spec.severity, intelRef: cmd.spec.intelRef },
        ts: Date.now(),
      })
      wokenIds.add(co.id)
    }
  }

  // ---- Say lines: auto-route to channel audience as 'comms' events ----
  // Phase 2 (§10.5): comms landing on a battalion+ CO get redirected through
  // that CO's S-2 if one is attached. The CO never reads raw chain comms
  // again — they read S-2 briefs.
  // Phase 2 (§10.5, M9): when distortion is enabled, comms going UP the chain
  // get rewritten in the speaker's voice before being pushed.
  for (const line of action.say) {
    const audience = deriveAudience(from, line.channel, line.audience)

    // One distortion per say-line is enough: the rewrite happens once at the
    // hop where the speaker is acting. Subsequent hops upstream will rewrite
    // again on their own tick. We pre-compute it here so the same rewritten
    // content is pushed to all upward audience members.
    let upwardContent = line.content
    let distortionRecord: ReturnType<typeof Array.prototype.slice> extends never ? never : Awaited<ReturnType<typeof distortSitrep>>['record']
    distortionRecord = undefined
    if (distortionEnabled()) {
      const goesUp = line.channel === 'platoon_net' || line.channel === 'company_net' || line.channel === 'battalion_net'
      if (goesUp) {
        const result = await distortSitrep(from, line.content)
        if (result.rewritten) {
          upwardContent = result.content
          distortionRecord = result.record
          console.log(`[distort] ${fromCommanderId} sitrep rewritten — ${result.record?.reason ?? '(no reason)'}`)
        }
      }
    }

    for (const aid of audience) {
      const targetCmdr = getCommander(aid)
      // Use the distorted content for upward-rank recipients only; peers and
      // subordinates see the original.
      const isUpwardTarget = !!targetCmdr && (
        from.parent === targetCmdr.id ||
        (from.subordinates.length === 0 && targetCmdr.rank !== 'squad_lead')
      )
      const content = isUpwardTarget ? upwardContent : line.content
      const ev: IncomingEvent = {
        type: 'comms',
        from: fromCommanderId,
        content,
        channel: line.channel,
        ts: Date.now(),
        ...(distortionRecord && isUpwardTarget ? { data: { kind: 'distorted', originalContent: distortionRecord.originalContent, reason: distortionRecord.reason } } : {}),
      }
      const { recipient, redirected } = redirectThroughStaff(aid, ev)
      pushEvent(recipient, ev)
      wokenIds.add(recipient)
      if (redirected) {
        console.log(`[s2] comms from ${fromCommanderId} -> ${aid} routed via S-2 ${recipient}`)
      }
    }

    // Phase 4 (§10.10 E): TTS. Synthesize, then enqueue a play effect for
    // the mod's TTS playback dispatcher. Both paths fail soft.
    if (ttsEnabled()) {
      speak({ commanderId: fromCommanderId, rank: from.rank, text: line.content, kind: 'say' })
        .then((res) => {
          if (res.ok && 'relativeUrl' in res && res.relativeUrl) {
            enqueueEffect('tts_play', fromCommanderId, {
              commanderId: fromCommanderId,
              voiceId: voiceIdFor(fromCommanderId, from.rank),
              text: line.content,
              ttsKind: 'say',
              relativeUrl: res.relativeUrl,
            })
          }
        })
        .catch(() => undefined)
    }
  }

  // Phase 4 (§10.10 E): also synthesize the monologue for director-only
  // playback. Gated by TTS off-by-default so the cost is zero unless opted in.
  if (ttsEnabled() && action.monologue.length > 0) {
    speak({ commanderId: fromCommanderId, rank: from.rank, text: action.monologue, kind: 'monologue' })
      .then((res) => {
        if (res.ok && 'relativeUrl' in res && res.relativeUrl) {
          enqueueEffect('tts_play', fromCommanderId, {
            commanderId: fromCommanderId,
            voiceId: voiceIdFor(fromCommanderId, from.rank),
            text: action.monologue,
            ttsKind: 'monologue',
            relativeUrl: res.relativeUrl,
          })
        }
      })
      .catch(() => undefined)
  }

  return Array.from(wokenIds)
}
