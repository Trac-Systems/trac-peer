import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PeerWallet } from '../../src/wallet.js';
import MainSettlementBus from 'trac-msb/src/index.js';
import { Config as MsbConfig } from 'trac-msb/src/config/config.js';
import { createConfig as createMsbConfig, ENV as MSB_ENV } from 'trac-msb/src/config/env.js';
import { encodeApplyOperation } from 'trac-msb/src/codecs/apply/applyOperationCodec.js';
import { applyStateMessageFactory } from 'trac-msb/src/messages/state/applyStateMessageFactory.js';
import { bigIntTo16ByteBuffer } from 'trac-msb/src/utils/amountSerialization.js';
import { uint64ToBuffer } from 'trac-msb/src/utils/buffer.js';
import { EntryType, OperationType } from 'trac-msb/src/utils/constants.js';
import { Contract, Peer, Protocol, Wallet, createConfig, ENV } from '../../src/index.js';
import { TerminalHandlers } from '../../src/terminal/handlers.js';

const fromMsb = createRequire(import.meta.resolve('trac-msb/package.json'));
const Corestore = fromMsb('corestore');
const Autobase = fromMsb('autobase');
const createDht = fromMsb('hyperdht/testnet.js');

const LOOPBACK = '127.0.0.1';
const PRIVATE_NETWORK_ID = 0x4c42;
const BASE_CONFIG = createMsbConfig(MSB_ENV.TESTNET1);
const WALLET_OPTIONS = {
    networkPrefix: BASE_CONFIG.addressPrefix,
    derivationPath: BASE_CONFIG.derivationPath,
};

function privateConfig(storesDirectory, bootstrap, channel, dhtBootstrap, options = {}) {
    assert.ok(dhtBootstrap.length > 0 && dhtBootstrap.every(peer => /^127\.0\.0\.1:[1-9]\d*$/.test(peer)));
    assert.notDeepEqual(bootstrap, BASE_CONFIG.bootstrap);
    assert.notDeepEqual(bootstrap, createMsbConfig(MSB_ENV.MAINNET).bootstrap);
    // Keep upstream testnet defaults while giving this network its own signing ID and epoch interval.
    const defaults = Object.fromEntries(Object.getOwnPropertyNames(MsbConfig.prototype)
        .filter(key => key !== 'constructor')
        .map(key => [key, BASE_CONFIG[key]]));
    return new MsbConfig({
        storesDirectory, bootstrap, channel, dhtBootstrap, host: LOOPBACK,
        enableInteractiveMode: false, enableRoleRequester: false, enableTxApplyLogs: false,
        enableErrorApplyLogs: false, writersLongCacheTTL: 2_000, ...options,
    }, {
        ...defaults, networkId: PRIVATE_NETWORK_ID, storeName: 'private', epochInterval: 6_000,
    });
}

class Counter extends Contract {
    constructor(protocol, config) {
        super(protocol, config);
        this.addFunction('increment');
    }

    async increment() {
        const count = await this.get('count') ?? 0;
        await this.put('count', count + this.value);
    }
}

