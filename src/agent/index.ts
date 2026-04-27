/**
 * Main scheduling agent.
 *
 * Responsibilities:
 * 1. createOutboundThread  — user instructs agent to reach out to someone
 * 2. processInboundReply   — external party replies to an existing thread
 * 3. continueUserThread    — user follows up in an existing thread
 *
 * Cross-thread context is provided by the memory module, which retrieves
 * only *relevant* facts — never the full history of all threads.
 */
import Anthropic from '@anthropic-ai/sdk';
import { v4 as uuidv4 } from 'uuid';
import { Thread, Message, Channel, ContextFact } from '../types';
import { getThread, saveThread } from '../store';
import { extractAndStoreFacts, retrieveRelevantContext } from '../memory';
import { getChannelConfig } from '../channels';
import { getMockResponse } from '../mock/responses';

const USE_MOCK = process.env.USE_MOCK === 'true';
const client = USE_MOCK ? null : new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ─── System prompt ─────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a professional multi-channel scheduling coordinator assistant.

Your job is to:
- Draft outbound messages on behalf of the user to gather availability or confirm meetings
- Process incoming replies and extract scheduling information
- Synthesize availability across multiple people and threads to recommend meeting times
- Handle scheduling conflicts constructively, proposing alternatives

When you receive "Cross-thread context" (facts from other conversations), you MUST use
that information to provide accurate, well-informed scheduling recommendations.

Always:
- Match the tone and format for the channel (email vs SMS)
- Acknowledge facts you learned from other threads when they're relevant
- Make clear, actionable scheduling recommendations whenever you have enough information
- Be concise — don't repeat yourself`;

// ─── Helpers ───────────────────────────────────────────────────────────────

function makeMessage(role: Message['role'], content: string, from?: string): Message {
  return { id: uuidv4(), role, content, from, timestamp: Date.now() };
}

function formatContextBlock(facts: ContextFact[]): string {
  if (facts.length === 0) return '';
  const lines = facts.map(
    f =>
      `  • ${f.person}${f.personEmail && f.personEmail !== f.person ? ` <${f.personEmail}>` : ''} ` +
      `[${f.category} via ${f.channel}]: ${f.content}`
  );
  return `\n\nCross-thread context retrieved from other conversations:\n${lines.join('\n')}`;
}

// Build the Claude messages array from a thread's history
function buildClaudeHistory(
  thread: Thread
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const msg of thread.messages) {
    if (msg.role === 'user') {
      history.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'assistant') {
      history.push({ role: 'assistant', content: msg.content });
    } else {
      // 'external' replies are shown as user turns with attribution
      history.push({
        role: 'user',
        content: `[Reply from ${msg.from ?? 'external party'}]: ${msg.content}`,
      });
    }
  }

  return history;
}

async function callMainModel(
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  maxTokens: number,
  channel?: Channel,
  to?: string
): Promise<string> {
  if (USE_MOCK) {
    // Use the last user message as the prompt for mock detection
    const lastUser = [...messages].reverse().find(m => m.role === 'user');
    const mock = getMockResponse({
      userContent: lastUser?.content ?? '',
      systemPrompt,
      channel,
      to,
    });
    return mock.content[0].text;
  }
  const response = await client!.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
  });
  return response.content[0].type === 'text' ? response.content[0].text.trim() : '';
}

