import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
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
