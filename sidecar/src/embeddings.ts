// Phase 3 (M11 hardening): embedding-backed episodic recall.
//
// Ollama exposes an /api/embeddings endpoint. We use a small embedding model
// (defaulting to nomic-embed-text) so episodic entries can be searched by
// meaning rather than substring. Each EpisodicEntry gains an optional vector;
// retrieval returns the top-K by cosine similarity.
//
// Toggled by AIBRIDGE_EMBED=1 to keep the existing string-search path the
// default for environments that don't have the embedding model pulled.

import { Ollama } from 'ollama'

const EMBED_MODEL = process.env.AIBRIDGE_EMBED_MODEL ?? 'nomic-embed-text'
const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'

let client: Ollama | null = null
function getClient(): Ollama {
  if (!client) client = new Ollama({ host: OLLAMA_URL })
  return client
}

export function embeddingsEnabled(): boolean {
  return process.env.AIBRIDGE_EMBED === '1'
}

export async function embed(text: string): Promise<number[] | null> {
  if (!embeddingsEnabled()) return null
  try {
    const r = await getClient().embeddings({ model: EMBED_MODEL, prompt: text })
    return r.embedding
  } catch (e) {
    console.warn(`[embed] failed for model=${EMBED_MODEL}: ${(e as Error).message}`)
    return null
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  if (denom === 0) return 0
  return dot / denom
}

// Search a list of items by their embeddings. Returns top-K (item, score) pairs
// sorted by score descending. Items without an embedding are skipped silently.
export function topK<T extends { vector?: number[] | null }>(
  query: number[],
  items: T[],
  k: number
): Array<{ item: T; score: number }> {
  const scored: Array<{ item: T; score: number }> = []
  for (const it of items) {
    if (!it.vector) continue
    scored.push({ item: it, score: cosineSimilarity(query, it.vector) })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, k)
}
