import b4a from 'b4a';
import { safeDecodeApplyOperation } from 'trac-msb/src/codecs/apply/applyOperationCodec.js';
import { HASH_BYTE_LENGTH, OperationType } from 'trac-msb/src/utils/constants.js';

export function decodeMsbTransaction(entry, key, config, msbClient) {
    const value = entry?.value;
    if (!b4a.isBuffer(value) || value.byteLength > config.maxMsbApplyOperationBytes) return null;

    const operation = safeDecodeApplyOperation(value);
    if (operation?.type !== OperationType.TX || !operation.txo) return null;

    const { tx, bs, mbs, ch, va } = operation.txo;
    const address = operation.address;
    if (!b4a.isBuffer(tx) || tx.byteLength !== HASH_BYTE_LENGTH || tx.toString('hex') !== key) return null;
    const subnetBootstrap = b4a.isBuffer(config.bootstrap)
        ? config.bootstrap.toString('hex') : String(config.bootstrap).toLowerCase();
    if (!b4a.isBuffer(bs) || bs.toString('hex') !== subnetBootstrap) return null;
    if (!b4a.isBuffer(mbs) || mbs.toString('hex') !== msbClient.bootstrapHex) return null;
    if (!b4a.isBuffer(ch) || ch.byteLength !== HASH_BYTE_LENGTH) return null;
    if (!b4a.isBuffer(address) || !b4a.isBuffer(va)) return null;

    const ipk = msbClient.addressToPubKeyHex(address.toString('ascii'));
    const wp = msbClient.addressToPubKeyHex(va.toString('ascii'));
    if (ipk === null || wp === null) return null;
    return { contentHash: ch.toString('hex'), ipk, wp };
}
