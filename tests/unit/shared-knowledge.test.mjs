import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import knowledge from '../../lib/shared-knowledge.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const script = path.join(repo, '.agents/skills/shared-knowledge/scripts/knowledge.cjs');
const execFile = promisify(execFileCallback);
const limit = 256 * 1024;

function temporaryHome(t) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codexmate-knowledge-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    return home;
}

test('knowledge preserves byte limits, rejects invalid paths and leaves existing entries intact when full', t => {
    const file = path.join(temporaryHome(t), 'shared-knowledge.json');
    const dispatch = knowledge.createSharedKnowledge(file);
    const draft = { title: 'Résumé', content: '中'.repeat(Math.floor(limit / 3)) + 'a' };
    assert.equal(Buffer.byteLength(draft.content), limit);
    assert.deepEqual(dispatch('knowledge-list').payload.entries, []);
    assert.equal(fs.existsSync(file), false);
    assert.equal(dispatch('knowledge-create', { ...draft, filename: '../test.md' }).status, 400);
    assert.equal(dispatch('knowledge-get', { id: '0'.repeat(32) }).status, 404);
    assert.equal(dispatch('knowledge-create', { ...draft, content: draft.content + 'b' }).payload.errorCode, 'knowledge-entry-too-large');
    const first = dispatch('knowledge-create', draft).payload.entry;
    assert.equal(dispatch('knowledge-list', { query: 'RÉSUMÉ' }).payload.entries[0].id, first.id);
    for (let index = 0; index < 18; index++) assert.equal(dispatch('knowledge-create', draft).status, 201);
    assert.equal(dispatch('knowledge-create', draft).payload.errorCode, 'knowledge-store-full');
    assert.equal(dispatch('knowledge-list').payload.entries.length, 19);
    assert.deepEqual(dispatch('knowledge-get', { id: first.id }).payload.entry, first);
});

async function freePort() {
    const socket = http.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    return port;
}

async function api(origin, action, params = {}, headers = {}) {
    const response = await fetch(`${origin}/api`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ action, params }), signal: AbortSignal.timeout(2000) });
    return { status: response.status, value: await response.json() };
}

async function writeChunkedText(origin, headers, content) {
    const bytes = Buffer.from(JSON.stringify({ action: 'knowledge-create', params: { title: 'Browser', filename: 'source.md', content } }));
    const split = bytes.indexOf(Buffer.from('中')) + 1;
    return new Promise((resolve, reject) => {
        const request = http.request(`${origin}/api`, { method: 'POST', headers }, response => {
            response.setEncoding('utf8');
            let body = '';
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, value: JSON.parse(body) }));
        });
        request.on('error', reject);
        request.setTimeout(2000, () => request.destroy(new Error('chunked upload timeout')));
        request.write(bytes.subarray(0, split));
        setTimeout(() => request.end(bytes.subarray(split)), 30);
    });
}

async function startWeb(home, token) {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'),
        XDG_DATA_HOME: path.join(home, '.local/share'), CODEXMATE_PORT: String(port), CODEXMATE_HTTP_TOKEN: token };
    const child = spawn(process.execPath, ['cli.js', 'run', '--no-browser', '--host=127.0.0.1'], { cwd: repo, env,
        stdio: ['ignore', 'ignore', 'ignore'] });
    const closed = once(child, 'close');
    const stop = async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        await closed;
    };
    const headers = { Authorization: `Bearer ${token}` };
    try {
        for (let attempt = 0; attempt < 80; attempt++) {
            if (child.exitCode !== null) break;
            const ready = await api(origin, 'knowledge-list', {}, headers).catch(() => null);
            if (ready?.status === 200) return { origin, env, headers, stop };
            await sleep(75);
        }
        throw new Error('isolated knowledge server did not become ready');
    } catch (error) {
        await stop();
        throw error;
    }
}

test('Web API and workspace Skill share persistent UTF-8 documents and reject unauthorized or stale writes', { timeout: 18000 }, async t => {
    const home = temporaryHome(t);
    const token = randomBytes(16).toString('hex');
    let web = await startWeb(home, token);
    try {
        const call = (action, params) => api(web.origin, action, params, web.headers);
        const skill = (args, valid = true) => execFile(process.execPath, [script, '--url', web.origin, ...args],
            { env: { ...web.env, CODEXMATE_HTTP_TOKEN: valid ? token : '' }, timeout: 5000 });
        const value = async (...args) => JSON.parse((await skill(args)).stdout);
        const content = '\uFEFF中文 and English\r\n日本語';
        assert.equal((await api(web.origin, 'knowledge-create', { title: 'Denied', content })).status, 401);
        assert.deepEqual((await call('knowledge-list')).value.entries, []);
        const upload = await writeChunkedText(web.origin, web.headers, content);
        assert.equal(upload.status, 201);
        const { id, revision } = upload.value.entry;
        assert.equal((await value('list', 'english')).entries[0].id, id);
        assert.equal('content' in (await value('list')).entries[0], false);
        assert.equal((await value('get', id)).entry.content, content);
        assert.equal((await api(web.origin, 'knowledge-get', { id })).status, 401);
        await assert.rejects(skill(['get', id], false), error => error.stderr.trim() === 'knowledge-unauthorized' && error.stdout === '');
        const edited = path.join(home, 'edited.txt');
        fs.writeFileSync(edited, 'Agent update 中文');
        const agentUpload = (await value('upload', edited)).entry;
        assert.equal(agentUpload.title, 'edited');
        assert.equal((await call('knowledge-get', { id: agentUpload.id })).value.entry.content, 'Agent update 中文');
        const update = (await value('update', id, revision, edited, 'Updated')).entry;
        assert.equal((await call('knowledge-get', { id })).value.entry.content, update.content);
        const stale = await call('knowledge-update', { id, revision, title: 'Stale', content });
        assert.equal(stale.status, 409);
        assert.equal(stale.value.errorCode, 'knowledge-conflict');
        await assert.rejects(skill(['update', id, revision, edited, 'Stale']), error => error.stderr.trim() === 'knowledge-conflict');
        fs.writeFileSync(edited, Buffer.alloc(limit + 1));
        await assert.rejects(skill(['upload', edited]), error => error.stderr.trim() === 'knowledge-entry-too-large');
        await call('set-web-ui-preferences', { preferences: { navigation: { mainTab: 'knowledge' } } });
        assert.equal((await call('get-web-ui-preferences')).value.preferences.navigation.mainTab, 'knowledge');
        await web.stop();
        web = await startWeb(home, token);
        assert.deepEqual((await call('knowledge-get', { id })).value.entry, update);
        assert.equal((await value('list')).entries.length, 2);
        assert.equal((await call('get-web-ui-preferences')).value.preferences.navigation.mainTab, 'knowledge');
    } finally {
        await web.stop();
    }
});
