import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createInstallMethods } from '../../web-ui/modules/app.methods.install.mjs';
import { captureCurrentBundledAppOptions, withGlobalOverrides } from './helpers/web-ui-app-options.mjs';
const require = createRequire(import.meta.url);
const { readBundledWebUiHtml } = require('../../web-ui/source-bundle.cjs');
const appOptions = await captureCurrentBundledAppOptions();
const createUpdateContext = (overrides = {}) => ({ ...appOptions.data(), ...appOptions.methods,
    t: (key) => key, $nextTick: (callback) => callback(), ...overrides });

test('served app opens the update reminder without navigation or update execution and restores focus', async () => {
    const focused = [];
    const trigger = { focus: () => focused.push('trigger') };
    const ctx = createUpdateContext({ appVersion: '0.0.40', appLatestVersion: '0.0.41', mainTab: 'sessions',
        switchMainTab: () => assert.fail('must stay on the current page'),
        loadAppVersionStatus: () => assert.fail('opening the reminder must not call the API') });
    assert.equal(ctx.showAppUpdateModal, false);
    await withGlobalOverrides({ document: { activeElement: trigger, getElementById(id) {
        assert.equal(id, 'app-update-command');
        return { focus: () => focused.push('command') };
    } } }, () => {
        ctx.handleAppVersionStatusClick({ currentTarget: trigger });
        assert.equal(ctx.showAppUpdateModal, true);
        assert.equal(ctx.mainTab, 'sessions');
        assert.equal(ctx.installCommandAction, 'install');
        assert.equal(ctx.appUpdateCommand(), 'codexmate update');
        ctx.closeAppUpdateModal();
        assert.equal(ctx.showAppUpdateModal, false);
        assert.equal(ctx._appUpdateTrigger, null);
        assert.deepEqual(focused, ['command', 'trigger']);
    });
});

test('loading ignores clicks and errors retry even with an older cached update', () => {
    for (const state of [{ appVersionStatusLoading: true, expected: 0 },
        { appVersionStatusError: 'offline', expected: 1 }, { appLatestVersion: '0.0.40', expected: 1 }]) {
        const checks = [];
        const ctx = createUpdateContext({ appVersion: '0.0.40', appLatestVersion: '0.0.41', ...state,
            loadAppVersionStatus: (options) => checks.push(options),
            openAppUpdateModal: () => assert.fail('must not open an update reminder') });
        ctx.handleAppVersionStatusClick();
        assert.deepEqual(checks, state.expected ? [{ silent: false, force: true }] : []);
        assert.equal(ctx.showAppUpdateModal, false);
    }
});

test('update reminder handles Escape and Tab without overriding confirmation priority', () => {
    const calls = [];
    const ctx = createUpdateContext({ showAppUpdateModal: true, closeAppUpdateModal: () => calls.push('close'),
        trapModalFocus: () => calls.push('trap'), resolveConfirmDialog: (answer) => calls.push(answer) });
    const event = { key: 'Tab', preventDefault: () => calls.push('prevent'), stopPropagation: () => calls.push('stop') };
    ctx.handleGlobalKeydown(event);
    assert.deepEqual(calls.splice(0), ['trap']);
    ctx.handleGlobalKeydown({ ...event, key: 'Escape' });
    assert.deepEqual(calls.splice(0), ['prevent', 'stop', 'close']);
    ctx.showConfirmDialog = true;
    ctx.handleGlobalKeydown({ ...event, key: 'Escape' });
    assert.deepEqual(calls, ['prevent', 'stop', false]);
});

test('shared focus trap cycles within the update dialog', async () => {
    const focused = [];
    const first = { offsetParent: {}, focus: () => focused.push('first') };
    const last = { offsetParent: {}, focus: () => focused.push('last') };
    const modal = { querySelectorAll: () => [first, last], contains: () => true };
    const document = { activeElement: last, querySelectorAll: () => [modal] };
    const ctx = createUpdateContext({ showAppUpdateModal: true });
    await withGlobalOverrides({ document }, () => {
        ctx.handleGlobalKeydown({ key: 'Tab', preventDefault() {} });
        document.activeElement = first;
        ctx.handleGlobalKeydown({ key: 'Tab', shiftKey: true, preventDefault() {} });
        assert.deepEqual(focused, ['first', 'last']);
    });
});

