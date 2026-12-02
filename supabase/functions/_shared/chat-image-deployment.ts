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

const cw235Stage = {
  project: 'https://ousgmjyajyorywpqbdkf.supabase.co',
  chainId: '0x6c11a0',
  predecessor: {
    direct: '0xe6b2933ac6407b678769a4db2834e6257a21a02f',
    group: '0xbea25b6066e241fe6ae14fe53367da01cffdf787'
  },
  candidate: {
    direct: '0x89c77de3cece1d8b9ead36fe5ed1460cf93d7650',
    group: '0x50fc6bd0804d3e463da5a38dfc02d4709d5ae971'
  },
  engineeringWallets: new Set([
    '0x8b749251cf1f712d4e39fd048c53394af03e10be',
    '0xddbfe89f9decad1b99406be4af8bb613065144be'
  ])
};

export const chatImageUploadDeployment = ({
  kind, atMs, ownerAddress, chainId, supabaseUrl, requestedContract
}: {
  kind: ChatKind;
  atMs: number;
  ownerAddress: string;
  chainId: string;
  supabaseUrl: string;
  requestedContract: string;
}) => {
  const active = chatImageDeploymentAt(kind, atMs);
  // Only an authenticated engineering wallet can select the candidate before cutover.
  if (supabaseUrl === cw235Stage.project && chainId === cw235Stage.chainId &&
      cw235Stage.engineeringWallets.has(ownerAddress.toLowerCase()) &&
      active.contractAddress === cw235Stage.predecessor[kind] && requestedContract === cw235Stage.candidate[kind]) {
    return { contractAddress: requestedContract, requireContract: true, pinTime: true };
  }
  return active;
};
