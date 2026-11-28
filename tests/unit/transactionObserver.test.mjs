import test from 'brittle';
import b4a from 'b4a';
import { encodeApplyOperation } from 'trac-msb/src/codecs/apply/applyOperationCodec.js';
import { OperationType } from 'trac-msb/src/utils/constants.js';
import { MsbClient } from '../../src/msbClient.js';
import { TransactionObserver } from '../../src/tasks/transactionObserver.js';
import TransactionPool from '../../src/transaction/transactionPool.js';

test('transaction observer accepts only matching signed MSB subnet transactions', async t => {
    const msbBootstrap = b4a.alloc(32, 1);
    const config = { bootstrap: b4a.alloc(32, 2), maxMsbApplyOperationBytes: 512, maxTxDelay: 60 };
    const pool = new TransactionPool(config);
    const entries = new Map();
    const signedLength = 42;
    const msbClient = new MsbClient({
        config: { bootstrap: msbBootstrap, addressPrefix: 'trac' },
        state: {
            getSignedLength: () => signedLength,
            base: { view: { checkout(length) {
                t.is(length, signedLength, 'uses a signed MSB checkout');
                return { async get(key) { return entries.get(key); }, async close() {} };
            } } },
        },
    });
    const ipk = '03'.repeat(32);
    const wp = '04'.repeat(32);
    const address = b4a.from(msbClient.pubKeyHexToAddress(ipk), 'ascii');
    const va = b4a.from(msbClient.pubKeyHexToAddress(wp), 'ascii');
    const msbTx = (tx, overrides = {}) => ({
        type: OperationType.TX, address,
        txo: { tx, bs: config.bootstrap, mbs: msbBootstrap, ch: b4a.alloc(32, 5), va, ...overrides },
    });
    const dispatch = { type: 'increment', value: 1 };
    const add = (byte, encode) => {
        const tx = b4a.alloc(32, byte);
        const key = tx.toString('hex');
        entries.set(key, { value: encode(tx) });
        pool.add(key, { dispatch });
        return key;
    };
    const ignored = [
        add(11, tx => encodeApplyOperation({ type: OperationType.HTLC_LOCK, hlo: { tx } })),
        add(12, () => encodeApplyOperation({ type: OperationType.SET_EPOCH, seo: {} })),
        add(13, tx => encodeApplyOperation({ type: OperationType.SET_CONSENSUS_CONFIG, cco: { tx } })),
        add(14, tx => {
            const value = encodeApplyOperation(msbTx(tx));
            value[1] = 127; // Replace the enum value while preserving the valid TX fields.
            return value;
        }),
        add(15, () => b4a.alloc(513)),
        add(16, tx => encodeApplyOperation(msbTx(tx, { bs: undefined }))),
        add(17, tx => encodeApplyOperation(msbTx(tx, { va: b4a.from('invalid') }))),
        add(18, tx => encodeApplyOperation(msbTx(tx, { mbs: config.bootstrap }))),
        add(19, tx => encodeApplyOperation(msbTx(tx, { tx: config.bootstrap }))),
    ];
    const valid = add(20, tx => encodeApplyOperation(msbTx(tx)));
    const appended = [];
    let notify;
    const validAppended = new Promise(resolve => { notify = resolve; });
    const observer = new TransactionObserver({
        base: { async append(operation) {
            appended.push(operation);
            if (operation.key === valid) notify();
        } },
        msbClient, txPool: pool,
    }, config);
    const timeout = setTimeout(notify, 1_000);
    await observer.start();
    try {
        await validAppended;
    } finally {
        clearTimeout(timeout);
        await observer.stop();
    }
    t.alike(appended, [{ type: 'tx', key: valid, value: { msbsl: signedLength, dispatch, ipk, wp } }]);
    t.absent(pool.contains(valid), 'removes the appended transaction from the pool');
    t.alike([...pool], ignored, 'leaves all other entries for normal pool expiry');
});
