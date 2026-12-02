import { CW235_DESKTOP_RELEASE } from '../../../src/lib/cw235DesktopRelease.ts';
import { chatImageUploadDeployment } from './chat-image-deployment.ts';

const build13Direct = '0xe6b2933ac6407b678769a4db2834e6257a21a02f';
const build13Group = '0xbea25b6066e241fe6ae14fe53367da01cffdf787';
const engineeringWallet = '0x8b749251cf1f712d4e39fd048c53394af03e10be';
const otherWallet = '0x1111111111111111111111111111111111111111';
const direct = CW235_DESKTOP_RELEASE.chat.directChatV2.address;
const group = CW235_DESKTOP_RELEASE.chat.groupChatV2.address;
const project = CW235_DESKTOP_RELEASE.backendProjectUrl;
const chainId = '0x' + BigInt(CW235_DESKTOP_RELEASE.dex.chainId).toString(16);
const atMs = Date.parse('2026-12-02T06:00:00.000Z');
const configNames = ['CHAT_IMAGE_DEPLOYMENT', 'DIRECT_CHAT_V2_ADDRESS', 'GROUP_CHAT_V2_ADDRESS'];

Deno.test('the staged Chat scope requires the exact project, wallet, chain, kind and installed predecessor', async (t) => {
  const values = configNames.map(name => Deno.env.get(name));
  Deno.env.delete('CHAT_IMAGE_DEPLOYMENT');
  Deno.env.set('DIRECT_CHAT_V2_ADDRESS', build13Direct);
  Deno.env.set('GROUP_CHAT_V2_ADDRESS', build13Group);

  try {
    const input = { kind: 'direct', atMs, ownerAddress: engineeringWallet, chainId, supabaseUrl: project, requestedContract: direct } as const;
    const cases = [
      { name: 'engineering Direct attaches to the exact candidate', overrides: {}, address: direct },
      { name: 'engineering Group attaches to the exact candidate', overrides: { kind: 'group', requestedContract: group }, address: group },
      { name: 'old tab retains Build 13', overrides: { ownerAddress: otherWallet, requestedContract: '' }, address: build13Direct },
      { name: 'other wallet can still use the authenticated predecessor', overrides: { ownerAddress: otherWallet, requestedContract: build13Direct }, address: build13Direct },
      { name: 'other wallet cannot stage candidate', overrides: { ownerAddress: otherWallet }, address: build13Direct },
      { name: 'another project cannot stage candidate', overrides: { supabaseUrl: 'https://other.supabase.co' }, address: build13Direct },
      { name: 'another chain cannot stage candidate', overrides: { chainId: '0x1' }, address: build13Direct },
      { name: 'wrong Chat kind cannot stage candidate', overrides: { kind: 'group' }, address: build13Group }
    ] as const;

    for (const { name, overrides, address } of cases) {
      await t.step(name, () => {
        const admitted = chatImageUploadDeployment({ ...input, ...overrides });
        if (admitted.contractAddress !== address) throw new Error('The deployment scope differs.');
        if ((address === direct || address === group) && !(admitted.requireContract && admitted.pinTime)) {
          throw new Error('Candidate admission must bind the contract and upload time.');
        }
      });
    }
    await t.step('an unrecognized predecessor cannot enable staging', () => {
      Deno.env.set('DIRECT_CHAT_V2_ADDRESS', otherWallet);
      if (chatImageUploadDeployment(input).contractAddress !== otherWallet) throw new Error('The installed predecessor differs.');
    });
  } finally {
    for (const [index, name] of configNames.entries()) {
      if (values[index] === undefined) Deno.env.delete(name);
      else Deno.env.set(name, values[index]!);
    }
  }
});