test('private MSB beta confirms subnet transactions across HTLC and epoch activity', { timeout: 120_000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'trac-peer-msb-beta-'));
    const nodes = [];
    let dht, peer;
    t.after(async () => {
        try {
            if (peer?.base) await peer.close();
            await peer?.store.close();
        } finally {
            const closed = await Promise.allSettled(nodes.map(node => node.close()));
            try {
                await dht?.destroy();
            } finally {
                await rm(root, { recursive: true, force: true });
            }
            for (const result of closed) if (result.status === 'rejected') throw result.reason;
        }
    });

    const waitFor = async (label, check, timeout = 30_000) => {
        const deadline = performance.now() + timeout;
        do {
            t.signal.throwIfAborted();
            const result = await check();
            if (result) return result;
            await delay(100, undefined, { signal: t.signal });
        } while (performance.now() < deadline);
        assert.fail(`Timed out waiting for ${label}`);
    };
    const sync = (label, check) => waitFor(label, async () => {
        await Promise.all(nodes.map(node => node.state.refresh()));
        return (await Promise.all(nodes.map(check))).every(Boolean);
    });

    // Like the MSB Lab, derive a fresh admin Autobase key and isolate DHT discovery.
    dht = await createDht(3, { host: LOOPBACK });
    const dhtBootstrap = dht.bootstrap.map(({ host, port }) => `${host}:${port}`);
    const adminDirectory = join(root, 'admin');
    const channel = randomBytes(16).toString('hex');
    const adminConfig = privateConfig(adminDirectory, randomBytes(32), channel, dhtBootstrap);
    const seedStore = new Corestore(adminConfig.storesFullPath);
    let bootstrap;
    try {
        await seedStore.ready();
        bootstrap = await Autobase.getLocalKey(seedStore);
    } finally {
        await seedStore.close();
    }

    for (const name of ['admin', 'validator', 'requester']) {
        // The validator bootstraps through the admin. The requester submits through the ordinary validator.
        const options = name === 'requester' ? { maxWritersForAdminIndexerConnection: 0 } : {};
        const config = privateConfig(join(root, name), bootstrap, channel, dhtBootstrap, options);
        const wallet = new PeerWallet(WALLET_OPTIONS);
        await wallet.generateKeyPair(null, config.derivationPath);
        const node = new MainSettlementBus(config, wallet);
        nodes.push(node);
        await node.ready();
        await node.network.swarm.listen();
    }
    const [admin, validator, requester] = nodes;
    await admin.handleAdminCreation();
    await sync('the private MSB admin', node => node.state.getAdminEntry());

    const adminMessages = applyStateMessageFactory(admin.wallet, admin.config);
    for (const node of [validator, requester]) {
        const address = node.wallet.address;
        const funding = await adminMessages.buildCompleteBalanceInitializationMessage(
            admin.wallet.address, address, bigIntTo16ByteBuffer(20n * 10n ** 18n),
            await admin.state.getIndexerSequenceState(),
        );
        await admin.state.append(encodeApplyOperation(funding));
        await sync('private wallet funding', async msb => Boolean(await msb.state.getNodeEntry(address)));
    }
    const whitelist = await adminMessages.buildCompleteAppendWhitelistMessage(
        admin.wallet.address, validator.wallet.address, await admin.state.getIndexerSequenceState(),
    );
    await admin.state.append(encodeApplyOperation(whitelist));
    await sync('the validator whitelist entry', node => node.state.isAddressWhitelisted(validator.wallet.address));
    await waitFor('the validator connection to the admin', () => validator.network.validatorConnectionManager.connectionCount());
    await validator.requestWriterRole(true);
    await sync('the validator writer role', async node => (await node.state.getNodeEntry(validator.wallet.address))?.isWriter);
    await waitFor('the validator writer core', () => validator.state.isWritable());
    await waitFor('the requester connection to the validator', () => {
        const connection = requester.network.validatorConnectionManager.getConnection(validator.wallet.publicKey.toString('hex'));
        const session = connection?.protocolSessions?.validator;
        return session && session.preferredProtocol === session.supportedProtocols.V1;
    });

    const config = createConfig(ENV.DEVELOPMENT, {
        storesDirectory: root, storeName: 'subnet', channel: randomBytes(16).toString('hex'),
        dhtBootstrap, enableBackgroundTasks: true, enableInteractiveMode: false,
    });
    await mkdir(dirname(config.keyPairPath), { recursive: true });
    requester.wallet.exportToFile(config.keyPairPath, Buffer.alloc(0));
    peer = new Peer({ config, msb: requester, wallet: new Wallet(WALLET_OPTIONS), protocol: Protocol, contract: Counter });
    await peer.ready();
    const { instance: protocol } = peer.protocol;

    const confirmed = async (hash, type) => {
        await sync('signed MSB operation type ' + type, async node => (await node.getConfirmedTxInfo(hash))?.decoded.type === type);
    };
    const deployment = await new TerminalHandlers(peer).deploySubnet();
    await confirmed(deployment.bdo.tx, OperationType.BOOTSTRAP_DEPLOYMENT);
    await sync('signed subnet registration', node => node.state.getRegisteredBootstrapEntry(deployment.bdo.bs));

    const increment = async (value, count) => {
        const payload = await protocol.broadcastTransaction({ type: 'increment', value });
        const hash = payload.txo.tx;
        await confirmed(hash, OperationType.TX);
        await waitFor('the signed subnet counter', async () => {
            await peer.base.update();
            return await protocol.getSigned('count') === count;
        });
        const index = await protocol.getSigned(`tx/${hash}`);
        assert.ok(Number.isSafeInteger(index));
        const record = await protocol.getSigned(`txi/${index}`);
        assert.deepEqual(record.val, { type: 'increment', value });
        assert.equal(record.err, null);
        assert.equal(record.ipk, requester.wallet.publicKey.toString('hex'));
        assert.equal(record.wp, validator.wallet.publicKey.toString('hex'));
    };
    await increment(2, 2);

    const consensus = difficulty => ({ schemaVersion: 1, configData: { difficulty, discriminantBitSize: 1024 } });
    await admin.handleEpochGenesisInitialization(consensus(100));
    await sync('the signed genesis epoch', async node => await node.getCurrentEpoch() !== null);
    const epoch = BigInt(await requester.getCurrentEpoch());
    const lock = await applyStateMessageFactory(validator.wallet, validator.config).buildPartialHtlcLockOperationMessage(
        validator.wallet.address, await validator.state.getIndexerSequenceState(), {
            amount: bigIntTo16ByteBuffer(10n ** 18n), feeAmount: Buffer.alloc(16),
            claimAddress: requester.wallet.address, refundAddress: validator.wallet.address,
            hashLock: createHash('sha256').update(randomBytes(32)).digest('hex'), refundEpoch: uint64ToBuffer(epoch + 100n),
            signerSet: [validator.wallet.publicKey], threshold: 1,
        }, 'json',
    );
    const { tx: lockHash } = await validator.htlcLock(lock);
    assert.equal(lockHash, lock.hlo.tx);
    await confirmed(lockHash, OperationType.HTLC_LOCK);
    assert.ok(await requester.getHtlc(lockHash));

    await admin.handleSetConsensusConfig(consensus(101));
    await sync('the signed consensus configuration update', async node => {
        const pointer = await node.state.getSigned(EntryType.CONSENSUS_CONFIG_CURRENT);
        return pointer?.readUInt32BE(0) === 1;
    });
    await sync('a new signed epoch', async node => BigInt(await node.getCurrentEpoch()) > epoch);
    assert.equal(await protocol.getSigned('count'), 2);
    assert.equal(await protocol.getSigned(`tx/${lockHash}`), null);

    await increment(3, 5);
    assert.equal(await protocol.getSigned('txl'), 2);
});
