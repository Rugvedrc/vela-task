/**
 * Mock Claude client for demo/testing purposes.
 * Returns realistic pre-canned responses that simulate the full scheduling workflow.
 */
import { Channel } from '../types';

export interface MockResponse {
  content: Array<{ type: 'text'; text: string }>;
}

type MockCall = {
  systemPrompt?: string;
  userContent: string;
  channel?: Channel;
  to?: string;
};

function detectIntent(content: string): string {
  const lower = content.toLowerCase();
  if (lower.includes('search keyword') || lower.includes('extract search keyword')) return 'keywords';
  if (lower.includes('extract key scheduling') || lower.includes('extract key facts')) return 'extract';
  if (lower.includes('acknowledgment') || lower.includes('generate a 1-2 sentence')) return 'ack';

  // Extract the user instruction portion to detect synthesis intent
  // We check ONLY the instruction text (not format hints or context blocks)
  const instrMatch = lower.match(/user instruction:\s*(.+?)(?:\n|cross-thread context|channel formatting)/s);
  const instruction = instrMatch ? instrMatch[1].trim() : lower;

  // Synthesis: user instruction must actively request scheduling/confirmation
  const isSynthesisRequest =
    /\b(schedule|confirm|find.*overlap|book.*meeting|set up.*meeting)\b/.test(instruction);

  // Use instruction text for person checks (not full prompt) to avoid false positives
  // from example text in format guidelines
  const instrHas = (name: string): boolean => instruction.includes(name.toLowerCase());

  if (isSynthesisRequest && instrHas('bob') && instrHas('sarah')) return 'synthesize_bob_sarah';
  // Alex/Jordan synthesis: must be explicitly about scheduling/updating, not just outreach to one of them
  const isAlexJordanSynthesis =
    (isSynthesisRequest || instruction.includes('update')) &&
    instrHas('alex') &&
    instrHas('jordan');
  const isLisaUpdate =
    lower.includes('update') && lower.includes('lisa') && instrHas('alex');
  if (isAlexJordanSynthesis || isLisaUpdate) return 'synthesize_alex_jordan';
  if (isSynthesisRequest && instrHas('bob') && instrHas('carol')) return 'synthesize_bob_carol';

  if (lower.includes('draft the outbound email') || lower.includes('draft the outbound sms')) {
    if (lower.includes('draft the outbound sms')) return 'draft_sms';
    return 'draft_email';
  }
  return 'generic';
}

