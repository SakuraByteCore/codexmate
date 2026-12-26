const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
if (process.platform === 'android') Object.defineProperty(process, 'platform', { value: 'linux' });
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const baseline = process.env.APPLE_BASELINE === '1';
const artifacts = fs.mkdtempSync(path.join(root, `.tmp/apple-${baseline ? 'baseline' : 'acceptance'}-`));
const home = path.join(artifacts, 'home');
const token = randomBytes(24).toString('hex');
const observations = [];

async function startServer() {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(home, '.codex/config.toml'), 'model_provider="sample"\nmodel="sample-model"\n[model_providers.sample]\nname="Sample"\nbase_url="http://127.0.0.1:9/v1"\nwire_api="responses"\nrequires_openai_auth=false\n');
    const probe = http.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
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
    const api = async (action, params = {}) => {
        const response = await fetch(`${origin}/api`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, params }) });
        return response.json();
    };
    for (let attempt = 0; attempt < 80; attempt++) {
        if ((await api('health-check').catch(() => null))?.ok) {
            await api('set-web-ui-preferences', { preferences: { language: 'zh', navigation: { mainTab: 'dashboard', configMode: 'codex' } } });
            return { origin, stop };
        }
        if (child.exitCode !== null) break;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    await stop();
    throw new Error(`Isolated Web server failed; inspect ${path.relative(root, artifacts)}/server.log`);
}

async function measure(page, scene) {
    const result = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        const main = document.querySelector('.main-panel');
        const controlOverflows = [];
        for (const container of document.querySelectorAll('.settings-card, .selector-section, .card-list > .card')) {
            const bounds = container.getBoundingClientRect();
            if (!bounds.width) continue;
            for (const control of container.querySelectorAll('button, select, input')) {
                const rect = control.getBoundingClientRect();
                if (!rect.width || getComputedStyle(control).position === 'fixed') continue;
                let scrollParent = control.parentElement;
                while (scrollParent && scrollParent !== container) {
                    if (['auto', 'scroll'].includes(getComputedStyle(scrollParent).overflowX) && scrollParent.scrollWidth > scrollParent.clientWidth) break;
                    scrollParent = scrollParent.parentElement;
                }
                if (scrollParent && scrollParent !== container) continue;
                if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) controlOverflows.push(control.id || control.className);
            }
        }
        const rail = document.querySelector('.side-rail');
        return {
            theme: document.documentElement.dataset.theme || 'light',
            brand: rootStyle.getPropertyValue('--color-brand').trim(),
            font: getComputedStyle(document.body).fontFamily,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            controlOverflows,
            railWidth: rail?.getBoundingClientRect().width,
            mainWidth: main.getBoundingClientRect().width,
            mainBackdrop: getComputedStyle(main).backgroundColor,
            mainBounds: { top: main.getBoundingClientRect().top, bottom: main.getBoundingClientRect().bottom },
            mainScrollable: main.scrollHeight > main.clientHeight,
            mainOverflow: getComputedStyle(main).overflowY,
            headingSize: getComputedStyle(document.querySelector('.panel-kicker')).fontSize,
            surfaces: [...document.querySelectorAll('.settings-card, .workflow-panel, .doctor-card')].filter(el => el.getBoundingClientRect().width).map(el => ({ background: getComputedStyle(el).backgroundImage, shadow: getComputedStyle(el).boxShadow })),
            activeNavigation: [...document.querySelectorAll('.side-item.active, .top-tab.active')].filter(el => el.getBoundingClientRect().width).map(el => el.id)
        };
    });
    fs.writeFileSync(path.join(artifacts, 'capture-progress.json'), JSON.stringify([...observations, { scene, ...result }], null, 2));
    assert.equal(result.overflow, false, `${scene}: page must not overflow horizontally`);
    if (!baseline) {
        assert.ok(result.mainBounds.bottom <= page.viewportSize().height + 1, `${scene}: scroll region must fit the viewport`);
        assert.deepEqual(result.controlOverflows, [], `${scene}: controls must fit their surface`);
        for (const surface of result.surfaces) {
            assert.equal(surface.background, 'none', `${scene}: content surfaces must not carry decorative gradients`);
            assert.equal(surface.shadow, 'none', `${scene}: content surfaces must not carry decorative shadows`);
        }
    }
    observations.push({ scene, ...result });
    await page.screenshot({ path: path.join(artifacts, `${scene}.png`), animations: 'disabled', caret: 'hide' });
}

