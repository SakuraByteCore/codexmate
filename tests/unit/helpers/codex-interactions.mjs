import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createCodexConfigMethods } from '../../../web-ui/modules/app.methods.codex-config.mjs';
import { createStartupClaudeMethods } from '../../../web-ui/modules/app.methods.startup-claude.mjs';
import { createDashboardComputed } from '../../../web-ui/modules/app.computed.dashboard.mjs';
import { createProvidersMethods } from '../../../web-ui/modules/app.methods.providers.mjs';

const require = createRequire(import.meta.url);
export const toml = require('@iarna/toml');
export const cliUtils = require('../../../lib/cli-utils');
export const cliSource = fs.readFileSync(new URL('../../../cli.js', import.meta.url), 'utf8');

export function cliFunctions(names, bindings = {}) {
    if (names.some(name => ['normalizeTopLevelConfigWithTemplate', 'applyServiceTierToTemplate', 'applyReasoningEffortToTemplate', 'applyPositiveIntegerConfigToTemplate'].includes(name))) {
        names = [...new Set(['replaceTopLevelConfigField', ...names])];
    }
    const blocks = names.map(name => {
        const match = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(cliSource);
        if (!match) throw new Error(`Missing CLI function: ${name}`);
        const tail = cliSource.slice(match.index);
        const next = /\n(?:async )?function \w+\(/.exec(tail);
        return next ? tail.slice(0, next.index) : tail;
    });
    return Function(...Object.keys(bindings), `${blocks.join('\n')}\nreturn { ${names.join(', ')} };`)(...Object.values(bindings));
}

export function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

export function codexContext(api = async () => ({ success: true })) {
    const computed = createDashboardComputed();
    return {
        currentProvider: 'alpha', currentModel: 'alpha-model', currentModels: { alpha: 'alpha-model', beta: 'beta-model', gamma: 'gamma-model' },
        providersList: [{ name: 'alpha', url: 'https://alpha.test/v1' }, { name: 'beta', url: 'https://beta.test/v1' }],
        models: ['alpha-model'], modelsSource: 'remote', modelsHasCurrent: true,
        serviceTier: 'fast', modelReasoningEffort: 'high', modelContextWindowInput: '190000', modelAutoCompactTokenLimitInput: '185000', editingCodexBudgetField: '',
        configMode: 'codex', codexApplying: false, providerSwitchInProgress: false, pendingProviderSwitch: '', providerSwitchDisplayTarget: '',
        messages: [], t: key => key, showMessage(text, type) { this.messages.push({ text, type }); },
        loadAll: async () => true, loadModelsForProvider: async () => {},
        activeProviderModel(name) { return computed.activeProviderModel.call(this)(name); },
        ...createCodexConfigMethods({ api })
    };
}

export function startupContext(status) {
    return {
        ...createStartupClaudeMethods({ api: async action => action === 'status' ? status : action === 'list' ? { providers: [] } : {} }),
        normalizePositiveIntegerInput: () => ({ ok: true, text: '1' }),
        loadModelsForProvider: async () => {}, loadCodexAuthProfiles: async () => {}, maybeShowStarPrompt() {}, showMessage() {}
    };
}

export function providerContext(api) {
    return {
        providersList: [{ name: 'alpha', url: 'https://alpha.test/v1', key: 'MASKED', hasKey: true }],
        localBridgeExcluded: [], messages: [], t: key => key,
        showMessage(text, type) { this.messages.push({ text, type }); },
        ...createProvidersMethods({ api })
    };
}
