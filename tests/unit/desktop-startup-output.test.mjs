import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const desktopSource = fs.readFileSync(new URL('../../desktop/electron.js', import.meta.url), 'utf8');
const checkSource = fs.readFileSync(new URL('../../desktop/selfcheck.cjs', import.meta.url), 'utf8');
const expectedUrl = 'http://127.0.0.1:39391/?channel=desktop';
const announcement = Buffer.from(`  待访问: ${expectedUrl}\n`);

function loadStartup(entry = 'desktop') {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 4242;
    child.kill = () => { child.killed = true; };
    const timers = new Map();
    const exits = [];
    const messages = [];
    const requested = [];
    const spawns = [];
    let timerId = 0;
    const electron = {
        app: { isPackaged: true, requestSingleInstanceLock: () => false, quit() {} },
        ipcMain: { on() {}, handle() {} }
    };
    const fakeHttp = { get(url, callback) {
        requested.push(url);
        const request = new EventEmitter();
        request.setTimeout = () => {};
        queueMicrotask(() => callback({ statusCode: 200, resume() {} }));
        return request;
    } };
    const dependencies = {
        electron,
        child_process: { spawn(...args) { spawns.push(args); return child; } },
        http: fakeHttp,
        module: { createRequire: () => ({ resolve: () => '/fixture/codexmate/cli.js' }) }
    };
    const localRequire = name => dependencies[name] || require(name);
    localRequire.resolve = () => '/fixture/resources/app.asar/node_modules/codexmate/cli.js';
    const context = vm.createContext({
        require: localRequire, __dirname: '/fixture/desktop',
        process: { execPath: '/fixture/electron', platform: 'linux', arch: 'x64',
            env: { CODEXMATE_SELFTEST_PORT: '39391' }, cwd: () => '/fixture', exit: code => exits.push(code) },
        console: { error: message => messages.push(message) },
        setTimeout(callback, ms) { const id = ++timerId; timers.set(id, { callback, ms }); return id; },
        clearTimeout: id => timers.delete(id)
    });
    const controls = entry === 'desktop'
        ? vm.runInContext(`${desktopSource}\n;({startBackend});`, context)
        : (vm.runInContext(checkSource, context), {});
    return { child, timers, exits, messages, requested, spawns, controls };
}

async function observeStartup(harness) {
    const observed = {};
    const pending = harness.controls.startBackend();
    pending.then(result => { observed.result = result; }, error => { observed.error = error; });
    return observed;
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test('desktop waits for the complete URL line, including query, before readiness probing', async () => {
    const harness = loadStartup();
    const observed = await observeStartup(harness);
    const split = announcement.indexOf(Buffer.from(':39391'));
    harness.child.stdout.write(announcement.subarray(0, split));
    await flush();
    assert.equal(observed.result, undefined, 'a partial URL must not resolve startup');
    harness.child.stdout.write(announcement.subarray(split));
    await flush();
    assert.equal(observed.result?.url, expectedUrl);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.spawns[0][2].env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(harness.spawns[0][2].env.CODEXMATE_DESKTOP_PACKAGE, 'linux-x64');
    assert.match(harness.spawns[0][1][0], /app\.asar\.unpacked/);
});

test('desktop decodes split UTF-8 and preserves every possible announcement byte boundary', async () => {
    for (let split = 1; split < announcement.length; split++) {
        const harness = loadStartup();
        const observed = await observeStartup(harness);
        harness.child.stdout.write(announcement.subarray(0, split));
        await flush();
        assert.equal(observed.result, undefined, `must wait for newline at byte ${split}`);
        harness.child.stdout.write(announcement.subarray(split));
        await flush();
        assert.equal(observed.result?.url, expectedUrl, `UTF-8 and URL boundary ${split}`);
    }
});

test('desktop parses complete announcements before trimming a large stdout tail', async () => {
    const harness = loadStartup();
    const observed = await observeStartup(harness);
    harness.child.stdout.write(Buffer.concat([announcement, Buffer.from('diagnostic line\n'.repeat(500))]));
    await flush();
    assert.equal(observed.result?.url, expectedUrl);
});

test('desktop retains its deadline and preserves UTF-8 error and exit diagnostics', async () => {
    const harness = loadStartup();
    const observed = await observeStartup(harness);
    const diagnostic = Buffer.from('诊断：启动不可用');
    const split = diagnostic.indexOf(Buffer.from('断')) + 1;
    harness.child.stderr.write(diagnostic.subarray(0, split));
    harness.child.stderr.write(diagnostic.subarray(split));
    const timer = [...harness.timers.values()][0];
    assert.equal(timer.ms, 30000);
    timer.callback();
    await flush();
    assert.match(observed.error?.message || '', /后端启动超时（30s）\n诊断：启动不可用/);
    const exited = loadStartup();
    const exitObserved = await observeStartup(exited);
    exited.child.emit('exit', 7);
    await flush();
    assert.match(exitObserved.error?.message || '', /后端进程提前退出 \(code 7\)/);
    const failed = loadStartup();
    const failure = await observeStartup(failed);
    failed.child.emit('error', new Error('fixture-spawn-failed'));
    await flush();
    assert.equal(failure.error?.message, 'fixture-spawn-failed');
});

test('desktop remains compatible with both normal announced labels and CRLF', async () => {
    for (const label of ['已打开', '待访问']) {
        const harness = loadStartup();
        const observed = await observeStartup(harness);
        harness.child.stdout.write(`noise\r\n  ${label}: ${expectedUrl}\r\n`);
        await flush();
        assert.equal(observed.result?.url, expectedUrl);
    }
});

test('release self-check waits for the complete UTF-8 URL announcement', async () => {
    for (const split of [announcement.indexOf(Buffer.from('访')) + 1, announcement.indexOf(Buffer.from(':39391'))]) {
        const harness = loadStartup('selfcheck');
        harness.child.stdout.write(announcement.subarray(0, split));
        await flush();
        assert.equal(harness.requested.length, 0);
        harness.child.stdout.write(announcement.subarray(split));
        await flush();
        assert.deepEqual(harness.requested, [expectedUrl]);
        assert.deepEqual(harness.exits, [0]);
        assert.equal(harness.messages.length, 1);
        assert.match(harness.messages[0], /PASS: 契约命中/);
        assert.equal(harness.messages[0].includes('?'), false, 'selfcheck logs omit query values');
    }
});