async function verifyPage(browser, server, viewport) {
    const compact = viewport.width <= 720;
    const context = await browser.newContext({ viewport, hasTouch: compact, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => { window.appleTestVm = () => {
        const app = document.querySelector('#app');
        return app?.__vue_app__?._instance?.proxy || app?._vnode?.component?.proxy;
    }; });
    await page.goto(`${server.origin}/?token=${token}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.appleTestVm()?.navigationReady && !window.appleTestVm()?.loading);
    const clickTab = async tab => {
        const selector = compact ? `#tab-${tab}` : `#side-tab-${tab === 'config' ? 'config-codex' : tab}`;
        const button = page.locator(selector);
        if (compact) await button.tap(); else await button.click();
        await page.locator(`#panel-${tab === 'config' ? 'config-provider' : tab}`).waitFor({ state: 'visible' });
    };
    for (const theme of ['light', 'dark', 'ocean', 'violet']) {
        await clickTab('settings');
        await page.locator('#settings-tab-general').click();
        await page.locator('.settings-theme-options button').nth(['light', 'dark', 'ocean', 'violet'].indexOf(theme)).click();
        await page.waitForFunction(expected => (document.documentElement.dataset.theme || 'light') === expected, theme);
        await measure(page, `${viewport.width}-${theme}-settings`);
        await clickTab('dashboard');
        await measure(page, `${viewport.width}-${theme}-dashboard`);
        await clickTab('sessions');
        await measure(page, `${viewport.width}-${theme}-sessions`);
        assert.equal(await page.locator('#panel-sessions .session-empty').isVisible(), true);
        if (!baseline) {
            await clickTab('config');
            assert.equal(await page.locator('#panel-config-provider .card').count() > 0, true);
            await measure(page, `${viewport.width}-${theme}-config`);
        }
    }
    if (!baseline) {
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => window.appleTestVm()?.navigationReady);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'violet', 'appearance must survive reload');
        for (const tab of ['routing', 'usage', 'market', 'plugins', 'prompts', 'knowledge']) {
            await clickTab(tab);
            await measure(page, `${viewport.width}-violet-${tab}`);
        }
    }
    await clickTab('settings');
    if (!baseline) {
        await page.locator('#settings-tab-general').focus();
        await page.keyboard.press('End');
        assert.equal(await page.locator('#settings-tab-data').getAttribute('aria-selected'), 'true');
        await page.keyboard.press('Home');
        assert.equal(await page.locator('#settings-tab-general').getAttribute('aria-selected'), 'true');
    }
    await page.locator('.settings-theme-options button').first().click();
    const themeButton = page.locator('.settings-theme-options button').first();
    await themeButton.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const focusVisible = await themeButton.evaluate(el => getComputedStyle(el).outlineStyle !== 'none');
    if (!baseline) assert.equal(focusVisible, true, 'keyboard focus must be visible');
    observations.push({ scene: `${viewport.width}-keyboard`, focusVisible });
    const webhookCard = page.locator('.settings-card').filter({ has: page.locator('.webhook-status') });
    await webhookCard.locator('button.settings-card-action').click();
    const dialog = page.locator('[aria-labelledby="webhook-modal-title"]');
    await dialog.waitFor({ state: 'visible' });
    await measure(page, `${viewport.width}-light-dialog`);
    await dialog.locator('.btn-cancel').click();
    await dialog.waitFor({ state: 'hidden' });
    await clickTab('sessions');
    await page.reload({ waitUntil: 'load' });
    await page.locator('#panel-sessions').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.appleTestVm().mainTab), 'sessions', 'navigation must survive reload');
    if (!baseline) {
        assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /-apple-system/);
        if (!compact) assert.ok(await page.locator('.side-rail').evaluate(el => el.getBoundingClientRect().width >= 200), 'rail must allow readable labels');
        const controls = page.locator('.settings-theme-options button');
        await clickTab('settings');
        for (const button of await controls.all()) {
            const box = await button.boundingBox();
            assert.ok(box.width >= 44 && box.height >= 44, 'appearance touch targets must be at least 44px');
        }
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await page.locator('.main-panel').evaluate(el => getComputedStyle(el).animationName), 'none');
        await page.emulateMedia({ forcedColors: 'active' });
        await themeButton.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await themeButton.evaluate(el => getComputedStyle(el).outlineStyle !== 'none'), true);
    }
    await context.close();
}

(async () => {
    let server;
    let browser;
    try {
        server = await startServer();
        let engine;
        for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
            browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || `${process.env.PREFIX}/bin/chromium-browser`, args: ['--no-sandbox', '--single-process', '--disable-gpu'], timeout: 15000 });
            engine = browser.version();
            await verifyPage(browser, server, viewport);
            await browser.close();
            browser = null;
        }
        fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify({ baseline, engine, observations }, null, 2));
        console.log(JSON.stringify({ artifacts: path.relative(root, artifacts), baseline, scenes: observations.length, navigationRestored: true, dialogDismissed: true }));
    } finally {
        if (browser) await browser.close();
        if (server) await server.stop();
    }
})().catch(error => { console.error(String(error.stack).replace(/([?&]token=)[^ &\s]+/g, '$1[redacted]')); process.exitCode = 1; });
