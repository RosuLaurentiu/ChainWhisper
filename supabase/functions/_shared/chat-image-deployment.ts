import { ChatImageRequestError } from './chat-image-request-security.ts';
import { WALLET_ADDRESS_REGEX } from './chat-image.ts';

type ChatKind = 'direct' | 'group';

const readPair = (value: unknown) => {
  if (!value || typeof value !== 'object') throw new Error();
  const pair = value as Record<ChatKind, unknown>;
  const direct = typeof pair.direct === 'string' ? pair.direct.toLowerCase() : '';
  const group = typeof pair.group === 'string' ? pair.group.toLowerCase() : '';
  if (![direct, group].every(address => WALLET_ADDRESS_REGEX.test(address) && !/^0x0{40}$/u.test(address)) ||
      direct === group) throw new Error();
  return { direct, group };
};

export const chatImageDeploymentAt = (kind: ChatKind, atMs: number) => {
  const configured = Deno.env.get('CHAT_IMAGE_DEPLOYMENT');
  if (!configured) {
    const name = kind === 'direct' ? 'DIRECT_CHAT_V2_ADDRESS' : 'GROUP_CHAT_V2_ADDRESS';
    return { contractAddress: (Deno.env.get(name) ?? '').trim().toLowerCase(), requireContract: false, pinTime: false };
  }
  try {
    const config = JSON.parse(configured) as { predecessor?: { cutoverAt?: unknown } };
    const current = readPair(config);
    if (config.predecessor !== undefined) {
      const previous = readPair(config.predecessor);
      const cutoff = config.predecessor.cutoverAt;
      const at = typeof cutoff === 'string' ? Date.parse(cutoff) : NaN;
      if (!Number.isFinite(at) || new Date(at).toISOString() !== cutoff ||
          new Set([...Object.values(current), ...Object.values(previous)]).size !== 4) throw new Error();
      if (atMs < at) return { contractAddress: previous[kind], requireContract: false, pinTime: true };
    }
    return { contractAddress: current[kind], requireContract: true, pinTime: true };
  } catch {
    throw new ChatImageRequestError('Chat image deployment is unavailable.', 503);
  }
};
