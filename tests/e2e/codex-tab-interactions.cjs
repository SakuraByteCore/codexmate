const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
if (process.platform === 'android') Object.defineProperty(process, 'platform', { value: 'linux' });
const { chromium } = require('playwright-core');
const { verifyBrowserActions, verifyProbeEndpoints, verifyDeletion } = require('./codex-tab-browser-assertions.cjs');

const root = path.resolve(__dirname, '../..');
const artifacts = fs.mkdtempSync(path.join(root, '.tmp/codex-interactions-'));
const home = path.join(artifacts, 'home');
const token = randomBytes(24).toString('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startFixture() {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    let probeMode = 'valid';
    const upstream = http.createServer((req, res) => {
        if (req.method === 'POST' && probeMode !== 'valid') {
            res.statusCode = probeMode === 'missing' ? 404 : 200;
            return res.end(probeMode === 'missing' ? '{}' : '<html>login</html>');
        }
        res.setHeader('Content-Type', 'application/json');
        const model = req.url.includes('/beta/') ? 'beta-model' : req.url.includes('/local/') ? 'local-model' : 'alpha-model';
        res.end(JSON.stringify(req.url.endsWith('/models')
            ? { data: [{ id: model }] }
            : { id: 'resp_test', object: 'response', output_text: 'ok', output: [], status: 'completed' }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const url = `http://127.0.0.1:${upstream.address().port}/v1`;
    fs.writeFileSync(path.join(home, '.codex/config.toml'), `model_provider="alpha"\nmodel="alpha-model"\n${['local', 'alpha', 'beta'].map(name => `[model_providers.${name}]\nname="${name}"\nbase_url="${url.replace(/\/v1$/, '')}/${name}/v1"\nwire_api="responses"\nrequires_openai_auth=false\n`).join('\n')}`);
    fs.writeFileSync(path.join(home, '.codex/provider-current-models.json'), JSON.stringify({ alpha: 'alpha-model', beta: 'beta-model' }));
    const portProbe = http.createServer().listen(0, '127.0.0.1');
    await once(portProbe, 'listening');
    const port = portProbe.address().port;
    await new Promise(resolve => portProbe.close(resolve));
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
        await new Promise(resolve => upstream.close(resolve));
    };
    const api = async (action, params = {}) => {
        const res = await fetch(`${origin}/api`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, params }) });
        return await res.json();
    };
    for (let attempt = 0; attempt < 60; attempt++) {
        const ready = await api('health-check').catch(() => null);
        if (ready?.ok) {
            assert.equal((await api('set-tool-config-permission', { target: 'codex', allowWrite: true })).error, undefined);
            await api('set-web-ui-preferences', { preferences: { language: 'zh', navigation: { mainTab: 'config', configMode: 'codex' } } });
            return { origin, api, stop, setProbeMode(mode) { probeMode = mode; } };
        }
        await pause(100);
    }
    await stop();
    throw new Error('Isolated Codex test server did not start');
}

