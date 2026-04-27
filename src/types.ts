// Core type definitions for the multi-channel scheduling coordinator

export type Channel = 'email' | 'sms';
export type MessageRole = 'user' | 'assistant' | 'external';

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  from?: string;
  timestamp: number;
}

export interface Thread {
  id: string;
  channel: Channel;
  to: string;
  subject?: string;
  messages: Message[];
  participants: string[];
  createdAt: number;
  updatedAt: number;
}

/**
 * A structured fact extracted from a conversation.
 * These are the units of intelligent context retrieval —
 * instead of loading all messages, we index discrete facts.
 */
export interface ContextFact {
  id: string;
  threadId: string;
  channel: Channel;
  person: string;       // Who this fact is about (e.g. "Bob")
  personEmail?: string; // Email/identifier for the person
  category: string;     // 'availability' | 'preference' | 'constraint' | 'contact' | 'general'
  content: string;      // Human-readable fact (e.g. "Available Monday 2-4pm, Wednesday all day")
  keywords: string[];   // Searchable keywords
  extractedAt: number;
}

export interface DataStore {
  threads: Thread[];
  facts: ContextFact[];
}
