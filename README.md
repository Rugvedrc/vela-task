# Multi-Channel Scheduling Coordinator

A CLI-based AI scheduling assistant that coordinates meetings across **Email** and **SMS** channels, with intelligent cross-thread context retrieval powered by Claude (Anthropic).

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Set your Anthropic API key
cp .env.example .env
# Edit .env and add: ANTHROPIC_API_KEY=sk-ant-...

# 3. Run (example: start a new email thread)
npx tsx src/index.ts --channel email --to bob@example.com "Ask Bob for his availability next week"

# Demo mode (no API key needed — uses pre-canned responses)
USE_MOCK=true npx tsx src/index.ts --channel email --to bob@example.com "Ask Bob for his availability next week"
```

---

## CLI Reference

### New Outbound Thread (Agent reaches out)
```bash
npx tsx src/index.ts --channel <email|sms> --to <address> "<instruction>"
```

### Inbound Reply from External Party
```bash
npx tsx src/index.ts --thread <threadId> --from <address> "<reply>"
```

### User Follows Up in Existing Thread
```bash
npx tsx src/index.ts --thread <threadId> "<instruction>"
```

---

## Example Scenarios

### Scenario 1 — Cross-Thread Availability Aggregation

```bash
# Thread 1: Email Bob for availability
npx tsx src/index.ts --channel email --to bob@example.com "Ask Bob for his availability next week"
# → Thread ID: thread_abc123

# Bob replies
npx tsx src/index.ts --thread thread_abc123 --from bob@example.com \
  "I'm free Monday 2-4pm and Wednesday all day"
# → OK. Noted Bob's availability: Monday 2-4pm, Wednesday all day.

# Thread 2: SMS Sarah to ask when she can meet Bob
npx tsx src/index.ts --channel sms --to sarah@example.com "Ask Sarah when she can interview Bob"
# → Thread ID: thread_def456

# Sarah replies
npx tsx src/index.ts --thread thread_def456 --from sarah@example.com \
  "Tuesday or Wednesday afternoon works for me"
# → OK. Noted Sarah's availability: Tuesday or Wednesday afternoon.

# Thread 3: Agent automatically finds the overlap using cross-thread context
npx tsx src/index.ts --channel email --to manager@example.com "Schedule Bob and Sarah's meeting"
# → Subject: Bob & Sarah Meeting — Wednesday Afternoon
# → Bob: Monday 2–4pm, Wednesday all day
# → Sarah: Tuesday or Wednesday afternoon
# → Overlap: Wednesday afternoon → recommend Wednesday 2:00–3:00 PM
```

### Scenario 2 — Multi-Channel Parallel Outreach

```bash
# Reach out to Bob via SMS and Carol via Email simultaneously
npx tsx src/index.ts --channel sms  --to bob@example.com  "Schedule a meeting with Bob for Friday via SMS"
npx tsx src/index.ts --channel email --to carol@example.com "Schedule a meeting with Carol for Friday via email"

# Both reply
npx tsx src/index.ts --thread <bob-thread>   --from bob@example.com   "Friday afternoon works, after 2pm"
npx tsx src/index.ts --thread <carol-thread> --from carol@example.com "Yes, I'm free all day Friday"

# Synthesize across both threads
npx tsx src/index.ts --channel email --to coordinator@example.com \
  "Schedule the meeting for Bob and Carol on Friday"
# → Both free Friday afternoon → recommend Friday 2:00–3:00 PM
```

### Scenario 3 — Recruiting Coordination with Conflict

```bash
# Email Alex (candidate)
npx tsx src/index.ts --channel email --to alex@example.com \
  "Email Alex to get his availability for an interview next week"
# Alex replies: "I can only do Friday - giving notice Mon-Thu"

# SMS Jordan (hiring manager)
npx tsx src/index.ts --channel sms --to jordan@example.com \
  "Text Jordan to see when they can interview Alex"
# Jordan replies: "I'm at a conference Friday. Any other day works."

# Update Lisa (recruiter) — agent detects the conflict
npx tsx src/index.ts --channel email --to lisa@example.com \
  "Update Lisa on scheduling Alex's interview with Jordan"
# → Conflict detected: Alex=Fri only, Jordan=Mon-Thu only
# → Agent surfaces 3 options to resolve the conflict
```

---

## Architecture

```
src/
├── index.ts          CLI entry point — parses args, routes to agent functions
├── types.ts          Type definitions (Thread, Message, ContextFact, Channel)
├── store/
│   └── index.ts      JSON-based persistent storage (threads + facts)
├── memory/
│   └── index.ts      Intelligent context extraction & retrieval
├── channels/
│   └── index.ts      Channel config (Email vs SMS tone/format rules)
├── agent/
│   └── index.ts      Main orchestration (createOutboundThread, processInboundReply, continueUserThread)
└── mock/
    └── responses.ts  Pre-canned responses for demo/testing without API

data/
└── store.json        Persisted state (auto-created on first run)
```

### Key Design Decisions

#### 1. Intelligent Context Retrieval (Not Context Window Abuse)

**Problem**: With hundreds of threads, dumping all message history into one prompt is O(n) in token cost and will quickly exceed context limits.

**Solution**: Two-phase retrieval using a lightweight model (claude-haiku):

```
1. Extract discrete facts from each inbound message
   e.g. "Bob is available Monday 2-4pm, Wednesday all day"
   
2. When processing a new request, extract search keywords
   e.g. "Schedule Bob and Sarah" → ["bob", "sarah", "availability"]
   
3. Score-rank facts by keyword match, inject only the top hits
```

This means Thread C processing "Schedule Bob and Sarah" only gets 2 facts (10 tokens), not 50 messages (2000 tokens).

#### 2. Fact Store (Structured Memory)

Facts are typed objects with keywords, enabling efficient search:

```typescript
interface ContextFact {
  person: string;     // "Bob"
  personEmail?: string;
  category: string;   // "availability" | "constraint" | "preference"
  content: string;    // "Available Monday 2-4pm and Wednesday all day"
  keywords: string[]; // ["bob", "availability", "monday", "wednesday"]
  threadId: string;   // Which thread this came from
  channel: Channel;   // Which channel
}
```

#### 3. Channel Abstraction

Each channel (Email/SMS) has its own config:
- **Email**: Formal tone, Subject line, proper greeting/sign-off, up to 1500 chars
- **SMS**: Casual, concise, no subject, up to 320 chars

Adding a new channel (e.g. Slack) only requires a new entry in `src/channels/index.ts`.

#### 4. Process-Restart Persistence

All state is stored in `data/store.json` and loaded fresh on each CLI invocation. No in-memory state — every run reads and writes atomically.

---

## Environment Variables

| Variable | Description |
|---|---|
| `ANTHROPIC_API_KEY` | Your Anthropic API key (required for live mode) |
| `USE_MOCK=true` | Use pre-canned responses (no API key needed, for demos/testing) |

---

## Project Structure

```
vela-task/
├── src/                Source code
├── data/               Auto-created; stores threads.json + facts
├── .env.example        Template for environment variables
├── package.json
├── tsconfig.json
└── README.md
```

---

## Tradeoffs & Future Improvements

| Tradeoff | Current | Future |
|---|---|---|
| Storage | JSON file (simple, but not concurrent-safe) | SQLite / Redis |
| Fact retrieval | Keyword scoring | Vector embeddings (semantic search) |
| Model routing | Haiku for extraction, Sonnet for drafting | Configurable per-task |
| Thread resumption | Full rebuild from disk | Incremental WAL |
