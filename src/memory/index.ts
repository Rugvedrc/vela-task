/**
 * Intelligent context memory module.
 *
 * Design philosophy:
 * - Extract discrete *facts* from each new message using a lightweight model.
 * - When a new request arrives, use a lightweight model to derive relevant
 *   search keywords, then fetch only matching facts (not all history).
 * - This keeps the main prompt lean and scales to hundreds of threads.
 */
import Anthropic from '@anthropic-ai/sdk';
import { v4 as uuidv4 } from 'uuid';
import { Thread, ContextFact } from '../types';
import { saveFacts, searchFacts } from '../store';
import { getMockResponse } from '../mock/responses';

const USE_MOCK = process.env.USE_MOCK === 'true';
const client = USE_MOCK ? null : new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function callModel(prompt: string, maxTokens: number): Promise<string> {
  if (USE_MOCK) {
    const mock = getMockResponse({ userContent: prompt });
    return mock.content[0].text;
  }
  const response = await client!.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: prompt }],
  });
  return response.content[0].type === 'text' ? response.content[0].text.trim() : '';
}

// ─── Fact Extraction ───────────────────────────────────────────────────────

/**
 * Extract structured facts from a new inbound message.
 * Uses claude-haiku (fast, cheap) to keep overhead minimal.
 */
export async function extractAndStoreFacts(
  thread: Thread,
  newMessage: string,
  fromPerson?: string
): Promise<ContextFact[]> {
  const recentMessages = thread.messages.slice(-6);
  const conversationCtx = recentMessages
    .map(m => `[${m.role}${m.from ? ` from ${m.from}` : ''}]: ${m.content}`)
    .join('\n');

  const prompt = `You are a scheduling information extractor.

Extract key scheduling facts from the NEW MESSAGE below. Focus on:
- Availability windows (dates, times, days someone is free or busy)
- Scheduling constraints (conflicts, deadlines, hard limits)
- Preferences (preferred times, communication preferences)
- Role/context (who they are: candidate, hiring manager, recruiter, etc.)

Thread metadata:
- Channel: ${thread.channel}
- Primary participant: ${fromPerson ?? thread.to} (email: ${thread.to})

Recent conversation context (for reference only):
${conversationCtx || '(none)'}

NEW MESSAGE (extract key facts from this):
"${newMessage}"

Return a JSON array. Each element must have exactly these fields:
{
  "person": "<name or email of who the fact is about>",
  "personEmail": "<email/identifier if known>",
  "category": "<one of: availability | constraint | preference | role | general>",
  "content": "<concise fact statement>",
  "keywords": ["<keyword1>", "<keyword2>", ...]
}

If no facts are extractable, return [].
Return ONLY valid JSON — no markdown fences, no explanation.`;

  try {
    const text = await callModel(prompt, 600);
    const raw: Array<{
      person: string;
      personEmail?: string;
      category: string;
      content: string;
      keywords: string[];
    }> = JSON.parse(text);

    const facts: ContextFact[] = raw.map(f => ({
      id: uuidv4(),
      threadId: thread.id,
      channel: thread.channel,
      person: f.person || fromPerson || thread.to,
      personEmail: f.personEmail || thread.to,
      category: f.category || 'general',
      content: f.content,
      keywords: Array.isArray(f.keywords) ? f.keywords : [],
      extractedAt: Date.now(),
    }));

    saveFacts(facts);
    return facts;
  } catch {
    // Extraction failure is non-fatal; continue without facts
    return [];
  }
}

// ─── Context Retrieval ─────────────────────────────────────────────────────

/**
 * Derive search keywords from a user query using a lightweight model,
 * then fetch only the relevant facts from all previous threads.
 *
 * This is the core "intelligent retrieval" — we never dump all history.
 */
export async function retrieveRelevantContext(
  query: string,
  currentThreadId: string
): Promise<ContextFact[]> {
  const keywordPrompt = `Extract search keywords from this scheduling request to find relevant stored context.

Request: "${query}"

Return a JSON array of lowercase keyword strings. Include:
- Person names (first and last)
- Email addresses if present
- Information types needed (e.g. "availability", "constraint", "preference")
- Company/role names if relevant

Return ONLY a JSON array of strings — no markdown, no explanation.`;

  let keywords: string[] = [];
  try {
    const text = await callModel(keywordPrompt, 200);
    keywords = JSON.parse(text);
  } catch {
    // Fallback: naive word split
    keywords = query
      .toLowerCase()
      .split(/\W+/)
      .filter(w => w.length > 3);
  }

  return searchFacts(keywords, currentThreadId);
}