const MOCK_RESPONSES: Record<string, (call: MockCall) => string> = {
  keywords: (call) => {
    const lower = call.userContent.toLowerCase();
    if (lower.includes('bob') && lower.includes('sarah')) {
      return '["bob", "sarah", "availability", "meeting", "schedule"]';
    }
    if (lower.includes('alex') && lower.includes('jordan')) {
      return '["alex", "jordan", "availability", "interview"]';
    }
    if (lower.includes('bob') && lower.includes('carol')) {
      return '["bob", "carol", "availability", "friday"]';
    }
    return '["availability", "schedule", "meeting"]';
  },

  extract: (call) => {
    const lower = call.userContent.toLowerCase();
    if (lower.includes('monday 2-4pm') || lower.includes('wednesday all day')) {
      return JSON.stringify([{
        person: 'Bob',
        personEmail: 'bob@example.com',
        category: 'availability',
        content: 'Available Monday 2-4pm and Wednesday all day',
        keywords: ['bob', 'availability', 'monday', 'wednesday', 'next week'],
      }]);
    }
    if (lower.includes('tuesday or wednesday')) {
      return JSON.stringify([{
        person: 'Sarah',
        personEmail: 'sarah@example.com',
        category: 'availability',
        content: 'Available Tuesday or Wednesday afternoon',
        keywords: ['sarah', 'availability', 'tuesday', 'wednesday', 'afternoon'],
      }]);
    }
    if (lower.includes('friday') && (lower.includes('giving notice') || lower.includes('only do friday'))) {
      return JSON.stringify([{
        person: 'Alex',
        personEmail: 'alex@example.com',
        category: 'constraint',
        content: 'Only available Friday next week — giving notice at current job Mon-Thu',
        keywords: ['alex', 'availability', 'friday', 'candidate', 'constraint'],
      }]);
    }
    if (lower.includes('conference friday') || (lower.includes('jordan') && lower.includes('any other day'))) {
      return JSON.stringify([{
        person: 'Jordan',
        personEmail: 'jordan@example.com',
        category: 'availability',
        content: 'Available Mon-Thu next week — at conference Friday',
        keywords: ['jordan', 'availability', 'monday', 'tuesday', 'wednesday', 'thursday'],
      }]);
    }
    if (lower.includes('friday afternoon') || lower.includes('after 2pm')) {
      return JSON.stringify([{
        person: 'Bob',
        personEmail: 'bob@example.com',
        category: 'availability',
        content: 'Available Friday afternoon (after 2pm)',
        keywords: ['bob', 'availability', 'friday', 'afternoon'],
      }]);
    }
    if (lower.includes('all day friday') || (lower.includes('carol') && lower.includes('free all day'))) {
      return JSON.stringify([{
        person: 'Carol',
        personEmail: 'carol@example.com',
        category: 'availability',
        content: 'Available all day Friday',
        keywords: ['carol', 'availability', 'friday'],
      }]);
    }
    return '[]';
  },

  ack: (call) => {
    const lower = call.userContent.toLowerCase();
    if (lower.includes('monday 2-4pm') || lower.includes('wednesday all day')) {
      return "OK. Noted Bob's availability: Monday 2-4pm, Wednesday all day.";
    }
    if (lower.includes('tuesday or wednesday')) {
      return "OK. Noted Sarah's availability: Tuesday or Wednesday afternoon.";
    }
    if (lower.includes('giving notice') || lower.includes('only do friday')) {
      return "OK. Noted Alex is only available Friday next week (giving notice Mon-Thu).";
    }
    if (lower.includes('conference friday') || lower.includes('any other day')) {
      return "OK. Noted Jordan is available Mon-Thu but at a conference Friday.";
    }
    if (lower.includes('friday afternoon') || lower.includes('after 2pm')) {
      return "OK. Noted Bob (SMS) is free Friday afternoon after 2pm.";
    }
    if (lower.includes('all day friday') || lower.includes('free all day')) {
      return "OK. Noted Carol (Email) is available all day Friday.";
    }
    return 'OK. Reply received and noted.';
  },

  draft_email: (call) => {
    // Use `to` address for routing (immune to cross-thread context contamination)
    const toAddr = (call.to ?? '').toLowerCase();
    if (toAddr.includes('bob')) {
      return `Subject: Availability Next Week

Hi Bob,

I hope this message finds you well. I'm reaching out to find a convenient time for us to meet next week.

Could you please let me know your available windows? Any days or times that work well for you?

Looking forward to hearing from you.

Best regards`;
    }
    if (toAddr.includes('sarah')) {
      return `Subject: Meeting Availability — Interview with Bob

Hi Sarah,

I wanted to touch base regarding scheduling some time for an interview with Bob next week.

Would you be able to share your available windows? I'm trying to find a slot that works for both of you.

Thanks so much for your help!

Best regards`;
    }
    if (toAddr.includes('alex')) {
      return `Subject: Interview Scheduling — Availability Next Week

Hi Alex,

We're excited to move forward with your interview! To make scheduling easy, could you please share your availability next week?

Please let us know any days and times that work best for you.

Looking forward to connecting!

Best regards`;
    }
    if (toAddr.includes('jordan')) {
      return `Subject: Interview Availability — Alex

Hi Jordan,

We're coordinating Alex's interview and wanted to check your availability next week.

Could you let me know which days and times work best for you? We want to find a slot that fits your schedule.

Thank you!

Best regards`;
    }
    if (toAddr.includes('carol')) {
      return `Subject: Meeting on Friday

Hi Carol,

I wanted to reach out to see if you'd be available for a meeting on Friday.

Please let me know if Friday works for you and what time would be most convenient.

Best regards`;
    }
    return `Subject: Meeting Coordination

Hi,

I wanted to reach out regarding our upcoming meeting coordination.

Please share your availability and I'll work to find a time that suits everyone.

Best regards`;
  },

  draft_sms: (call) => {
    // Use `to` address for routing
    const toAddr = (call.to ?? '').toLowerCase();
    if (toAddr.includes('sarah')) {
      return "Hi Sarah! When are you free to meet with Bob next week? Looking for a time that works for both of you 📅";
    }
    if (toAddr.includes('bob')) {
      return "Hey Bob! Are you free Friday for a meeting? Let me know what time works! 🗓️";
    }
    if (toAddr.includes('jordan')) {
      return "Hi Jordan! When can you interview Alex next week? Any days/times that work for you? 👋";
    }
    return "Hi! Quick question — when are you available? Let me know what works! 😊";
  },

  synthesize_bob_sarah: () => {
    return `Subject: Bob & Sarah Meeting — Wednesday Afternoon

Hi,

Based on the availability I've gathered from my conversations:

  • Bob: Monday 2–4pm, Wednesday all day
  • Sarah: Tuesday or Wednesday afternoon

The overlapping window is Wednesday afternoon.

I recommend scheduling for Wednesday 2:00–3:00 PM.

Please let me know if you'd like me to send calendar invites to both parties, or if any adjustments are needed.

Best regards`;
  },

  synthesize_alex_jordan: () => {
    return `Subject: Update on Alex's Interview with Jordan — Scheduling Conflict

Hi Lisa,

I've gathered availability for Alex's interview with Jordan, and unfortunately there is no overlap next week:

  • Alex (candidate): Only available Friday — giving notice at current job Mon–Thu
  • Jordan (hiring manager): Available Mon–Thu — at a conference Friday

There is no overlap next week.

Suggested options:
  1. Ask if Jordan can do a quick video call from the conference on Friday
  2. See if Alex can step away for a lunch-hour call Mon–Thu
  3. Push the interview to the following week

How would you like me to proceed? I'm happy to reach back out to either party with the next steps.

Best regards`;
  },

  synthesize_bob_carol: () => {
    return `Subject: Friday Meeting — Bob & Carol

Hi,

Great news! I've confirmed availability from both parties for Friday:

  • Bob (SMS): Available Friday afternoon, after 2:00 PM
  • Carol (Email): Available all day Friday

Both are free Friday afternoon. I recommend scheduling for Friday 2:00–3:00 PM.

Shall I send calendar invites to Bob and Carol to confirm the time?

Best regards`;
  },

  generic: (call) => {
    if (call.channel === 'sms') {
      return "Hi! I wanted to reach out about scheduling. When are you available? 😊";
    }
    return `Subject: Meeting Coordination

Hi,

Thank you for reaching out. I'm happy to help coordinate scheduling.

Please share your availability and I'll make sure we find a time that works for everyone.

Best regards`;
  },
};

export function getMockResponse(call: MockCall): MockResponse {
  const intent = detectIntent(call.userContent);
  const handler = MOCK_RESPONSES[intent] ?? MOCK_RESPONSES.generic;
  const text = handler(call);
  return { content: [{ type: 'text', text }] };
}
