const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
// Playwright's host registry omits Android; use the installed Linux-compatible Chromium launcher.
if (process.platform === 'android') Object.defineProperty(process, 'platform', { value: 'linux' });
const { chromium } = require('playwright-core');

const baseline = process.argv.includes('--baseline');
const root = path.resolve(__dirname, '../..');
const artifacts = fs.mkdtempSync(path.join(root, '.tmp/tab-consolidation-'));
const home = path.join(artifacts, 'home');
fs.mkdirSync(home);
const token = randomBytes(24).toString('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startServer() {
    const socket = http.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    const log = fs.openSync(path.join(artifacts, 'server.log'), 'w');
    const child = spawn(process.execPath, ['cli.js', 'run', '--no-browser', '--host=127.0.0.1'], {
        cwd: root, stdio: ['ignore', log, log],
        env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), CODEXMATE_PORT: String(port), CODEXMATE_HTTP_TOKEN: token }
    });
    fs.closeSync(log);
    const closed = once(child, 'close');
    const stop = async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        await closed;
    };
    const request = async (action, params = {}) => fetch(`${origin}/api`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, params })
    });
    for (let attempt = 0; attempt < 60; attempt++) {
        const response = await request('get-web-ui-preferences').catch(() => null);
        if (response?.ok) return { origin, request, stop };
        await pause(100);
    }
    await stop();
    throw new Error('Isolated server did not become ready');
}

async function inspect(page, width) {
    return page.evaluate(width => {
        const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
        const cards = visible('#settings-panel-general .settings-card');
        const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
        return { width, topTabs: [...document.querySelectorAll('.top-tabs [role="tab"]')].length,
            settingsTabs: visible('#panel-settings [role="tab"]').map(el => el.id),
            generalCards: cards.slice(0, 2).map(rect),
            overflow: document.documentElement.scrollWidth > innerWidth,
            maintenanceCards: visible('#settings-panel-data .settings-card').length };
    }, width);
}

async function verifyMissingCliEntrances(page, isBaseline) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
        const root = document.querySelector('#app');
        const vm = root.__vue_app__?._instance?.proxy || root._vnode.component.proxy;
        // Establish missing-CLI preconditions without changing real installations.
        vm.installStatusTargets = [{ id: 'codex', installed: false }, { id: 'claude', installed: false }];
    });
    const observations = [];
    for (const tool of ['codex', 'claude']) {
        await page.locator(`#side-tab-config-${tool}`).click();
        const panel = tool === 'codex' ? '#panel-config-provider' : '#panel-config-claude';
        await page.locator(`${panel} .empty-state .btn-tool`).click();
        const actual = await page.evaluate(() => {
            const root = document.querySelector('#app');
            const vm = root.__vue_app__?._instance?.proxy || root._vnode.component.proxy;
            return { mainTab: vm.mainTab, settingsTab: vm.settingsTab, installationVisible: !!document.querySelector('#panel-docs').getClientRects().length };
        });
        observations.push({ tool, expected: { mainTab: 'settings', settingsTab: 'data', installationVisible: true }, actual });
        if (!isBaseline) assert.deepEqual(actual, { mainTab: 'settings', settingsTab: 'data', installationVisible: true });
        await page.locator('#side-tab-settings').click();
        await page.locator('#settings-tab-general').click();
    }
    fs.writeFileSync(path.join(artifacts, 'missing-cli-entrances.json'), JSON.stringify(observations, null, 2));
    console.log(JSON.stringify({ missingCliEntrances: observations, artifacts: path.relative(root, artifacts) }));
}

async function verifyConfigurationCopy(page) {
    await page.evaluate(() => {
        const root = document.querySelector('#app');
        const vm = root.__vue_app__?._instance?.proxy || root._vnode.component.proxy;
        vm.installStatusTargets = [{ id: 'codex', installed: true }, { id: 'claude', installed: true }];
    });
    for (const tool of ['codex', 'claude', 'openclaw', 'opencode', 'kilocode', 'pi']) {
        await page.locator(`#side-tab-config-${tool}`).click();
        const panel = tool === 'codex' ? '#panel-config-provider' : `#panel-config-${tool}`;
        const toggle = page.locator(`${panel} .tool-config-write-toggle input`);
        await page.locator(`${panel} .tool-config-write-toggle`).waitFor({ state: 'visible' });
        await page.locator(`${panel} .tool-config-write-toggle`).hover();
        const description = await toggle.getAttribute('aria-description');
        assert.ok(description?.length);
        assert.equal(await page.locator(`${panel} .tool-config-write-toggle`).getAttribute('title'), description);
        assert.equal(await page.locator(`${panel} .tool-config-write-desc`).count(), 0);
        await toggle.focus();
        await page.locator(`${panel} .tool-config-write-toggle input:focus`).waitFor({ state: 'attached' });
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await toggle.evaluate(el => document.activeElement === el), true);
        const focusState = await toggle.evaluate(el => ({ focused: document.activeElement === el, focusVisible: el.matches(':focus-visible'), track: el.nextElementSibling.className, outline: getComputedStyle(el.nextElementSibling).outlineWidth }));
        console.log(JSON.stringify({ tool, focusState }));
        await page.waitForFunction(selector => { const input = document.querySelector(selector); return input?.matches(':focus-visible') && parseFloat(getComputedStyle(input.nextElementSibling).outlineWidth) >= 2; }, `${panel} .tool-config-write-toggle input`, { timeout: 3000 });
        await page.locator(`${panel} .tool-config-write-card`).screenshot({ path: path.join(artifacts, `${tool}-write-focus.png`) });
        console.log(JSON.stringify({ configurationCopy: tool, redundantProse: false, descriptionPreserved: true, focus: true, outline: await toggle.evaluate(el => getComputedStyle(el.nextElementSibling).outlineWidth) }));
    }
    await page.locator('#side-tab-settings').click();
    await page.locator('#settings-tab-general').click();
}