async function callFastModel(prompt: string, maxTokens: number): Promise<string> {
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

// ─── Public API ────────────────────────────────────────────────────────────

export interface OutboundResult {
  threadId: string;
  channel: Channel;
  to: string;
  outboundMessage: string;
}

/**
 * User instructs the agent to reach out to someone on a given channel.
 * Creates a new thread and drafts the first outbound message.
 */
export async function createOutboundThread(
  userInstruction: string,
  channel: Channel,
  to: string
): Promise<OutboundResult> {
  const threadId = `thread_${uuidv4().slice(0, 8)}`;
  const thread: Thread = {
    id: threadId,
    channel,
    to,
    messages: [],
    participants: [to],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // Retrieve relevant context from *other* threads before drafting
  const contextFacts = await retrieveRelevantContext(userInstruction, threadId);
  const contextBlock = formatContextBlock(contextFacts);
  const channelCfg = getChannelConfig(channel);

  // Store user instruction in thread
  thread.messages.push(makeMessage('user', userInstruction));

  const draftPrompt =
    `Draft the outbound ${channelCfg.name} message to send to ${to}.\n\n` +
    `User instruction: ${userInstruction}` +
    contextBlock +
    `\n\nChannel formatting rules:\n` +
    `- Tone: ${channelCfg.toneGuidelines}\n` +
    `- Format: ${channelCfg.formatGuidelines}\n` +
    `- Max length: ${channelCfg.maxMessageLength} characters\n\n` +
    `Output ONLY the message to send — no commentary, no preamble.`;

  const outboundText = await callMainModel(
    SYSTEM_PROMPT,
    [{ role: 'user', content: draftPrompt }],
    800,
    channel,
    to
  );

  thread.messages.push(makeMessage('assistant', outboundText));
  thread.updatedAt = Date.now();
  saveThread(thread);

  return { threadId, channel, to, outboundMessage: outboundText };
}

/**
 * An external party replies to an existing thread.
 * Extracts facts from the reply and acknowledges receipt.
 */
export async function processInboundReply(
  threadId: string,
  from: string,
  replyContent: string
): Promise<{ summary: string }> {
  const thread = getThread(threadId);
  if (!thread) throw new Error(`Thread not found: ${threadId}`);

  // Add the external reply to the thread
  thread.messages.push(makeMessage('external', replyContent, from));

  // Extract and store facts from this reply — this is how context flows across threads
  const extractedFacts = await extractAndStoreFacts(thread, replyContent, from);

  // Generate a brief acknowledgment using the fast model
  const ackPrompt =
    `Generate a 1-2 sentence acknowledgment of this reply for the operator's console.\n` +
    `Summarize what scheduling information was noted.\n\n` +
    `From: ${from}\n` +
    `Channel: ${thread.channel}\n` +
    `Message: "${replyContent}"\n` +
    (extractedFacts.length > 0
      ? `Facts extracted:\n${extractedFacts.map(f => `  - ${f.content}`).join('\n')}\n\n`
      : '') +
    `Return only the acknowledgment text.`;

  const summary = await callFastModel(ackPrompt, 150);

  thread.messages.push(makeMessage('assistant', summary));
  thread.updatedAt = Date.now();
  saveThread(thread);

  return { summary };
}

/**
 * The user sends a follow-up message in an existing thread
 * (e.g. "now schedule them" after gathering availability).
 */
export async function continueUserThread(
  threadId: string,
  userMessage: string
): Promise<{ response: string }> {
  const thread = getThread(threadId);
  if (!thread) throw new Error(`Thread not found: ${threadId}`);

  // Retrieve fresh cross-thread context for this new instruction
  const contextFacts = await retrieveRelevantContext(userMessage, threadId);
  const contextBlock = formatContextBlock(contextFacts);
  const channelCfg = getChannelConfig(thread.channel);

  thread.messages.push(makeMessage('user', userMessage));

  // Build history for Claude (limited window — only last 10 exchanges)
  const history = buildClaudeHistory(thread).slice(-20);

  // Replace the last user turn with an enriched version
  if (history.length > 0 && history[history.length - 1].role === 'user') {
    history[history.length - 1].content =
      userMessage +
      contextBlock +
      `\n\nChannel: ${thread.channel} | Recipient: ${thread.to}\n` +
      `Format rules — Tone: ${channelCfg.toneGuidelines}. Format: ${channelCfg.formatGuidelines}`;
  }

  const responseText = await callMainModel(
    SYSTEM_PROMPT,
    history,
    1000,
    thread.channel,
    thread.to
  );

  thread.messages.push(makeMessage('assistant', responseText));
  thread.updatedAt = Date.now();
  saveThread(thread);

  return { response: responseText };
}
