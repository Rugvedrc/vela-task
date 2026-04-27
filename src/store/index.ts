/**
 * Persistent JSON-based storage for threads and context facts.
 * Reads/writes on each operation to survive process restarts.
 */
import fs from 'fs';
import path from 'path';
import { DataStore, Thread, ContextFact } from '../types';

const DATA_DIR = path.join(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore(): DataStore {
  ensureDataDir();
  if (!fs.existsSync(STORE_FILE)) {
    return { threads: [], facts: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as DataStore;
  } catch {
    return { threads: [], facts: [] };
  }
}

function saveStore(store: DataStore): void {
  ensureDataDir();
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

// ─── Thread operations ─────────────────────────────────────────────────────

export function getThread(threadId: string): Thread | undefined {
  return loadStore().threads.find(t => t.id === threadId);
}

export function getAllThreads(): Thread[] {
  return loadStore().threads;
}

export function saveThread(thread: Thread): void {
  const store = loadStore();
  const idx = store.threads.findIndex(t => t.id === thread.id);
  if (idx >= 0) {
    store.threads[idx] = thread;
  } else {
    store.threads.push(thread);
  }
  saveStore(store);
}

// ─── Fact operations ───────────────────────────────────────────────────────

export function saveFacts(facts: ContextFact[]): void {
  if (facts.length === 0) return;
  const store = loadStore();
  for (const fact of facts) {
    const idx = store.facts.findIndex(f => f.id === fact.id);
    if (idx >= 0) {
      store.facts[idx] = fact;
    } else {
      store.facts.push(fact);
    }
  }
  saveStore(store);
}

export function getAllFacts(): ContextFact[] {
  return loadStore().facts;
}

/**
 * Keyword-based fact search.
 * Scores each fact by how many keywords it matches and returns ranked results.
 */
export function searchFacts(keywords: string[], excludeThreadId?: string): ContextFact[] {
  const facts = loadStore().facts;
  const lowerKw = keywords.map(k => k.toLowerCase());

  const scored = facts
    .filter(f => !excludeThreadId || f.threadId !== excludeThreadId)
    .map(fact => {
      const haystack = [
        fact.person,
        fact.personEmail ?? '',
        fact.category,
        fact.content,
        ...fact.keywords,
      ]
        .join(' ')
        .toLowerCase();

      let score = 0;
      for (const kw of lowerKw) {
        if (haystack.includes(kw)) score += 1;
        // Bonus for exact match on person name or keyword list
        if (fact.keywords.some(fk => fk.toLowerCase() === kw)) score += 1;
      }
      return { fact, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.map(({ fact }) => fact);
}
