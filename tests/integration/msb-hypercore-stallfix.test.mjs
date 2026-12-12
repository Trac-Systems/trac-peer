import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../..', import.meta.url));

test('MSB accepts the Hypercore stallfix applied by trac-peer postinstall', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'trac-peer-msb-stallfix-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));

    for (const entry of ['package.json', 'package-lock.json', 'scripts']) {
        cpSync(join(project, entry), join(cwd, entry), { recursive: true });
    }

    const npm = process.env.npm_execpath;
    const runOptions = { cwd, stdio: 'inherit' };
    const check = ['node_modules/trac-msb/scripts/hypercore-stallfix/apply.mjs', '--check'];
    execFileSync(process.execPath, [npm, 'ci', '--ignore-scripts'], runOptions);

    const beforePatch = spawnSync(process.execPath, check, { cwd, encoding: 'utf8' });
    assert.equal(beforePatch.status, 1, 'Expected MSB to reject the unpatched install');
    assert.match(beforePatch.stderr, /NOT patched/);

    execFileSync(process.execPath, [npm, 'run', 'postinstall'], runOptions);
    execFileSync(process.execPath, check, runOptions);
});

test('a full install runs both postinstalls (trac-msb and trac-peer) and both accept the result', t => {
    // 0.6.0-beta.0 (stallfix synced to MSB beta.7) refused the newer revision written by MSB 0.3.0-beta.8's postinstall,
    // so `npm ci` of any app that pins both failed. Both packages must ship the same stallfix revision.
    const cwd = mkdtempSync(join(tmpdir(), 'trac-peer-msb-stallfix-full-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));

    const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(join(project, 'package-lock.json'), 'utf8'));
    // An app that depends on trac-peer (this checkout) and on the trac-msb version this checkout pins.
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({
        name: 'stallfix-consumer',
        private: true,
        dependencies: { 'trac-peer': 'file:' + project, 'trac-msb': pkg.dependencies['trac-msb'] },
        overrides: lock.packages[''].overrides ?? pkg.overrides ?? {},
    }));

    const npm = process.env.npm_execpath;
    const runOptions = { cwd, stdio: 'inherit' };
    execFileSync(process.execPath, [npm, 'install', '--install-links', '--no-audit', '--no-fund'], runOptions);
    execFileSync(process.execPath, ['node_modules/trac-msb/scripts/hypercore-stallfix/apply.mjs', '--check'], runOptions);
    execFileSync(process.execPath, ['node_modules/trac-peer/scripts/hypercore-stallfix/apply.mjs', '--check'], runOptions);
    assert.equal(
        readFileSync(join(project, 'scripts/hypercore-stallfix/hypercore-11.18.3.mjs'), 'utf8'),
        readFileSync(join(cwd, 'node_modules/trac-msb/scripts/hypercore-stallfix/hypercore-11.18.3.mjs'), 'utf8'),
        'trac-peer must ship the same Hypercore 11.18.3 stallfix revision as the pinned trac-msb',
    );
});