test('command copy preserves exact text and reports clipboard and fallback outcomes', async () => {
    for (const mode of ['secure', 'insecure', 'denied', 'failed']) {
        const copied = [], messages = [];
        const ctx = createUpdateContext({ showMessage: (text, type) => messages.push([text, type]),
            fallbackCopyText: (text) => { copied.push(['fallback', text]); return mode !== 'failed'; } });
        await withGlobalOverrides({ window: { isSecureContext: mode !== 'insecure' }, navigator: { clipboard: {
            writeText: async (text) => { copied.push(['clipboard', text]); if (mode !== 'secure') throw Error('denied'); }
        } } }, () => ctx.copyInstallCommand(ctx.appUpdateCommand()));
        const paths = mode === 'secure' ? ['clipboard'] : mode === 'insecure' ? ['fallback'] : ['clipboard', 'fallback'];
        assert.deepEqual(copied, paths.map((path) => [path, 'codexmate update']));
        assert.deepEqual(messages, mode === 'failed' ? [['toast.copy.fail', 'error']] : [['toast.copy.ok', 'success']]);
    }
});

test('both version entrances share the handler and the dialog keeps manual copy and close controls', () => {
    const html = readBundledWebUiHtml();
    assert.equal((html.match(/@click="handleAppVersionStatusClick"/g) || []).length, 2);
    assert.match(html, /class="modal app-update-modal" role="dialog" aria-modal="true" aria-labelledby="app-update-title"/);
    assert.match(html, /id="app-update-command"[^>]*:value="appUpdateCommand\(\)" readonly[^>]*@focus="\$event.target.select\(\)"/);
    assert.match(html, /@click="copyInstallCommand\(appUpdateCommand\(\)\)"/);
    assert.match(html, /v-if="showAppUpdateModal"[^>]*@click.self="closeAppUpdateModal"/);
    assert.match(html, /@click="closeAppUpdateModal">\{\{ t\('common.close'\) \}\}/);
});


test('About checks explicitly, preserves the current version, and drops stale update results on failure', async () => {
    const calls = [];
    let complete;
    const ctx = createUpdateContext({ ...createInstallMethods({ api(action, params) {
        calls.push([action, params]);
        return new Promise(resolve => { complete = resolve; });
    } }), appVersion: '0.1.35', appLatestVersion: '0.1.36', appVersionStatusChecked: true,
    appVersionStatusSource: 'npm', appVersionStatusCheckedAt: 'yesterday',
    showMessage: () => assert.fail('About already shows errors inline'),
    openAppUpdateModal: () => assert.fail('checking must not open the update dialog') });
    const check = () => ctx.loadAppVersionStatus({ force: true, silent: true });
    const pending = check();
    assert.equal(ctx.appVersionStatusKind(), 'loading');
    assert.equal(await check(), false);
    assert.deepEqual(calls, [['version-status', { force: true }]]);
    complete({ error: 'offline' });
    assert.equal(await pending, false);
    assert.equal(ctx.appVersion, '0.1.35');
    assert.equal(ctx.appLatestVersion, '');
    assert.equal(ctx.appVersionStatusCheckedAt, '');
    assert.equal(ctx.appVersionStatusSource, '');
    assert.equal(ctx.appVersionStatusKind(), 'error');
    assert.equal(ctx.appVersionStatusError, 'offline');
    assert.equal(ctx.isAppUpdateAvailable(), false);

    for (const [latestVersion, expectedStatus] of [['0.1.35', 'current'], ['v0.1.36', 'available'], ['', 'error']]) {
        const retry = check();
        complete({ latestVersion });
        assert.equal(await retry, expectedStatus !== 'error');
        assert.equal(ctx.appVersionStatusKind(), expectedStatus);
        assert.equal(ctx.showAppUpdateModal, false);
    }
});

