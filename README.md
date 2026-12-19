# Trac Peer

A peer-to-peer crypto contract network. Interacts with the Main Settlement Bus (MSB) to settle transactions.

Release 1 (R1) must be used alongside Trac Network R1 releases to maintain contract consistency.

Trac Peer is utilizing the [Pear Runtime and Holepunch](https://pears.com/).

## MSB beta compatibility

This test branch uses trac-peer `0.6.0-beta.1` with MSB `0.3.0-beta.8`, built on trac-peer 0.5.0. For the public beta testnet,
use `--network=testnet --msb-channel=2222trac2network2msb2testnet2222` and the beta testnet's MSB bootstrap.
Run `npm run test:integration:msb-beta` to exercise subnet deployment and settlement against a private MSB.
See [BETA-REPORT.md](BETA-REPORT.md) for validation and rollout risks.

## HyperDHT LAN dependency check (0.4.17)

The project pins trac-msb 0.2.30 and requires bogon `^1.2.0` (the first release with `isReserved`). HyperDHT 6.29 or newer crashes with
`isReserved is not a function` during relayed same-host or LAN connections if it resolves bogon 1.1.0. This affects
plain peers too. `postinstall` checks every reachable HyperDHT copy, including nested ones, before applying the
existing version-checked Hypercore stall fix. A dependency's lockfile or overrides do not constrain consumers.

After an install with scripts disabled, run `node node_modules/trac-peer/scripts/check-hyperdht-bogon.cjs`, then
`node node_modules/trac-peer/scripts/hypercore-stallfix/apply.mjs` and repeat the latter with `--check`. Update the
application's lockfile if the check fails. `npm run test:hyperdht-bogon` exercises a local relay and two plain peers
on loopback ports 59100–59199 without joining any Trac network.

The package also pins `compact-encoding` 2.18.0, matching trac-msb. The older 2.16.1 pin lacks the IPv4/IPv6 address
encoders HyperDHT 6.29.6 uses, so a standalone trac-peer lockfile could fail a plain connection even with a fixed bogon.

## Install

```shell
git clone -b trac-peer-r1 --single-branch git@github.com:Trac-Systems/trac-peer.git
```

## Usage

Trac Peer must be used in combination the MSB and a Protocol/Contract pair in a unified setup.
Please check our repos for sample setups.

Docs:
- `DOCS.md` — local MSB + peer setup, subnet workflow, RPC overview
- `APP_DEV.md` — build apps (Protocol + Contract), wallet/dapp integration, RPC tx flow

### Local runner (interactive)

If you already have an MSB network running (same `bootstrap` + `channel`), you can start a local MSB node (new store) that joins that network, and run `trac-peer` on top of it (this runner uses the `trac-msb` package, so it does not require a local `main_settlement_bus` repo checkout).

This is currently required because `trac-peer` needs an in-process MSB instance to:
- broadcast `/deploy_subnet` + `/tx` payloads, and
- observe MSB confirmed state to decide when to execute subnet ops locally.

```sh
npm run peer:run -- --msb-bootstrap=<32-byte-hex> --msb-channel=<channel-string>
```

### Pear runner (interactive)

Runs `trac-peer` through the Pear v2/v3 compatibility runner. With Pear v2 it delegates to the legacy
`pear run` command; with Pear v3 (where `pear run` was removed), or when no Pear platform version can be
detected, it starts the same entrypoint with the embedded `pear-runtime` module. The npm command and all
application flags are identical in both modes.

You can control stores via flags (recommended); an optional first positional arg can be used as a “store
label” fallback if `--peer-store-name` is omitted.

```sh
npm run peer:pear -- \
  --msb-bootstrap=<32-byte-hex> \
  --msb-channel=<channel-string> \
  --msb-store-name=peer-msb-1 \
  --peer-store-name=peer1
```

Example (second node joining an existing subnet):

```sh
npm run peer:pear -- \
  --msb-bootstrap=<32-byte-hex> \
  --msb-channel=<channel-string> \
  --msb-store-name=peer-msb-2 \
  --peer-store-name=peer2 \
  --subnet-bootstrap=<subnet-bootstrap-hex32>
```

If you prefer multi-line in `zsh`, use `\` line continuations:

```sh
npm run peer:run -- \
  --msb-bootstrap <32-byte-hex> \
  --msb-channel <channel-string> \
  --msb-stores-directory stores \
  --msb-store-name peer-msb-client \
  --peer-stores-directory stores \
  --peer-store-name subnet-peer \
  --subnet-channel subnet-1
```

The runner prints the Peer MSB address. Fund that address on MSB (so the node entry exists and fee checks pass), then in the peer console run:
- `/deploy_subnet`
- `/tx --command "ping hello"` (dev protocol)
- If you want to use admin-only commands (writer/indexer management, chat moderation), run `/add_admin --address "<peer-publicKey-hex>"` and verify with `/get --key admin --confirmed false`.

Notes:
- The subnet bootstrap key is auto-generated the first time and persisted to `stores/<peer-store>/subnet-bootstrap.hex`.
- To start a fresh subnet, delete that file (and optionally the corresponding `stores/<peer-store>/` directory).
- To join an existing subnet explicitly, pass `--subnet-bootstrap <hex32>`.

### Start a second peer (separate store)

To run another peer on the same machine without clobbering the first one, use a different `--peer-store-name` (and a different `--msb-store-name` for the embedded MSB client node):

```sh
# peer 1 prints (or stores) its subnet bootstrap in: stores/peer/subnet-bootstrap.hex
npm run peer:run -- \
  --msb-bootstrap <32-byte-hex> \
  --msb-channel <channel-string> \
  --msb-store-name peer-msb-2 \
  --peer-store-name peer2 \
  --subnet-bootstrap <subnet-bootstrap-hex32>
```

### Home router mode (opt-in)

For nodes on home internet connections whose small routers drop DNS and web traffic while the node connects to many
peers. Off by default; off keeps every network setting unchanged. On, both the subnet swarm and the MSB swarm keep at
most 32 peers and 3 parallel connection attempts and skip random-port NAT punching. Turn it on in any of three ways:

- environment: `TRAC_HOME_ROUTER=1` (accepts 1/0, true/false, yes/no, on/off) for this node or any app that embeds
  trac-peer and trac-msb (both read it);
- runner flag: `npm run peer:run -- --home-router` (sets it for the MSB and the subnet swarm);
- code: `createConfig(environment, { homeRouter: true })` in trac-peer and in trac-msb. An explicit `homeRouter` option
  wins over the environment.

## RPC API (HTTP)

You can start an HTTP API alongside the interactive peer.

This RPC is intended for **wallet/dApp connectivity** (URL + JSON), not for operating the peer node. Operator/admin actions remain CLI-only.

```sh
npm run peer:run -- \
  --msb-bootstrap <32-byte-hex> \
  --msb-channel <channel-string> \
  --rpc \
  --api-tx-exposed \
  --rpc-host 127.0.0.1 \
  --rpc-port 5001
```

Endpoints (all JSON):
- `GET /v1/health`
- `GET /v1/status`
- `GET /v1/state?key=<hyperbee-key>&confirmed=true|false`
- `GET /v1/contract/schema` (JSON Schema; contract tx types + Protocol API methods)
- `GET /v1/contract/nonce`
- `POST /v1/contract/tx/prepare` body: `{ "prepared_command": { "type": "...", "value": {} }, "address": "<pubkey-hex32>", "nonce": "<hex32>" }`
- `POST /v1/contract/tx` body: `{ "tx": "<hex32>", "prepared_command": { ... }, "address": "<pubkey-hex32>", "signature": "<hex64>", "nonce": "<hex32>", "sim": true|false }`

Notes:
- To allow wallet tx submission, start the peer with `--rpc` and `--api-tx-exposed` (or env `PEER_API_TX_EXPOSED=1` + `PEER_RPC=1`).
- RPC request bodies are limited to `1_000_000` bytes by default (override with `--rpc-max-body-bytes`).
