import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import https from 'node:https';
import desktopRelease from '../../cli/desktop-release.js';
import update from '../../cli/update.js';

const tag_name = 'v1.2.3';
const win = { platform: 'win32', arch: 'x64' };
const mac = { platform: 'darwin', arch: 'arm64' };
const linux = { platform: 'linux', arch: 'x64' };
const exe = 'codexmate-setup-1.2.3.exe';
const dmg = 'Codex.Mate-1.2.3-arm64.dmg';
const appImage = 'codexmate-1.2.3.AppImage';
const asset = (name, overrides = {}) => ({ name, state: 'uploaded', size: 100, browser_download_url: `https://github.com/SakuraByteCore/codexmate/releases/download/${tag_name}/${name}`, ...overrides });
const release = (...assets) => ({ tag_name, assets });

test('desktop target comes from the packaged runtime marker, not the operating system', () => {
    assert.equal(desktopRelease.getDesktopUpdateTarget({}), null);
    assert.equal(desktopRelease.getDesktopUpdateTarget({ CODEXMATE_NO_BROWSER: '1' }), null);
    assert.equal(desktopRelease.getDesktopUpdateTarget({ CODEXMATE_DESKTOP_PACKAGE: 'win32-arm' }), null);
    assert.deepEqual(desktopRelease.getDesktopUpdateTarget({ CODEXMATE_DESKTOP_PACKAGE: 'win32-x64' }), win);
});

test('only selects an uploaded installer matching release, platform and architecture', () => {
    const all = release(asset(exe), asset(dmg), asset(appImage), asset('codexmate-1.2.3-standalone.tar.gz'), asset('codexmate-1.2.3.tgz'));
    for (const [target, name] of [[win, exe], [mac, dmg], [linux, appImage]]) {
        assert.deepEqual(desktopRelease.selectDesktopAsset(all, target), { name, size: 100, url: asset(name).browser_download_url });
    }
    for (const target of [{ ...win, arch: 'arm64' }, { ...mac, arch: 'x64' }, { ...linux, arch: 'arm64' }]) {
        assert.equal(desktopRelease.selectDesktopAsset(all, target), null);
    }
    for (const candidate of [
        asset(exe, { state: 'starter' }), asset(exe, { size: 0 }), asset('codexmate-setup-1.2.2.exe'),
        asset(exe, { browser_download_url: 'https://example.com/installer.exe' }),
        asset(exe, { browser_download_url: asset(exe).browser_download_url.replace(tag_name, 'v1.2.2') })
    ]) assert.equal(desktopRelease.selectDesktopAsset(release(candidate), win), null);
    assert.equal(desktopRelease.selectDesktopAsset(release(asset(exe), asset('codexmate-setup-1.2.3-x64.exe')), win), null);
});

test('version checks isolate caches, preserve npm response, and refresh missing assets', async t => {
    const requested = [];
    let github = release(asset(dmg));
    let githubStatus = 200;
    t.mock.method(https, 'get', (url, ...args) => {
        requested.push(url);
        const isGithub = url.startsWith('https://api.github.com/');
        const request = new EventEmitter();
        request.setTimeout = () => {};
        request.destroy = err => { request.emit('error', err); request.emit('close'); };
        const response = Readable.from([JSON.stringify(isGithub ? github : { version: '1.4.0' })]);
        response.statusCode = isGithub ? githubStatus : 200;
        response.on('end', () => request.emit('close'));
        process.nextTick(() => args.at(-1)(response));
        return request;
    });
    const now = () => 1000;
    const check = (desktopTarget, extra = {}) => update.fetchLatestVersionStatus({ currentVersion: '1.0.0', now, desktopTarget, ...extra });
    assert.deepEqual(await check(null), {
        currentVersion: '1.0.0', latestVersion: '1.4.0', updateAvailable: true, source: 'npm', checkedAt: new Date(now()).toISOString(), cached: false
    });
    assert.deepEqual(await check(win), {
        currentVersion: '1.0.0', latestVersion: '1.2.3', updateAvailable: true, source: 'github', checkedAt: new Date(now()).toISOString(), cached: false, updateAction: 'download', asset: null
    });
    assert.equal((await check(mac)).asset?.name, dmg);
    assert.equal((await check({ ...mac, arch: 'x64' })).asset, null);
    github = release(asset(exe), asset(dmg));
    const stillCached = await check(win);
    assert.equal(stillCached.cached, true);
    assert.equal(stillCached.asset, null);
    assert.equal((await check(win, { cacheTtlMs: 0 })).asset?.name, exe);
    const upToDate = await check(win, { currentVersion: '1.2.3' });
    assert.equal(upToDate.cached, true);
    assert.equal(upToDate.updateAvailable, false);
    assert.equal(upToDate.asset, null);
    githubStatus = 503;
    await assert.rejects(check(win, { cacheTtlMs: 0 }), /GitHub Release API returned 503/);
    await assert.rejects(check(win), /GitHub Release API returned 503/);
    assert.equal((await check(null)).latestVersion, '1.4.0');
    assert.equal(requested.filter(url => url === 'https://registry.npmjs.org/codexmate/latest').length, 1);
    assert.equal(requested.filter(url => url === 'https://api.github.com/repos/SakuraByteCore/codexmate/releases/latest').length, 6);
});
