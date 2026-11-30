import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import toml from '@iarna/toml';
import { CODEX_PROVIDER_TEMPLATES } from '../../web-ui/logic.codex.mjs';
import { createProvidersMethods } from '../../web-ui/modules/app.methods.providers.mjs';
import { createStartupClaudeMethods } from '../../web-ui/modules/app.methods.startup-claude.mjs';
import { createClaudeConfigMethods } from '../../web-ui/modules/app.methods.claude-config.mjs';
import { createPiConfigMethods } from '../../web-ui/modules/app.methods.pi-config.mjs';
import { createOpencodeConfigMethods } from '../../web-ui/modules/app.methods.opencode-config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');
const testToken = 'opencode-store-test-token';

function postJson(port, payload, timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
        const data = JSON.stringify(payload);
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: '/api',
            method: 'POST',
            headers: {
                Authorization: `Bearer ${testToken}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(data)
            }
        }, (res) => {
            let body = '';
            res.setEncoding('utf-8');
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body || '{}'));
                } catch (e) {
                    reject(new Error(`Invalid JSON response: ${body.slice(0, 200)}`));
                }
            });
        });
        req.on('error', reject);
        req.setTimeout(timeoutMs, () => req.destroy(new Error('Request timeout')));
        req.write(data);
        req.end();
    });
}

async function waitForServer(port) {
    let lastError;
    for (let i = 0; i < 30; i += 1) {
        try {
            await postJson(port, { action: 'status' }, 1000);
            return;
        } catch (e) {
            lastError = e;
            await new Promise(resolve => setTimeout(resolve, 150));
        }
    }
    throw lastError || new Error('server not ready');
}

function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function allocateEphemeralPort() {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = address && typeof address.port === 'number' ? address.port : 0;
            server.close((err) => {
                if (err) {
                    reject(err);
                } else if (port > 0) {
                    resolve(port);
                } else {
                    reject(new Error('failed to allocate ephemeral port'));
                }
            });
        });
    });
}

async function withCodexMateServer(fn) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexmate-opencode-store-'));
    const home = path.join(tmpRoot, 'home');
    const xdg = path.join(tmpRoot, 'xdg');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(xdg, { recursive: true });
    const port = await allocateEphemeralPort();
    const child = spawn(process.execPath, [path.join(projectRoot, 'cli.js'), 'run', '--no-browser'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            XDG_CONFIG_HOME: xdg,
            CODEX_HOME: '',
            CLAUDE_HOME: '',
            CLAUDE_CONFIG_DIR: '',
            CODEXMATE_HTTP_TOKEN: testToken,
            CODEXMATE_PORT: String(port),
            CODEXMATE_NO_BROWSER: '1'
        },
        stdio: ['ignore', 'ignore', 'pipe']
    });
    let stderr = '';
    child.stderr.on('data', chunk => stderr += chunk.toString());
    try {
        await waitForServer(port);
        const api = (action, params = {}, timeoutMs) => postJson(port, { action, params }, timeoutMs);
        await fn({ api, home, xdg });
    } catch (e) {
        if (stderr) e.message += `\nserver stderr:\n${stderr}`;
        throw e;
    } finally {
        await new Promise((resolve) => {
            const timer = setTimeout(() => {
                try { child.kill('SIGKILL'); } catch (e) {}
                resolve();
            }, 1500);
            child.once('exit', () => {
                clearTimeout(timer);
                resolve();
            });
            try { child.kill('SIGINT'); } catch (e) {}
        });
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
}

test('opencode provider library is stored under .codexmate and only selected provider is projected to OpenCode', async () => {
    await withCodexMateServer(async ({ api, home, xdg }) => {
        const enable = await api('set-tool-config-permission', { target: 'opencode', allowWrite: true });
        assert.strictEqual(enable.success, true);

        const first = await api('update-opencode-selection', {
            provider: 'anthropic',
            model: 'claude-4-sonnet',
            apiKey: 'sk-anthropic',
            agent: 'build',
            applyToCoreAgents: true,
            autoCompact: false,
            maxTokens: '5000',
            reasoningEffort: 'high'
        });
        assert.strictEqual(first.success, true, first.error || 'first apply failed');

        const opencodeConfigPath = path.join(xdg, 'opencode', 'opencode.jsonc');
        const providerStorePath = path.join(home, '.codexmate', 'opencode', 'providers.json');
        assert.strictEqual(first.targetPath, opencodeConfigPath);
        assert.strictEqual(first.providerStorePath, providerStorePath);

        const second = await api('update-opencode-selection', {
            provider: 'openai',
            model: 'gpt-4.1',
            apiKey: 'sk-openai',
            agent: 'build',
            applyToCoreAgents: true,
            autoCompact: true
        });
        assert.strictEqual(second.success, true, second.error || 'second apply failed');

        const opencodeConfig = readJson(opencodeConfigPath);
        assert.strictEqual(opencodeConfig.model, 'openai/gpt-4.1');
        assert.deepStrictEqual(Object.keys(opencodeConfig.provider).sort(), ['openai']);
        assert.strictEqual(opencodeConfig.provider.openai.options.apiKey, 'sk-openai');
        assert(!JSON.stringify(opencodeConfig).includes('sk-anthropic'), 'inactive provider secret should not leak into OpenCode config');

        const store = readJson(providerStorePath);
        assert.deepStrictEqual(Object.keys(store.providers).sort(), ['anthropic', 'openai']);
        assert.strictEqual(store.providers.anthropic.apiKey, 'sk-anthropic');
        assert.strictEqual(store.providers.openai.apiKey, 'sk-openai');
        assert.strictEqual(store.lastApplied.provider, 'openai');

        const refreshed = await api('get-opencode-config');
        const providers = Object.fromEntries(refreshed.providers.map(item => [item.name, item]));
        assert.strictEqual(providers.anthropic.source, 'codexmate');
        assert.strictEqual(providers.openai.source, 'opencode');
    });
});

test('opencode projection cleanup does not delete user-modified native provider config', async () => {
    await withCodexMateServer(async ({ api, xdg }) => {
        const enable = await api('set-tool-config-permission', { target: 'opencode', allowWrite: true });
        assert.strictEqual(enable.success, true);

        const first = await api('update-opencode-selection', {
            provider: 'anthropic',
            model: 'claude-4-sonnet',
            apiKey: 'sk-anthropic',
            agent: 'build',
            applyToCoreAgents: false
        });
        assert.strictEqual(first.success, true, first.error || 'first apply failed');

        const opencodeConfigPath = path.join(xdg, 'opencode', 'opencode.jsonc');
        const manuallyEdited = readJson(opencodeConfigPath);
        manuallyEdited.provider.anthropic.options.baseURL = 'https://user-edited.example.test';
        fs.writeFileSync(opencodeConfigPath, JSON.stringify(manuallyEdited, null, 2) + '\n', 'utf-8');

        const second = await api('update-opencode-selection', {
            provider: 'openai',
            model: 'gpt-4.1',
            apiKey: 'sk-openai',
            agent: 'build',
            applyToCoreAgents: false
        });
        assert.strictEqual(second.success, true, second.error || 'second apply failed');

        const opencodeConfig = readJson(opencodeConfigPath);
        assert(opencodeConfig.provider.anthropic, 'user-modified provider should be preserved');
        assert.strictEqual(opencodeConfig.provider.anthropic.options.baseURL, 'https://user-edited.example.test');
        assert(opencodeConfig.provider.openai, 'new selected provider should be projected');
    });
});

test('opencode projection cleanup does not delete pre-existing native provider even when unchanged', async () => {
    await withCodexMateServer(async ({ api, xdg }) => {
        const opencodeConfigPath = path.join(xdg, 'opencode', 'opencode.jsonc');
        fs.mkdirSync(path.dirname(opencodeConfigPath), { recursive: true });
        fs.writeFileSync(opencodeConfigPath, JSON.stringify({
            $schema: 'https://opencode.ai/config.json',
            model: 'anthropic/claude-4-sonnet',
            provider: {
                anthropic: {
                    options: {
                        apiKey: 'sk-user-native'
                    }
                }
            },
            disabled_providers: ['anthropic'],
            agent: {
                build: {
                    model: 'anthropic/claude-4-sonnet'
                }
            }
        }, null, 2) + '\n', 'utf-8');

        const enable = await api('set-tool-config-permission', { target: 'opencode', allowWrite: true });
        assert.strictEqual(enable.success, true);

        const first = await api('update-opencode-selection', {
            provider: 'anthropic',
            model: 'claude-4-sonnet',
            agent: 'build',
            applyToCoreAgents: false,
            disabled: true
        });
        assert.strictEqual(first.success, true, first.error || 'first apply failed');

        const second = await api('update-opencode-selection', {
            provider: 'openai',
            model: 'gpt-4.1',
            apiKey: 'sk-openai',
            agent: 'build',
            applyToCoreAgents: false
        });
        assert.strictEqual(second.success, true, second.error || 'second apply failed');

        const opencodeConfig = readJson(opencodeConfigPath);
        assert(opencodeConfig.provider.anthropic, 'pre-existing native provider must not be deleted');
        assert.strictEqual(opencodeConfig.provider.anthropic.options.apiKey, 'sk-user-native');
        assert(opencodeConfig.provider.openai, 'new selected provider should be projected');
        assert.deepStrictEqual(opencodeConfig.disabled_providers, ['anthropic'], 'pre-existing native disabled provider entry must be preserved');
    });
});

const presetContext = {
    t: key => key,
    isToolConfigWriteAllowed: () => true,
    showMessage() {}
};

function seedConfig(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o600 });
    return fs.readFileSync(file, 'utf8');
}

test('Codex direct and bridge presets save without switching provider, model or official login', async () => {
    await withCodexMateServer(async ({ api, home }) => {
        assert.equal((await api('set-tool-config-permission', { target: 'codex', allowWrite: true })).success, true);
        const configPath = path.join(home, '.codex', 'config.toml');
        const authPath = path.join(home, '.codex', 'auth.json');
        const config = seedConfig(configPath, 'model = "existing-model"\nmodel_provider = "openai"\nunrelated = true\n');
        const auth = seedConfig(authPath, '{"auth_mode":"chatgpt","tokens":{"access_token":"test-placeholder"}}\n');
        const vm = { ...createProvidersMethods({ api }), ...presetContext, currentProvider: 'openai', providersList: [] };
        const presets = CODEX_PROVIDER_TEMPLATES.filter(({ name }) => ['openai-api', 'groq'].includes(name));
        for (const preset of presets) {
            vm.openCodexProviderPreset(preset);
            assert.equal(vm.newProvider.model, preset.model);
            assert.equal(vm.newProvider.key, '');
            vm.closeAddModal();
            assert.equal(vm.showAddModal, false);
            assert.equal(fs.readFileSync(configPath, 'utf8'), config);
        }
        for (const preset of presets) {
            vm.openCodexProviderPreset(preset);
            vm.newProvider.key = 'test-placeholder';
            await vm.addProvider();
            const next = toml.parse(fs.readFileSync(configPath, 'utf8'));
            const added = next.model_providers[preset.name];
            assert.equal(added.wire_api, 'responses');
            assert.equal(added.models[0].id, preset.model);
            if (preset.useTransform) {
                assert.equal(added.codexmate_bridge, 'openai');
                assert.equal(new URL(added.base_url).pathname, '/bridge/openai/groq/v1');
            } else {
                assert.equal(added.base_url, preset.url);
                assert.equal(added.codexmate_bridge, undefined);
            }
            assert.equal(next.model_provider, 'openai');
            assert.equal(next.model, 'existing-model');
            assert.equal(next.unrelated, true);
            assert.equal(vm.currentProvider, 'openai');
            assert.equal(fs.readFileSync(authPath, 'utf8'), auth);
        }
    });
});

test('Claude preset saves a preference without applying it or syncing the bridge', async () => {
    await withCodexMateServer(async ({ api, home }) => {
        assert.equal((await api('set-tool-config-permission', { target: 'claude', allowWrite: true })).success, true);
        const settingsPath = path.join(home, '.claude', 'settings.json');
        const settings = seedConfig(settingsPath, '{"env":{"ANTHROPIC_AUTH_TOKEN":"test-placeholder","ANTHROPIC_MODEL":"existing-model"},"unrelated":true}\n');
        const calls = [];
        const trackedApi = (action, params) => { calls.push(action); return api(action, params); };
        const pending = [];
        const vm = {
            ...createStartupClaudeMethods({ api: trackedApi }), ...createClaudeConfigMethods({ api: trackedApi }), ...presetContext,
            claudeConfigs: { active: { apiKey: 'test-placeholder', baseUrl: 'https://example.test', model: 'existing-model', targetApi: 'responses' } },
            currentClaudeConfig: 'active', claudeProviderPresetQuery: 'API.DEEPSEEK.COM',
            persistWebUiPreferences(preferences) { pending.push(trackedApi('set-web-ui-preferences', { preferences })); },
            refreshClaudeModelContext() {}
        };
        const presets = vm.matchingClaudeProviderPresets();
        assert.equal(presets.length, 1);
        vm.openClaudeProviderPreset(presets[0]);
        assert.equal(vm.newClaudeConfig.apiKey, '');
        vm.closeClaudeConfigModal();
        assert.deepEqual(calls, []);
        vm.openClaudeProviderPreset(presets[0]);
        vm.newClaudeConfig.apiKey = 'test-placeholder';
        await vm.addClaudeConfig();
        assert.equal((await Promise.all(pending))[0].success, true);
        assert.deepEqual(calls, ['set-web-ui-preferences']);
        const { preferences } = await api('get-web-ui-preferences');
        assert.equal(preferences.currentClaudeConfig, 'active');
        assert.equal(preferences.claudeConfigs.active.model, 'existing-model');
        assert.equal(preferences.claudeConfigs.DeepSeek.model, 'deepseek-flash');
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), settings);

        vm.openClaudeConfigModal();
        vm.newClaudeConfig = { name: 'manual', apiKey: 'test-placeholder', baseUrl: 'https://example.test/manual', model: 'manual-model', targetApi: 'responses' };
        await vm.addClaudeConfig();
        await Promise.all(pending);
        assert.equal(vm.currentClaudeConfig, 'manual');
        assert.equal(readJson(settingsPath).env.ANTHROPIC_MODEL, 'manual-model');
    });
});

test('Pi preset persists model metadata, supports manual fallback and keeps defaults and other fields', async () => {
    await withCodexMateServer(async ({ api, home }) => {
        assert.equal((await api('set-tool-config-permission', { target: 'pi', allowWrite: true })).success, true);
        const modelsPath = path.join(home, '.pi', 'agent', 'models.json');
        const settingsPath = path.join(home, '.pi', 'agent', 'settings.json');
        const baseline = { providers: { active: { custom: { field: true }, models: [{ id: 'existing-model' }] } }, unrelated: true };
        const models = seedConfig(modelsPath, JSON.stringify(baseline));
        const settings = seedConfig(settingsPath, '{"defaultProvider":"active","defaultModel":"existing-model","unrelated":true}\n');
        const vm = {
            ...createPiConfigMethods({ api: (action, params) => action === 'fetch-pi-remote-models'
                ? { error: 'mock discovery unavailable' } : api(action, params) }), ...presetContext,
            piProviders: baseline.providers
        };
        await vm.loadPiSettings();
        vm.startAddPiProvider();
        vm.selectPiProviderTemplate('openai');
        vm.closePiProviderEditor();
        assert.equal(fs.readFileSync(modelsPath, 'utf8'), models);

        vm.startAddPiProvider();
        vm.selectPiProviderTemplate('openai');
        await vm.fetchPiRemoteModels();
        assert.equal(vm.piRemoteModelError, 'mock discovery unavailable');
        const model = vm.editingPiProvider.form.models[0];
        vm.addPiRemoteModel('manual-model');
        await vm.savePiProvider();
        const persisted = readJson(modelsPath);
        const id = Object.keys(persisted.providers).find(name => name !== 'active');
        const provider = persisted.providers[id];
        assert.equal(provider.api, 'openai-responses');
        assert.deepEqual(provider.models[0], model);
        assert.deepEqual([model.contextWindow, model.maxTokens, model.reasoning, model.input], [400000, 128000, true, ['text', 'image']]);
        assert.equal(provider.models[1].id, 'manual-model');
        delete persisted.providers[id];
        assert.deepEqual(persisted, baseline);
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), settings);
        assert.equal(vm.piActiveModel, 'existing-model');

        vm.selectPiProviderTemplate('openai');
        const other = vm.editingPiProvider.form.models[0];
        vm.updatePiModelId(other, 'different-model');
        assert.equal(other.name, 'different-model');
        assert.equal(other.reasoning, false);
        assert.notEqual(other.maxTokens, 128000);
        assert.equal(model.id, 'gpt-5.4-mini');
    });
});

test('OpenCode preset can be discarded or saved as a native provider without updating selection or the library', async () => {
    await withCodexMateServer(async ({ api, home, xdg }) => {
        assert.equal((await api('set-tool-config-permission', { target: 'opencode', allowWrite: true })).success, true);
        const selected = await api('update-opencode-selection', {
            provider: 'openai', model: 'gpt-4.1', apiKey: 'test-placeholder', agent: 'build', applyToCoreAgents: true
        });
        assert.equal(selected.success, true, selected.error);
        const configPath = path.join(xdg, 'opencode', 'opencode.jsonc');
        const storePath = path.join(home, '.codexmate', 'opencode', 'providers.json');
        const original = fs.readFileSync(configPath, 'utf8');
        const store = fs.readFileSync(storePath, 'utf8');
        const vm = { ...createOpencodeConfigMethods({ api }), ...presetContext };
        await vm.loadOpencodeConfig();
        vm.insertOpencodeProviderPreset();
        assert.equal(fs.readFileSync(configPath, 'utf8'), original);
        await vm.loadOpencodeConfig();
        assert.equal(Object.hasOwn(JSON.parse(vm.opencodeContent).provider, 'deepseek-api'), false);
        vm.insertOpencodeProviderPreset();
        await vm.saveOpencodeConfig();
        const persisted = readJson(configPath);
        const provider = persisted.provider['deepseek-api'];
        assert.equal(provider.npm, '@ai-sdk/openai-compatible');
        assert.equal(provider.options.baseURL, 'https://api.deepseek.com/v1');
        delete persisted.provider['deepseek-api'];
        assert.deepEqual(persisted, JSON.parse(original));
        assert.equal(vm.opencodeProvider, 'openai');
        assert.equal(vm.opencodeModel, 'gpt-4.1');
        assert.equal(fs.readFileSync(storePath, 'utf8'), store);
    });
});