async function preparePage(browser, server, options) {
    const context = await browser.newContext({ ...options, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.addInitScript(() => {
        window.codexTestVm = () => {
            const root = document.querySelector('#app');
            return root?.__vue_app__?._instance?.proxy || root?._vnode?.component?.proxy;
        };
    });
    page.setDefaultTimeout(4000);
    await page.goto(`${server.origin}/?token=${token}`, { waitUntil: 'load' });
    await page.waitForFunction(() => {
        const vm = window.codexTestVm();
        return vm && !vm.loading && vm.providersList.length > 0 && vm.navigationReady;
    });
    await page.evaluate(() => {
        const vm = window.codexTestVm();
        vm.installStatusTargets = [{ id: 'codex', installed: true }];
    });
    if (options.viewport.width > 720) await page.locator('#side-tab-config-codex').click();
    else await page.locator('#tab-config').click();
    return { page, context };
}

async function verifyTransform(server) {
    const toml = require('@iarna/toml');
    const original = (await server.api('list')).providers.find(provider => provider.name === 'alpha');
    for (const useTransform of [false, true, false]) {
        const result = await server.api('update-provider', { name: 'alpha', url: original.url, useTransform, ...(useTransform ? {} : { key: 'SYNTHETIC_PROVIDER_KEY' }) });
        assert.equal(result.error, undefined);
        const config = toml.parse(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8'));
        const provider = config.model_providers.alpha;
        assert.equal(provider.codexmate_bridge === 'openai', useTransform);
        assert.equal((await server.api('get-provider-key', { name: 'alpha' })).key, 'SYNTHETIC_PROVIDER_KEY');
        assert.equal(provider.experimental_bearer_token, useTransform ? 'codexmate' : 'SYNTHETIC_PROVIDER_KEY');
        if (!useTransform) assert.equal(provider.base_url, original.url);
        if (useTransform) {
            assert.equal((await server.api('update-provider', { name: 'alpha', url: original.url })).error, undefined);
            assert.equal((await server.api('list')).providers.find(item => item.name === 'alpha').codexmate_bridge, 'openai');
        }
    }
}

(async () => {
    let server;
    let browser;
    let currentPage;
    try {
        server = await startFixture();
        await verifyTransform(server);
        const observations = [];
        observations.push(await verifyProbeEndpoints(server));
        for (const options of [{ viewport: { width: 1440, height: 900 } }, { viewport: { width: 640, height: 900 }, hasTouch: true }]) {
            browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || `${process.env.PREFIX}/bin/chromium-browser`, args: ['--no-sandbox', '--single-process', '--disable-gpu'], timeout: 15000 });
            const { page, context } = await preparePage(browser, server, options);
            currentPage = page;
            if (!options.hasTouch) observations.push(await verifyBrowserActions(page, server));
            const trigger = page.locator('#panel-config-provider .bridge-pool-trigger');
            if (options.hasTouch) await trigger.tap();
            else await trigger.click();
            await page.locator('.modal-bridge-pool').waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() => window.codexTestVm().currentProvider), 'alpha');
            await page.screenshot({ path: path.join(artifacts, `pool-${options.viewport.width}.png`) });
            if (options.hasTouch) assert.equal(await page.locator('#provider-fast-switch-select option[value="local"]').isDisabled(), true);
            await page.evaluate(() => { window.codexTestVm().showCodexBridgePoolModal = false; });
            await trigger.focus();
            await page.keyboard.press('Enter');
            await page.locator('.modal-bridge-pool').waitFor({ state: 'visible' });
            observations.push({ width: options.viewport.width, pointer: options.hasTouch ? 'touch' : 'mouse', poolOpened: true, keyboardOpened: true, providerPreserved: true });
            if (options.hasTouch) {
                await page.evaluate(() => { window.codexTestVm().showCodexBridgePoolModal = false; });
                observations.push(await verifyDeletion(page, server));
            }
            await context.close();
            await browser.close();
            browser = null;
        }
        fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify(observations, null, 2));
        console.log(JSON.stringify({ artifacts: path.relative(root, artifacts), observations }));
    } catch (error) {
        if (currentPage && !currentPage.isClosed()) {
            const state = await currentPage.evaluate(() => {
                const vm = window.codexTestVm();
                return Object.fromEntries(['currentProvider', 'currentModel', 'configMode', 'loading', 'initError', 'configChangeBusy', 'configChangeApplying', 'codexApplying', 'providerSwitchInProgress'].map(key => [key, vm[key]]));
            }).catch(() => ({}));
            fs.writeFileSync(path.join(artifacts, 'failure.json'), JSON.stringify({ state, stack: error.stack }, null, 2));
            await currentPage.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
        }
        console.error(`Failure evidence: ${path.relative(root, artifacts)}`);
        throw error;
    } finally {
        if (browser) await browser.close();
        if (server) await server.stop();
    }
})().catch(error => { console.error(String(error.message).replace(/([?&]token=)[^ &]+/g, '$1[redacted]')); process.exitCode = 1; });
