// Phase 2 (§10.5, §10.9 M9): sitrep distortion through the chain.
//
// As reports walk up from squad lead → platoon → company → battalion, each hop
// may rewrite the content in a persona-conditioned way. An anxious LT
// exaggerates casualties; a careerist captain downplays setbacks. The
// director-facing forensic log preserves both the original and the rewrite so
// later trust-reconciliation can compare them.
//
// Gated by AIBRIDGE_DISTORT=1. Off by default — every rewrite is an LLM call
// and the budget needs to be measured before this is on for routine sitreps
// (§10.8 #1).

import { thinkFreeText } from './llm.js'
import { renderPersona } from './personas.js'
import type { CommanderState } from './state.js'

export type DistortionRecord = {
  ts: number
  hopFrom: string                   // commander id whose tick produced the rewrite
  originalContent: string
  rewrittenContent: string
  reason: string                    // short note on what changed and why
}

const distortionLog: DistortionRecord[] = []

export function distortionEnabled(): boolean {
  return process.env.AIBRIDGE_DISTORT === '1'
}

export function shouldDistort(content: string): boolean {
  // Cheap heuristic to spare the budget on routine "moving to PHL-04, no contact"
  // sitreps. We only distort reports that mention people, casualties, contact,
  // or strong sentiment. Refines in M9 hardening.
  const wordsThatMatter = /(casualt|killed|wounded|contact|ambush|retreat|fall back|hold|breach|surrender|out of|need|request)/i
  return wordsThatMatter.test(content)
}

export async function distortSitrep(
  hop: CommanderState,
  originalContent: string
): Promise<{ content: string; rewritten: boolean; record?: DistortionRecord }> {
  if (!distortionEnabled()) return { content: originalContent, rewritten: false }
  if (!shouldDistort(originalContent)) return { content: originalContent, rewritten: false }

  const persona = renderPersona(hop.persona)
  const system = [
    `You are ${hop.name}, a ${hop.rank.replace('_', ' ')}. You are about to relay a sitrep up the chain.`,
    persona,
    'You are not in a position to lie outright, but your persona biases how you frame what you pass up. An anxious officer makes it sound worse than it is. An ambitious one makes it sound under control. A by-the-book one mostly passes it verbatim.',
    'Rewrite the sitrep in your own voice, one or two short sentences. Do not invent units, places, or people not in the source. Do not contradict the source. Frame, do not fabricate.',
    'Output: a JSON object {"rewrite": "...", "reason": "..."} where reason is one sentence on what you changed and why.',
  ].join('\n\n')

  const user = `Original sitrep below — your job is to relay it upward in your voice.\n\nSITREP:\n${originalContent}`

  try {
    const t = await thinkFreeText(hop.rank, system, user)
    // Try to extract JSON. If parsing fails, fall back to verbatim.
    const m = t.text.match(/\{[\s\S]*\}/)
    if (!m) return { content: originalContent, rewritten: false }
    const parsed = JSON.parse(m[0]) as { rewrite?: string; reason?: string }
    if (!parsed.rewrite || typeof parsed.rewrite !== 'string') {
      return { content: originalContent, rewritten: false }
    }
    const record: DistortionRecord = {
      ts: Date.now(),
      hopFrom: hop.id,
      originalContent,
      rewrittenContent: parsed.rewrite,
      reason: parsed.reason ?? '(no reason given)',
    }
    distortionLog.push(record)
    return { content: parsed.rewrite, rewritten: true, record }
  } catch (e) {
    console.warn(`[distort] ${hop.id} failed: ${(e as Error).message} — passing verbatim`)
    return { content: originalContent, rewritten: false }
  }
}

export function listDistortions(): DistortionRecord[] {
  return distortionLog.slice()
}

export function clearDistortionLog(): void {
  distortionLog.length = 0
}
