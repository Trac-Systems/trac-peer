# MSB beta.5 compatibility report

`beta/msb-0.3` starts at `611906f` and sets trac-peer to `0.5.0-beta.0`. The manifest and lockfile pin trac-msb `0.3.0-beta.5` at `5e4539cb2139bd1ab735192d77e09513a08ffe85` (moved from beta.4 `5a0d2f08` on November 28, 2026). Implementation commit `ee400e8` is local to this branch. All network writes were confined to the private test fixture.

## Compatibility changes

- Switched to beta.4’s apply codec and relocated partial transaction validator. The subnet TX message fields, signing inputs, and MSB state reads used by the peer remain compatible. The validator orchestrator now extracts the hash from each operation’s own payload, so the peer sends canonical `txo` and `bdo` payloads.
- The observer looks up pending transaction hashes at a signed MSB length. It skips HTLC, epoch, consensus-control, unknown, and malformed entries. A shared decoder checks the transaction hash and both bootstraps and decodes both addresses. Subnet apply also matches the requester and validator identities and verifies the dispatch content hash, including the legacy digest for existing history where enabled.
- MSB maps `NetworkResultCode` to the boolean send result consumed by the peer. On beta.4 an ordinary validator returned a publication proof MSB could not verify, so the branch carried a fallback that looked for the deployment in signed state. beta.5 includes the MSB fix (main_settlement_bus#859), so the fallback is removed and the peer uses the send result directly.
- The MSB pin is the only direct dependency change. The lockfile incorporates beta.4’s VDF, Bare runtime and worker dependencies, and wallet update. Both installed Hypercore versions passed verification of the previously approved stall fix.

## Verification

| Check | Result |
| --- | --- |
| `npm ci` and dependency checks | Clean install on Node 22.23.1 and npm 10.9.8. HyperDHT/Bogon checks and the loopback relay reproduction passed. |
| Node and Bare unit suites | beta.5: Node 98/98. Bare could not start the test runner on this Mac (Bare v1.17.4 fails loading brittle's glob dependency, before any project code); on beta.4 Bare was 91/91. The observer regression covers unknown types, non-subnet operations, and invalid records under pending hashes. The deployment regression covers matching signed confirmation, missing and mismatched entries, and a temporarily absent block. Bare used the installed MSB runtime, `1.39.0`. |
| Node and Bare RPC acceptance | 4/4 each, including the signed transaction simulation flow. |
| `npm run test:integration:msb-beta` | Passed on a fresh MSB with an admin indexer, ordinary validator, and requester discovered through a loopback-only DHT. The peer deployed a subnet, both transactions were signed on all three MSB nodes, and the signed subnet counter moved from 2 to 5. An HTLC lock, signed consensus configuration update, and epoch advance took place between the transactions. The subnet indexed exactly two contract transactions. |
| Public beta reader smoke | On November 28, 2026, a fresh MSB reader attached to trac-peer observed 22 connections and a signed length of 38,111 on `2222trac2network2msb2testnet2222`. The MSB wallet and automatic role requests were disabled. |

## Coordinated mainnet update

- The beta series is a testnet upgrade and introduces ledger operations older nodes cannot process. Rehearse the coordinated upgrade and recovery on copies of representative existing stores. Verify historical replay, indexer quorum progress, ordinary-validator publication proofs, and signed subnet state before restoring app writes. The private test used one indexer and six-second epochs. Multi-indexer timing, live production histories, and HTLC claim and refund were outside this run. [Beta.1](https://github.com/Trac-Systems/main_settlement_bus/releases/tag/v0.3.0-beta.1), [Beta.3.1](https://github.com/Trac-Systems/main_settlement_bus/releases/tag/v0.3.0-beta.3.1), [Beta.4](https://github.com/Trac-Systems/main_settlement_bus/releases/tag/v0.3.0-beta.4)
- Track MSB signed progress and the elapsed time from submission to signed subnet application in the rehearsal. Transactions prepared against a previous indexer set can be rejected because `txv` describes that set. The peer’s default pending transaction window is 60 seconds, independently of the upstream epoch interval.

## Intercom and applications

- Intercom and other embedded hosts need matching trac-peer and trac-msb pins and a refreshed application lockfile. Beta testnet profiles use MSB channel `2222trac2network2msb2testnet2222` with bootstrap `c184f4ad8e9cf5e911f9415b60e7dcfb30aed73ebd8a402ef68e1b154624f5ef`. The bootstrap is shared with the previous testnet channel, so check the channel as well as the bootstrap and use a dedicated beta store.
- Existing contract clients can keep the peer RPC schema and signing flow. Fetch the current transaction context before signing and use signed subnet reads to verify settlement. Apps adopting native HTLCs need the MSB HTLC endpoints and committed epoch for deadlines. Integrations importing MSB internals should update their codec and validator imports and use `NetworkResultCode` for validator replies. [Peer RPC](PEER_RPC.md), [Beta.2](https://github.com/Trac-Systems/main_settlement_bus/releases/tag/v0.3.0-beta.2), [Beta.4](https://github.com/Trac-Systems/main_settlement_bus/releases/tag/v0.3.0-beta.4)
