#!/usr/bin/env node
/**
 * CLI entry point for the multi-channel scheduling coordinator.
 *
 * Usage patterns:
 *
 *   New outbound thread (agent reaches out):
 *     npx tsx src/index.ts --channel <email|sms> --to <address> "<instruction>"
 *
 *   Inbound reply from external party:
 *     npx tsx src/index.ts --thread <threadId> --from <address> "<reply>"
 *
 *   User follows up in existing thread:
 *     npx tsx src/index.ts --thread <threadId> "<instruction>"
 */
import 'dotenv/config';
import { createOutboundThread, processInboundReply, continueUserThread } from './agent';
import { getThread } from './store';
import { Channel } from './types';

// ─── Argument parsing ──────────────────────────────────────────────────────

interface ParsedArgs {
  channel?: Channel;
  to?: string;
  from?: string;
  thread?: string;
  message: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  const result: Partial<ParsedArgs> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--channel' || arg === '-c') && argv[i + 1]) {
      result.channel = argv[++i] as Channel;
    } else if ((arg === '--to' || arg === '-t') && argv[i + 1]) {
      result.to = argv[++i];
    } else if ((arg === '--from' || arg === '-f') && argv[i + 1]) {
      result.from = argv[++i];
    } else if ((arg === '--thread' || arg === '-T') && argv[i + 1]) {
      result.thread = argv[++i];
    } else if (!arg.startsWith('--') && !arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  result.message = positional.join(' ');
  return result as ParsedArgs;
}

function validateChannel(ch: string): Channel {
  if (ch === 'email' || ch === 'sms') return ch;
  throw new Error(`Unknown channel "${ch}". Must be "email" or "sms".`);
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const isMock = process.env.USE_MOCK === 'true';

  if (!process.env.ANTHROPIC_API_KEY && !isMock) {
    console.error(
      'Error: ANTHROPIC_API_KEY environment variable is not set.\n' +
        'Set it with: export ANTHROPIC_API_KEY=<your-key>\n' +
        'Or add it to a .env file in the project root.\n\n' +
        'To run a demo without an API key: USE_MOCK=true npx tsx src/index.ts ...'
    );
    process.exit(1);
  }

  const args = parseArgs(process.argv.slice(2));

  if (!args.message.trim()) {
    console.error(
      'Error: No message provided.\n\n' +
        'Usage:\n' +
        '  New thread:     npx tsx src/index.ts --channel <email|sms> --to <address> "<message>"\n' +
        '  Inbound reply:  npx tsx src/index.ts --thread <id> --from <address> "<reply>"\n' +
        '  User follow-up: npx tsx src/index.ts --thread <id> "<message>"'
    );
    process.exit(1);
  }

  // ── Case 1: Inbound reply from external party ────────────────────────────
  if (args.thread && args.from) {
    const { summary } = await processInboundReply(args.thread, args.from, args.message);
    console.log(summary);
    return;
  }

  // ── Case 2: New outbound thread ──────────────────────────────────────────
  if (args.channel && args.to) {
    const channel = validateChannel(args.channel);
    const result = await createOutboundThread(args.message, channel, args.to);

    console.log(`OK`);
    console.log(`Channel: ${result.channel}`);
    console.log(`To: ${result.to}`);
    console.log(`Thread ID: ${result.threadId}`);
    console.log('\nMessage:');
    console.log(result.outboundMessage);
    return;
  }

  // ── Case 3: User follows up in existing thread ───────────────────────────
  if (args.thread) {
    const thread = getThread(args.thread);
    if (!thread) {
      console.error(`Error: Thread "${args.thread}" not found.`);
      process.exit(1);
    }
    const { response } = await continueUserThread(args.thread, args.message);
    console.log(`OK`);
    console.log('\nMessage:');
    console.log(response);
    return;
  }

  // ── No valid combination ─────────────────────────────────────────────────
  console.error(
    'Error: Invalid arguments.\n\n' +
      'Provide one of:\n' +
      '  --channel <email|sms> --to <address>     (new outbound thread)\n' +
      '  --thread <id> --from <address>           (inbound reply)\n' +
      '  --thread <id>                            (user follow-up)'
  );
  process.exit(1);
}

main().catch(err => {
  console.error('Fatal error:', (err as Error).message);
  process.exit(1);
});
