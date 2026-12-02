# Build 13 recovery baseline

## Verified on 1 December 2026

- The hosted DEX marker selects Build 13. Its HTML, marker, and all seven initial assets match the public file manifest. The manifest contains 5,695 files. This check covers the initial assets. [Hosted observations](hosted-build.json)
- The running VPS uses the CW-226 Build 13 install. The public manifest, controller selection and watchdog digests match that install. All 1,196 manifest entries matched their hashes. Keeper, price recorder, Limit matching and C1 had live processes in the service group during the check. [VPS observations](build13-vps.json)
- On COTI Testnet block 10912821, the Build 13 Core bytecode matched the App pin. Each of the six retained standing capital deposits had a successful receipt on that Core. All six C1 markets were idle and the standing owner's exit estimated at 4,933,953 to 4,934,028 gas. The estimates leave the reserves in place and do not verify private balances or transfers. [Testnet observations](build13-chain.json)
- The original owner deposit at nonce 10085 had no receipt. Its zero-value self-cancellation succeeded at the same nonce and remains canonical. The wallet nonce has advanced. The disposition applies only to the two hashes in the record. [Testnet observations](build13-chain.json)
- The App's focused checks passed. There were 16 Pages retention checks and 138 DEX recovery, P2P link, and P2P recovery payload checks.
- The hosted P2P module path matched the public manifest. Its binding holds the nine current components and eight retained recovery targets from the pinned App source. All 17 Testnet runtimes matched at block 10912846. [Hosted P2P](hosted-p2p.json) [Testnet P2P](build13-p2p.json)
- Private Book order `1` on `0x17c75096ffa51bd27541bcd2ff06e1d616c00b16` is expired and still holds funds. The exact owner reclaim estimated at 1,962,266 gas at block 10912867. The trade screen exposes maker actions only for open offers, which leaves this expired order without a reclaim control. Five focused suites passed 94 checks for the surrounding P2P behavior. [Order lock and estimate](build13-p2p-locks.json)

## Pause and recovery at cutover

Keep Build 13 hosted while any candidate component, owner-wallet journey, or predecessor exit is unresolved. Before the approved stop and switch, identify each affected wallet's funded positions and escrows, exact owner and deployment, pending transaction or signing hold, and recovery entry point. Keep the corresponding journal, release identity, asset files and contract evidence available. Preserve browser records in their original origin and scope. Check this with the connected owner and the exact installed runtime.

At the approved service stop, record the terminal group result, verify current service journals and nonces, and reconcile pending transactions against their original sender and contract. The active CW-226 group is the baseline. Its operator-stop proof is still open. Keep the stop in force if a send is indeterminate. Retain the prior runtime and its approvals with the journal it issued.

If hosted verification fails after the switch, keep further changes and new work on hold. Use the existing service controls under the operating approval. Reconcile any successor sends on their own graph before an owner-approved reviewed forward revert. Verify the restored App identity and recovery paths on the original origin. An App revert cannot reverse a chain transaction.

Connected Pool and Limit exits, the expired Private Book reclaim, other P2P escrow and refund access, worker journal closeout, and private before-and-after accounting remain unverified. These checks do not authorize a stop, restart, transaction or publication.

## Build 13 DEX custody at block 10921595

The original Core and Position NFT runtime hashes match the frozen release.
Across 57 allocated IDs, 14 active Full Range Pool NFTs had two distinct
owners. One closed Pool had a burned NFT. The remaining 42 IDs had never
minted an NFT. The eight allocated swap IDs had no open funded operation
or ready, unexpired Fast quote. [Testnet observations](build13-open-custody.json)

The five Pool positions retained by the CW-233 fixture belong to CW-233.
This Build 13 inventory checks a separate contract and separate positions.
Build 13 shared Pool close needs both encrypted minimum payouts from the
original owner session. An unsigned estimate without those inputs failed.
The read-only inventory did not check private amounts, prepare a signed
exit, or read the original browser journal. Before cutover, verify the
original owner recovery path for the 14 live Pools.

Run the [read-only inventory](read-build13-open-custody.cjs) from the App
with the frozen production Build 13 release directory as its only argument.
It checks public state at a single canonical block with a bounded RPC budget.


## Historical Build 13 Pool close

The canonical receipt at block 10807891 recorded a successful owner close
with two encrypted minimum payouts. It burned the same position NFT and
emitted two private-token payout events from Core to the same owner.
The position still reports closed. The replay used public data only.
It did not decrypt amounts or use the original browser journal.
[Receipt replay](build13-pool-close-replay.json)

Run [the replay](replay-build13-pool-close.cjs) from the App with the
frozen production Build 13 release directory as its only argument.
