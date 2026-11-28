import { decodeMsbTransaction } from '../utils/msbTransaction.mjs';
import Scheduler from '../utils/scheduler.js';

const PROCESS_INTERVAL_MS = 50

class TransactionObserver {
    #base
    #config
    #scheduler
    #msbClient
    #txPool
    #isInterrupted

    constructor({ base, msbClient, txPool }, config) {
        this.#base = base
        this.#msbClient = msbClient
        this.#txPool = txPool
        this.#config = config
        this.#scheduler = null
    }

    async start() {
        if (this.#scheduler?.isRunning) {
            console.info('TransactionObserver is already started');
            return;
        }

        if (!this.#scheduler) {
            this.#scheduler = this.#createScheduler();
        }
        this.#scheduler.start();
    }

    async #worker(next) {
        await this.#processTransactions();
        next(PROCESS_INTERVAL_MS);
    }

    async #processTransactions() {
        if (!this.#shouldRun()) return

        const ts = Math.floor(Date.now() / 1000)
        for (const tx of this.#txPool) {
            const entry = this.#txPool.get(tx);
            if (entry && ts - entry.ts > this.#config.maxTxDelay) {
                console.log('Dropping TX', tx)
                this.#txPool.delete(tx)
            } else {
                const msbsl = this.#msbClient.getSignedLength();
                const msbTx = await this.#msbClient.getSignedAtLength(tx, msbsl);
                const confirmed = decodeMsbTransaction(msbTx, tx, this.#config, this.#msbClient);
                if (this.#isInterrupted) return;
                if (confirmed && entry?.prepared !== undefined) {
                    const { ipk, wp } = confirmed;
                    const subnetTx = { msbsl, dispatch: entry.prepared.dispatch, ipk, wp };
                    await this.#base.append({ type: 'tx', key: tx, value: subnetTx })
                    this.#txPool.delete(tx);
                }
                await this.#sleep(5);
            }
        }
    }

    #createScheduler() {
        return new Scheduler((next) => this.#worker(next), PROCESS_INTERVAL_MS);
    }

    #sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    #shouldRun() {
        return !this.#isInterrupted
    }

    async stop(waitForCurrent = true) {
        this.#isInterrupted = true;
        await this.#scheduler.stop(waitForCurrent);
        console.info('TransactionObserver: closing gracefully...');
    }
}

export { TransactionObserver }