(async () => {
    let server, browser;
    try {
        server = await startServer();
        const preference = await server.request('set-web-ui-preferences', { preferences: {
            language: 'zh', navigation: { mainTab: 'settings', settingsTab: 'general', configMode: 'codex' }
        } });
        assert.ok(preference.ok);
        browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || `${process.env.PREFIX}/bin/chromium-browser`,
            args: ['--no-sandbox', '--single-process', '--disable-gpu'], timeout: 15000 });
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
        await context.route('**/*', route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const actions = [];
        page.on('request', request => {
            if (request.url() === `${server.origin}/api` && request.method() === 'POST') {
                try { actions.push(JSON.parse(request.postData()).action); } catch (_) {}
            }
        });
        await page.goto(`${server.origin}/?token=${encodeURIComponent(token)}&tab=settings`, { waitUntil: 'domcontentloaded' });
        await page.locator('#settings-tab-general[aria-selected="true"]').waitFor();
        if (process.argv.includes('--install-regression-baseline')) {
            await verifyMissingCliEntrances(page, true);
            return;
        }
        if (!baseline) {
            await verifyMissingCliEntrances(page, false);
            await verifyConfigurationCopy(page);
        }
        if (process.argv.includes('--configuration-copy-only')) return;
        const results = [];
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await page.locator(width === 390 ? '#tab-settings' : '#side-tab-settings').click();
            await page.locator('#settings-tab-general').click();
            if (!baseline) {
                const hint = await page.locator('#settings-share-prefix').getAttribute('title');
                assert.ok(hint.includes('~/.codexmate/preferences.json'));
                assert.equal(await page.locator('#settings-share-prefix').getAttribute('aria-description'), hint);
                assert.equal(await page.locator('#settings-panel-general').getByText(hint, { exact: true }).count(), 0);
            }
            await page.evaluate(() => document.fonts.ready);
            const general = await inspect(page, width);
            if (!baseline) {
                assert.equal(general.topTabs, 10);
                assert.deepEqual(general.settingsTabs, ['settings-tab-general', 'settings-tab-data']);
                assert.equal(general.overflow, false);
                const [first, second] = general.generalCards;
                assert.equal(first.y === second.y, width === 1440);
                assert.equal(first.x === second.x, width === 390);
                assert.equal(await page.locator('#tab-docs, #side-tab-docs').count(), 0);
            }
            await page.screenshot({ path: path.join(artifacts, `${width}-general.png`), fullPage: true });
            await page.locator('#settings-tab-data').click();
            const maintenance = await inspect(page, width);
            if (!baseline) {
                assert.equal(maintenance.maintenanceCards, 4);
                assert.equal(maintenance.overflow, false);
                await page.locator('#settings-about-check-update').waitFor({ state: 'visible' });
                await page.locator('#panel-docs').waitFor({ state: 'visible' });
                await page.locator('#settings-tab-data').press('ArrowRight');
                await page.locator('#settings-tab-general[aria-selected="true"]:focus').waitFor();
                await page.locator('#settings-tab-general').press('End');
                await page.locator('#settings-tab-data[aria-selected="true"]:focus').waitFor();
                await page.reload({ waitUntil: 'domcontentloaded' });
                await page.locator('#settings-tab-data[aria-selected="true"]').waitFor();
            } else {
                await page.locator('#settings-tab-about').click();
                await page.locator('#settings-about-check-update').waitFor({ state: 'visible' });
            }
            await page.screenshot({ path: path.join(artifacts, `${width}-maintenance.png`), fullPage: true });
            results.push({ general, maintenance });
            fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify({ baseline, results }, null, 2));
            console.log(JSON.stringify({ width, general, maintenance }));
        }
        if (!baseline) {
            await server.request('set-web-ui-preferences', { preferences: { navigation: { mainTab: 'settings', settingsTab: 'about' } } });
            await page.reload({ waitUntil: 'domcontentloaded' });
            await page.locator('#settings-tab-data[aria-selected="true"]').waitFor();
            await server.request('set-web-ui-preferences', { preferences: { navigation: { mainTab: 'docs', settingsTab: 'general' } } });
            await page.reload({ waitUntil: 'domcontentloaded' });
            await page.locator('#settings-tab-data[aria-selected="true"]').waitFor();
            await page.locator('#settings-tab-general').click();
            await pause(300);
            await page.goto(`${server.origin}/?token=${encodeURIComponent(token)}&tab=docs`, { waitUntil: 'domcontentloaded' });
            await page.locator('#settings-tab-data[aria-selected="true"]').waitFor();
            await page.locator('#panel-docs .docs-toolbar-card button').filter({ hasText: /^pnpm$/ }).click();
            await page.locator('#panel-docs .install-action-tabs button').filter({ hasText: /^升级$/ }).click();
            const command = await page.locator('#panel-docs .install-command').first().innerText();
            assert.match(command, /^pnpm up -g /);
            assert.equal(await page.locator('#panel-docs .docs-command-meta, #panel-docs .docs-meta-pill').count(), 0);
            assert.equal(await page.locator('#panel-docs .install-registry-hint:visible').count(), 0);
            await page.locator('#panel-docs .install-action-tabs button').filter({ hasText: /^自定义$/ }).click();
            await page.locator('#panel-docs .install-registry-hint').waitFor({ state: 'visible' });
            await page.locator('#panel-docs .install-registry-input').fill('https://registry.example.com');
            await page.locator('#panel-docs .install-registry-hint').waitFor({ state: 'hidden' });
            assert.match(await page.locator('#panel-docs .install-command').first().innerText(), /--registry=https:\/\/registry\.example\.com/);
            await page.locator('#panel-docs .install-action-tabs button').filter({ hasText: /^npmmirror$/ }).click();
            await page.locator('#panel-docs .docs-copy-btn').first().click();
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
            await page.locator('#panel-settings .settings-card-action--danger').click();
            await page.locator('.confirm-dialog[role="alertdialog"]').waitFor({ state: 'visible' });
            await page.locator('.confirm-dialog .btn-cancel').click();
            await page.locator('.confirm-dialog').waitFor({ state: 'detached' });
            await page.locator('#settings-tab-general').click();
            await page.locator('#settings-tab-data').click();
            assert.equal(await page.locator('#panel-docs .install-command').first().innerText(), command);
            for (const tab of ['dashboard', 'config', 'routing', 'sessions', 'usage', 'market', 'plugins', 'prompts', 'knowledge', 'settings']) {
                await page.locator(`#tab-${tab}`).click();
                await page.locator(`#tab-${tab}[aria-selected="true"]`).waitFor();
                const panelId = tab === 'config' ? 'panel-config-provider' : `panel-${tab}`;
                await page.locator(`#${panelId}`).waitFor({ state: 'visible' });
            }
            for (const theme of ['light', 'dark', 'ocean', 'violet']) {
                await server.request('set-web-ui-preferences', { preferences: { language: 'en', theme, navigation: { mainTab: 'settings', settingsTab: 'data' } } });
                await page.reload({ waitUntil: 'domcontentloaded' });
                await page.locator('#settings-tab-data[aria-selected="true"]').waitFor();
                const geometry = await page.evaluate(() => {
                    const controls = [...document.querySelectorAll('#settings-panel-data .settings-card button')].filter(el => el.getClientRects().length);
                    return { theme: document.documentElement.dataset.theme || 'light',
                        overflow: document.documentElement.scrollWidth > innerWidth,
                        controlsFit: controls.every(el => { const r = el.getBoundingClientRect(); const c = el.closest('.settings-card').getBoundingClientRect(); return r.left >= c.left && r.right <= c.right && r.height >= 44; }) };
                });
                assert.equal(geometry.theme, theme);
                assert.equal(geometry.overflow, false);
                assert.equal(geometry.controlsFit, true);
                await page.screenshot({ path: path.join(artifacts, `390-${theme}-maintenance.png`), fullPage: true });
                console.log(JSON.stringify({ theme, geometry }));
            }
            const forbidden = actions.filter(action => /^(reset-config|update-app|download-(codex|claude)-directory|model-test-send)$/.test(action));
            assert.deepEqual(forbidden, []);
        }
        fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify({ baseline, results }, null, 2));
        console.log(JSON.stringify({ baseline, artifacts: path.relative(root, artifacts), results }));
    } finally {
        if (browser) await browser.close();
        if (server) await server.stop();
    }
})().catch(error => { console.error(String(error.message).replace(/([?&]token=)[^ &]+/g, '$1[redacted]')); process.exitCode = 1; });
