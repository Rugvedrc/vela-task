/**
 * Channel configuration for Email and SMS.
 * Encapsulates tone, formatting rules, and response constraints
 * so that adding a new channel only requires adding a config entry here.
 */
import { Channel } from '../types';

export interface ChannelConfig {
  name: string;
  formal: boolean;
  toneGuidelines: string;
  formatGuidelines: string;
  maxMessageLength: number;
}

const CHANNEL_CONFIGS: Record<Channel, ChannelConfig> = {
  email: {
    name: 'Email',
    formal: true,
    toneGuidelines:
      'Professional and courteous. Use complete sentences and proper grammar.',
    formatGuidelines:
      'Include a Subject line, proper greeting (e.g. "Hi [Name],"), ' +
      'well-structured body paragraphs, and a polite sign-off (e.g. "Best regards,").',
    maxMessageLength: 1500,
  },
  sms: {
    name: 'SMS',
    formal: false,
    toneGuidelines:
      'Friendly and concise. Conversational tone. Use plain language.',
    formatGuidelines:
      'No subject line. Keep to 1-3 short sentences. Use contractions. ' +
      'May use a single emoji if appropriate, but never add a formal sign-off.',
    maxMessageLength: 320,
  },
};

export function getChannelConfig(channel: Channel): ChannelConfig {
  return CHANNEL_CONFIGS[channel];
}