test('About renders a separate forced check and a conditional manual update entry', () => {
    const html = readBundledWebUiHtml();
    const check = html.match(/<button id="settings-about-check-update"[^>]*>/)?.[0];
    const view = html.match(/<button v-if="[^"]*"\s+id="settings-about-view-update"[^>]*>/)?.[0];
    assert.match(check ?? '', /:disabled="appVersionStatusLoading"/);
    assert.match(check ?? '', /@click="loadAppVersionStatus\(\{ force: true, silent: true \}\)"/);
    assert.match(view ?? '', /!appVersionStatusLoading && !appVersionStatusError && isAppUpdateAvailable\(\)/);
    assert.match(view ?? '', /@click="openAppUpdateModal\(\$event.currentTarget\)"/);
});

const windowsAsset = {
    name: 'codexmate-setup-0.1.36.exe',
    url: 'https://github.com/SakuraByteCore/codexmate/releases/download/v0.1.36/codexmate-setup-0.1.36.exe'
};

test('desktop update waits for an explicit click and reports native download outcomes', async () => {
    const ctx = createUpdateContext({ appVersion: '0.1.35', appLatestVersion: '0.1.36', appUpdateAction: 'download', appUpdateAsset: windowsAsset });
    const focused = [];
    const calls = [];
    const trigger = { focus: () => focused.push('trigger') };
    let finish;
    await withGlobalOverrides({
        document: { getElementById: id => ({ focus: () => focused.push(id) }) },
        window: { desktopBridge: { downloadUpdate: url => { calls.push(url); return new Promise(resolve => { finish = resolve; }); } } }
    }, async () => {
        ctx.handleAppVersionStatusClick({ currentTarget: trigger });
        assert.equal(ctx.showAppUpdateModal, true);
        assert.deepEqual(calls, []);
        assert.deepEqual(focused, ['app-update-primary']);
        for (const status of ['cancelled', 'failed', 'unavailable', 'completed']) {
            const pending = ctx.downloadAppUpdate();
            assert.equal(ctx.appUpdateDownloadPending, true);
            const before = calls.length;
            await ctx.downloadAppUpdate();
            assert.equal(calls.length, before);
            finish({ status });
            await pending;
            assert.equal(ctx.appUpdateDownloadStatus, status);
            assert.equal(ctx.appUpdateDownloadPending, false);
        }
        assert.deepEqual(calls, Array(4).fill(windowsAsset.url));
        ctx.closeAppUpdateModal();
        assert.equal(focused.at(-1), 'trigger');
    });
});

test('missing assets or a failed recheck never leave a stale desktop download', async () => {
    let response;
    const calls = [];
    const ctx = createUpdateContext({ ...createInstallMethods({ api(action, params) { calls.push([action, params]); return response; } }), appVersion: '0.1.35' });
    const desktop = { latestVersion: '0.1.36', updateAction: 'download', source: 'github' };
    response = { ...desktop, asset: null };
    assert.equal(await ctx.loadAppVersionStatus(), true);
    assert.equal(ctx.appUpdateAction, 'download');
    assert.equal(ctx.isAppUpdateAvailable(), true);
    assert.equal(ctx.appUpdateAsset, null);
    response = { ...desktop, asset: windowsAsset };
    await ctx.retryAppUpdateDownloadCheck();
    assert.deepEqual(calls.at(-1), ['version-status', { force: true }]);
    assert.deepEqual(ctx.appUpdateAsset, windowsAsset);
    response = { error: 'offline', updateAction: 'download' };
    await ctx.retryAppUpdateDownloadCheck();
    assert.equal(ctx.appUpdateAction, 'download');
    assert.equal(ctx.appUpdateAsset, null);
    assert.equal(ctx.appVersionStatusKind(), 'error');
    response = { ...desktop, latestVersion: '0.1.35', asset: null };
    await ctx.retryAppUpdateDownloadCheck();
    assert.equal(ctx.appVersionStatusKind(), 'current');
    assert.equal(ctx.appUpdateAsset, null);
});
