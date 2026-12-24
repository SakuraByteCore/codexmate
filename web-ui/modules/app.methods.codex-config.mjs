import { runLatestOnlyQueue } from '../logic.mjs';
import { normalizeConfigTemplateDiffConfirmEnabled } from './config-template-confirm-pref.mjs';

function hasResponseError(response) {
    if (!response || typeof response !== 'object') {
        return false;
    }
    if (typeof response.error === 'string') {
        return response.error.trim().length > 0;
    }
    return response.error !== undefined && response.error !== null && response.error !== false;
}

function getResponseMessage(response, fallback) {
    if (!response || typeof response !== 'object') {
        return fallback;
    }
    for (const key of ['error', 'message', 'detail']) {
        const value = response[key];
        if (typeof value === 'string' && value.trim()) {
            return value.trim();
        }
    }
    return fallback;
}


function normalizeProviderName(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function providerIssueDetail(issues) {
    if (!Array.isArray(issues) || !issues.length) return '';
    return issues
        .map((issue) => issue && (issue.message || issue.code || ''))
        .filter(Boolean)
        .join('；');
}

function remoteProviderDetail(remote) {
    if (!remote || typeof remote !== 'object') return '';
    const parts = [];
    if (remote.endpoint) parts.push(remote.endpoint);
    if (remote.statusCode) parts.push(String(remote.statusCode));
    if (remote.message) parts.push(remote.message);
    return parts.join(' · ');
}

export function createCodexConfigMethods(options = {}) {
    const {
        api,
        defaultModelContextWindow = 190000,
        defaultModelAutoCompactTokenLimit = 185000,
    } = options;

    return {
        downloadTextFile(fileName, content, mimeType = 'text/markdown;charset=utf-8') {
            const BOM = '\uFEFF';
            const blob = new Blob([BOM + content], { type: mimeType });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            link.click();
            URL.revokeObjectURL(url);
        },

        async exportSession(session) {
            const key = this.getSessionExportKey(session);
            if (this.sessionExporting[key]) return;

            this.sessionExporting[key] = true;
            try {
                const res = await api('export-session', {
                    source: session.source,
                    sessionId: session.sessionId,
                    filePath: session.filePath,
                    maxMessages: 'all'
                });
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }

                const fileName = res.fileName || `${session.source || 'session'}-${session.sessionId || Date.now()}.md`;
                this.downloadTextFile(fileName, res.content || '');
                this.sessionExportNotice = res.truncated ? { key } : null;
                if (res.truncated) {
                    const maxLabel = res.maxMessages === 'all' ? 'all' : res.maxMessages;
                    this.showMessage(`会话导出完成（已截断：最多 ${maxLabel} 条消息）`, 'info');
                } else {
                    this.showMessage(this.t('toast.operation.success'), 'success');
                }
            } catch (e) {
                this.showMessage('导出失败', 'error');
            } finally {
                this.sessionExporting[key] = false;
            }
        },

        async quickSwitchProvider(name) {
            const target = String(name || '').trim();
            const visualTarget = String(this.providerSwitchDisplayTarget || '').trim();
            if (!target || target === visualTarget || target === this.pendingProviderSwitch) {
                return;
            }
            if (!this.providerSwitchInProgress && target === this.currentProvider) {
                return;
            }
            await this.switchProvider(target);
        },

        async waitForCodexApplyIdle(maxWaitMs = 20000) {
            const startedAt = Date.now();
            while (this.codexApplying) {
                if ((Date.now() - startedAt) > maxWaitMs) {
                    throw new Error('等待配置应用完成超时');
                }
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
        },

        async performProviderSwitch(name) {
            await this.waitForCodexApplyIdle();
            const previousProvider = this.currentProvider;
            const previousModel = this.currentModel;
            const previousModels = Array.isArray(this.models) ? [...this.models] : [];
            const previousModelsSource = this.modelsSource;
            const previousModelsWarning = this.codexModelsWarning;
            const previousModelsHasCurrent = this.modelsHasCurrent;
            const previousMemories = { ...this.currentModels };
            // 切走前把上一个 provider 的 model 落到内存字典，避免切回时显示抖动。
            if (previousProvider && typeof previousModel === 'string' && previousModel.trim() && previousModel !== '未设置') {
                if (!this.currentModels || typeof this.currentModels !== 'object') this.currentModels = {};
                this.currentModels[previousProvider] = previousModel.trim();
            }
            this.currentProvider = name;
            // 立即按字典预填，让 UI 不出现空白；远端 /models 后台异步补齐。
            const dictModel = typeof this.activeProviderModel === 'function'
                ? this.activeProviderModel(name)
                : '';
            if (dictModel) {
                this.currentModel = dictModel;
            }
            const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

            // 不要把“切换提供商”强绑定到 /models 成功与否：
            // 部分 OpenAI 兼容服务 /models 不可用或很慢，但用户仍希望一次点击即可完成切换。
            // 这里做“短等待 + 后台补齐”：
            // 1) 先启动 models 拉取（静默）
            // 2) 给一个很短的窗口等待它完成，以便能立即选到第一个模型
            // 3) 无论 models 是否成功，先应用 provider 切换
            // 4) 迟到的 models 只补充候选项，不替换已经应用或编辑的模型
            const modelsTask = this.loadModelsForProvider(name, { silentError: true })
                .catch(() => {});

            await Promise.race([modelsTask, delay(250)]);

            // 只在“字典中没有该 provider 记录”时才允许 remote 首项覆盖，否则尊重用户上次选择。
            if (!dictModel
                && this.modelsSource === 'remote'
                && this.models.length > 0
                && !this.models.includes(this.currentModel)) {
                this.currentModel = this.models[0];
                this.modelsHasCurrent = true;
            }

            // This operation belongs to Codex even if navigation changes while it runs.
            await this.waitForCodexApplyIdle();
            const result = await this.applyCodexConfigDirect({ silent: true });
            if (result && (result.canceled || result.error || result.success === false)) {
                this.currentProvider = previousProvider;
                this.currentModel = previousModel;
                this.currentModels = previousMemories;
                this.models = previousModels;
                this.modelsSource = previousModelsSource;
                this.codexModelsWarning = previousModelsWarning;
                this.modelsHasCurrent = previousModelsHasCurrent;
                this.codexModelsRequestSeq = (Number(this.codexModelsRequestSeq) || 0) + 1;
                this.codexModelsLoading = false;
                return result;
            }

            // Late model lists only complete options; never replace an applied or edited model.

            if (typeof this.loadLocalBridgeExcluded === 'function') {
                this.loadLocalBridgeExcluded();
            }
        },

        async switchProvider(name) {
            const target = String(name || '').trim();
            if (!target || target === 'local') {
                return;
            }
            if (target === String(this.providerSwitchDisplayTarget || '').trim()) {
                return;
            }
            this.providerSwitchDisplayTarget = target;
            if (this.providerSwitchInProgress) {
                this.pendingProviderSwitch = target;
                return;
            }
            this.providerSwitchInProgress = true;
            let lastError = '';
            try {
                this.pendingProviderSwitch = '';
                const result = await runLatestOnlyQueue(target, {
                    perform: async (queuedTarget) => {
                        this.providerSwitchDisplayTarget = queuedTarget;
                        await this.performProviderSwitch(queuedTarget);
                    },
                    consumePending: () => {
                        const queued = this.pendingProviderSwitch;
                        this.pendingProviderSwitch = '';
                        return queued;
                    }
                });
                if (result && typeof result.lastError === 'string') {
                    lastError = result.lastError;
                }
            } finally {
                this.providerSwitchInProgress = false;
                this.pendingProviderSwitch = '';
                this.providerSwitchDisplayTarget = '';
            }
            if (lastError) {
                this.showMessage(lastError, 'error');
            }
        },

        async onModelChange() {
            const name = String(this.currentProvider || '').trim();
            const model = typeof this.currentModel === 'string' ? this.currentModel.trim() : '';
            if (name && model) {
                if (!this.currentModels || typeof this.currentModels !== 'object') this.currentModels = {};
                this.currentModels[name] = model;
            }
            await this.applyCodexConfigDirect();
        },

        async onServiceTierChange() {
            await this.applyCodexConfigDirect({ silent: true });
        },

        async onReasoningEffortChange() {
            await this.applyCodexConfigDirect({ silent: true });
        },

        sanitizePositiveIntegerDraft(field) {
            if (!field || typeof this[field] === 'undefined') return;
            // 保留完整草稿，在 blur/保存时拒绝非法值，不把负数、小数或指数改成另一个整数。
            return this.normalizePositiveIntegerInput(this[field], field);
        },

        normalizePositiveIntegerInput(value, label, fallback = '') {
            const fallbackText = fallback === '' ? '' : String(fallback).trim();
            const raw = typeof value === 'string'
                ? value.trim()
                : String(value == null ? '' : value).trim();
            const text = raw || fallbackText;
            if (!text) {
                return { ok: true, value: null, text: '' };
            }
            if (!/^\d+$/.test(text)) {
                return { ok: false, error: `${label} 请输入正整数` };
            }
            const num = Number.parseInt(text, 10);
            if (!Number.isSafeInteger(num) || num <= 0) {
                return { ok: false, error: `${label} 请输入正整数` };
            }
            return { ok: true, value: num, text: String(num) };
        },

        async onModelContextWindowBlur() {
            this.editingCodexBudgetField = '';
            const normalized = this.normalizePositiveIntegerInput(
                this.modelContextWindowInput,
                'model_context_window',
                defaultModelContextWindow
            );
            if (!normalized.ok) {
                this.showMessage(normalized.error, 'error');
                return;
            }
            this.modelContextWindowInput = normalized.text;
            await this.applyCodexConfigDirect({
                silent: true,
                modelContextWindow: normalized.value
            });
        },

        async onModelAutoCompactTokenLimitBlur() {
            this.editingCodexBudgetField = '';
            const normalized = this.normalizePositiveIntegerInput(
                this.modelAutoCompactTokenLimitInput,
                'model_auto_compact_token_limit',
                defaultModelAutoCompactTokenLimit
            );
            if (!normalized.ok) {
                this.showMessage(normalized.error, 'error');
                return;
            }
            this.modelAutoCompactTokenLimitInput = normalized.text;
            await this.applyCodexConfigDirect({
                silent: true,
                modelAutoCompactTokenLimit: normalized.value
            });
        },

        async resetCodexContextBudgetDefaults() {
            this.modelContextWindowInput = String(defaultModelContextWindow);
            this.modelAutoCompactTokenLimitInput = String(defaultModelAutoCompactTokenLimit);
            await this.applyCodexConfigDirect({
                modelContextWindow: defaultModelContextWindow,
                modelAutoCompactTokenLimit: defaultModelAutoCompactTokenLimit
            });
        },

        async runHealthCheck(options = {}) {
            this.healthCheckLoading = true;
            this.healthCheckResult = null;
            this.healthCheckFailedProviderSelections = {};
            this.healthCheckBatchTotal = 0;
            this.healthCheckBatchDone = 0;
            this.healthCheckBatchFailed = 0;
            try {
                const silent = !!(options && options.silent);
                const forceRefresh = !!(options && options.forceRefresh);
                const useDoctor = !!(options && options.doctor);
                if (useDoctor) {
                    const res = await api('doctor', {
                        lang: this.lang,
                        remote: true,
                        range: this.sessionsUsageTimeRange,
                        targetApp: this.skillsTargetApp,
                        includeUsage: true,
                        includeTasks: true,
                        includeSkills: true,
                        includeInstall: true,
                        forceRefresh
                    });
                    if (hasResponseError(res)) {
                        this.healthCheckResult = null;
                        if (!silent) {
                            this.showMessage(getResponseMessage(res, this.t('toast.check.fail')), 'error');
                        }
                        return;
                    }
                    if (res && typeof res === 'object') {
                        this.healthCheckResult = res;
                        const report = res.report && typeof res.report === 'object' ? res.report : null;
                        const summary = report && report.summary && typeof report.summary === 'object' ? report.summary : null;
                        const total = summary && Number.isFinite(Number(summary.total))
                            ? Math.max(0, Math.floor(Number(summary.total)))
                            : (Array.isArray(res.issues) ? res.issues.length : 0);
                        const errors = summary && Number.isFinite(Number(summary.error)) ? Math.max(0, Math.floor(Number(summary.error))) : 0;
                        const warns = summary && Number.isFinite(Number(summary.warn)) ? Math.max(0, Math.floor(Number(summary.warn))) : 0;
                        this.healthCheckBatchTotal = total;
                        this.healthCheckBatchDone = total;
                        this.healthCheckBatchFailed = errors + warns;
                        if (!silent && res.ok) {
                            this.showMessage(this.t('toast.check.success'), 'success');
                        }
                        return;
                    }
                    this.healthCheckResult = null;
                    if (!silent) {
                        this.showMessage(this.t('toast.check.fail'), 'error');
                    }
                    return;
                }

                if (this.configMode === 'claude') {
                    const configs = this.claudeConfigs || {};
                    const currentName = typeof this.currentClaudeConfig === 'string' && configs[this.currentClaudeConfig]
                        ? this.currentClaudeConfig
                        : Object.keys(configs)[0];
                    const entries = currentName && configs[currentName]
                        ? [[currentName, configs[currentName]]]
                        : [];
                    this.healthCheckBatchTotal = entries.length;

                    const speedTasks = entries.map(([name, config]) => this.runClaudeSpeedTest(name, config)
                        .then((result) => {
                            if (!result || result.ok !== true) {
                                this.healthCheckBatchFailed += 1;
                            }
                            return { name, result };
                        })
                        .catch((err) => {
                            this.healthCheckBatchFailed += 1;
                            return {
                                name,
                                result: { ok: false, error: err && err.message ? err.message : 'Speed test failed' }
                            };
                        })
                        .finally(() => {
                            this.healthCheckBatchDone += 1;
                        })
                    );

                    const pairs = await Promise.all(speedTasks);
                    const results = {};
                    const issues = [];
                    for (const pair of pairs) {
                        results[pair.name] = pair.result || null;
                        if (typeof this.buildSpeedTestIssue === 'function') {
                            const issue = this.buildSpeedTestIssue(pair.name, pair.result);
                            if (issue) issues.push(issue);
                        }
                    }
                    const ok = issues.length === 0 && this.healthCheckBatchFailed === 0;
                    this.healthCheckResult = {
                        ok,
                        issues,
                        remote: {
                            type: 'speed-test',
                            speedTests: results
                        }
                    };
                    if (!silent) {
                        this.showHealthCheckModal = true;
                    }
                    if (ok && !silent) {
                        this.showMessage(this.t('toast.check.success'), 'success');
                    }
                    return;
                }

                const [configRes, providersRes] = await Promise.all([
                    api('config-health-check', { remote: true }),
                    api('providers-health', { remote: false })
                ]);
                if (providersRes && typeof providersRes === 'object' && !hasResponseError(providersRes)) {
                    this.providersHealthResult = providersRes;
                }
                if (hasResponseError(configRes)) {
                    this.healthCheckResult = null;
                    if (!silent) {
                        this.showMessage(getResponseMessage(configRes, this.t('toast.check.fail')), 'error');
                    }
                } else if (configRes && typeof configRes === 'object') {
                    const issues = Array.isArray(configRes.issues) ? [...configRes.issues] : [];
                    const ok = typeof configRes.ok === 'boolean' ? configRes.ok : issues.length === 0;
                    this.healthCheckResult = {
                        ...configRes,
                        ok,
                        issues,
                        remote: configRes.remote || null
                    };
                    this.healthCheckBatchTotal = 1;
                    this.healthCheckBatchDone = 1;
                    this.healthCheckBatchFailed = ok ? 0 : 1;
                    if (!silent) {
                        this.showHealthCheckModal = true;
                    }
                    if (!silent) {
                        this.showMessage(this.t(ok ? 'toast.check.success' : 'toast.check.fail'), ok ? 'success' : 'error');
                    }
                } else {
                    this.healthCheckResult = null;
                    if (!silent) {
                        this.showMessage(this.t('toast.check.fail'), 'error');
                    }
                }
            } catch (e) {
                this.healthCheckResult = null;
                if (!(options && options.silent)) {
                    this.showMessage(this.t('toast.check.fail'), 'error');
                }
            } finally {
                this.healthCheckBatchTotal = this.healthCheckBatchTotal || 0;
                this.healthCheckBatchDone = Math.min(this.healthCheckBatchDone || 0, this.healthCheckBatchTotal || 0);
                this.healthCheckLoading = false;
            }
        },

        getHealthCheckFailedProviderItems() {
            const result = this.healthCheckResult && typeof this.healthCheckResult === 'object'
                ? this.healthCheckResult
                : null;
            if (!result) return [];
            const remote = result.remote && typeof result.remote === 'object' ? result.remote : null;
            const items = new Map();
            const currentMode = this.configMode === 'claude' ? 'claude' : 'codex';
            const pushItem = (name, detail, status = 'red', mode = currentMode) => {
                const providerName = normalizeProviderName(name);
                if (!providerName) return;
                const key = `${mode}:${providerName}`;
                const provider = (this.providersList || []).find((item) => item && item.name === providerName) || providerName;
                const baseDeletable = mode === 'claude'
                    ? !!(this.claudeConfigs && this.claudeConfigs[providerName])
                    : (typeof this.shouldShowProviderDelete === 'function' ? this.shouldShowProviderDelete(provider) : true);
                const writeAllowed = typeof this.isToolConfigWriteAllowed === 'function'
                    ? this.isToolConfigWriteAllowed(mode)
                    : true;
                const deletable = baseDeletable && writeAllowed;
                const blockedReason = !baseDeletable ? 'reserved' : (!writeAllowed ? 'readonly' : '');
                const previous = items.get(key) || {};
                items.set(key, {
                    key,
                    mode,
                    name: providerName,
                    status: previous.status || status || 'red',
                    detail: detail || previous.detail || '',
                    deletable,
                    blockedReason: previous.blockedReason || blockedReason,
                    selected: !!(this.healthCheckFailedProviderSelections && this.healthCheckFailedProviderSelections[key])
                });
            };

            if (remote && remote.type === 'providers-health' && Array.isArray(remote.providers)) {
                for (const provider of remote.providers) {
                    if (!provider || provider.status === 'green') continue;
                    pushItem(provider.provider, providerIssueDetail(provider.issues) || remoteProviderDetail(provider.remote), provider.status || 'red', 'codex');
                }
            }

            if (remote && remote.type === 'remote-health-check' && (result.ok === false || remote.ok === false)) {
                pushItem(remote.provider, remoteProviderDetail(remote), 'red', 'codex');
            }

            if (remote && remote.speedTests && typeof remote.speedTests === 'object') {
                for (const [name, speedResult] of Object.entries(remote.speedTests)) {
                    if (speedResult && speedResult.ok === true) continue;
                    pushItem(name, speedResult && speedResult.error ? speedResult.error : this.t('config.health.fail'), 'red', this.configMode === 'claude' ? 'claude' : 'codex');
                }
            }

            if (Array.isArray(result.issues)) {
                for (const issue of result.issues) {
                    if (!issue || typeof issue !== 'object') continue;
                    const name = normalizeProviderName(issue.provider || issue.providerName || issue.name);
                    if (name) pushItem(name, issue.message || issue.code || '', 'red', currentMode);
                }
            }

            return Array.from(items.values());
        },

        getSelectableHealthCheckFailedProviderItems() {
            return this.getHealthCheckFailedProviderItems().filter((item) => item.deletable);
        },

        hasHealthCheckFailedProviderSelection() {
            return this.getSelectableHealthCheckFailedProviderItems().some((item) => item.selected);
        },

        areAllHealthCheckFailedProvidersSelected() {
            const selectable = this.getSelectableHealthCheckFailedProviderItems();
            return selectable.length > 0 && selectable.every((item) => item.selected);
        },

        setAllHealthCheckFailedProviderSelections(checked) {
            const selectable = this.getSelectableHealthCheckFailedProviderItems();
            const next = { ...(this.healthCheckFailedProviderSelections || {}) };
            for (const item of selectable) {
                next[item.key] = !!checked;
            }
            this.healthCheckFailedProviderSelections = next;
        },

        toggleHealthCheckFailedProviderSelection(item, checked) {
            if (!item || !item.key || !item.deletable) return;
            this.healthCheckFailedProviderSelections = {
                ...(this.healthCheckFailedProviderSelections || {}),
                [item.key]: !!checked
            };
        },

        async deleteSelectedHealthCheckFailedProviders() {
            const selectedItems = this.getHealthCheckFailedProviderItems()
                .filter((item) => item.selected && item.deletable);
            if (!selectedItems.length) {
                this.showMessage(this.t('toast.health.noFailedProviderSelection'), 'info');
                return;
            }
            this.healthCheckFailedProviderDeleting = true;
            const deleted = [];
            try {
                const claudeItems = selectedItems.filter((item) => item.mode === 'claude');
                const codexItems = selectedItems.filter((item) => item.mode !== 'claude');

                if (claudeItems.length) {
                    const configs = this.claudeConfigs && typeof this.claudeConfigs === 'object' ? this.claudeConfigs : {};
                    const names = claudeItems.map((item) => item.name).filter((name) => configs[name]);
                    if (names.length) {
                        const deletedCurrentClaude = names.includes(this.currentClaudeConfig);
                        const remainingNames = Object.keys(configs).filter((name) => !names.includes(name));
                        if (remainingNames.length === 0) {
                            throw new Error(this.t('toast.claude.keepOne'));
                        }
                        for (const name of names) {
                            const config = configs[name];
                            if (config && (config.providerCacheRef || config.source === 'provider-cache')) {
                                if (typeof this.deleteClaudeProviderCacheRef === 'function') {
                                    const ok = await this.deleteClaudeProviderCacheRef(config);
                                    if (!ok) throw new Error(this.t('toast.delete.fail'));
                                } else {
                                    const cacheName = typeof config.providerCacheRef === 'string' && config.providerCacheRef.trim()
                                        ? config.providerCacheRef.trim()
                                        : name;
                                    const res = await api('delete-provider-cache-record', { name: cacheName, group: 'claude' });
                                    if (res && res.error) throw new Error(res.error);
                                }
                            }
                            if (typeof this.rememberDeletedClaudeSettingsImport === 'function') {
                                this.rememberDeletedClaudeSettingsImport(config);
                            }
                            delete configs[name];
                            deleted.push(name);
                        }
                        if (deletedCurrentClaude) {
                            this.currentClaudeConfig = typeof this.selectClaudeFallbackConfigName === 'function'
                                ? this.selectClaudeFallbackConfigName(names)
                                : remainingNames[0];
                        }
                        if (typeof this.saveClaudeConfigs === 'function') {
                            this.saveClaudeConfigs();
                        }
                        if (deletedCurrentClaude && typeof this.applyCurrentClaudeConfigSilently === 'function') {
                            await this.applyCurrentClaudeConfigSilently();
                        } else if (typeof this.refreshClaudeModelContext === 'function') {
                            this.refreshClaudeModelContext();
                        }
                    }
                }

                for (const item of codexItems) {
                    const res = await api('delete-provider', { name: item.name });
                    if (res && res.canceled) return;
                    if (res && res.error) {
                        throw new Error(res.error);
                    }
                    this.providersList = (this.providersList || []).filter((provider) => provider && provider.name !== item.name);
                    if (this.currentModels && this.currentModels[item.name]) {
                        delete this.currentModels[item.name];
                    }
                    if (res && res.switched && res.provider) {
                        this.currentProvider = res.provider;
                        if (res.model) this.currentModel = res.model;
                        this.providersList = (this.providersList || []).map((provider) => ({
                            ...provider,
                            current: provider.name === res.provider
                        }));
                    }
                    deleted.push(item.name);
                }
                const deletedSet = new Set(deleted);
                this.healthCheckFailedProviderSelections = {};
                const result = this.healthCheckResult;
                const remote = result && result.remote;
                const remainingIssues = Array.isArray(result && result.issues)
                    ? result.issues.filter((issue) => {
                        const name = normalizeProviderName(issue && (issue.provider || issue.providerName || issue.name));
                        return !name || !deletedSet.has(name);
                    })
                    : [];
                if (result && typeof result === 'object') {
                    if (remote && remote.type === 'providers-health' && Array.isArray(remote.providers)) {
                        const providers = remote.providers.filter((provider) => !deletedSet.has(provider && provider.provider));
                        const summary = {
                            total: providers.length,
                            green: providers.filter((p) => p && p.status === 'green').length,
                            yellow: providers.filter((p) => p && p.status === 'yellow').length,
                            red: providers.filter((p) => p && p.status === 'red').length
                        };
                        this.healthCheckResult = {
                            ...result,
                            ok: remainingIssues.length === 0 && summary.yellow === 0 && summary.red === 0,
                            remote: {
                                ...remote,
                                providers,
                                summary
                            },
                            issues: remainingIssues
                        };
                        this.healthCheckBatchTotal = summary.total;
                        this.healthCheckBatchDone = summary.total;
                        this.healthCheckBatchFailed = summary.yellow + summary.red;
                    } else if (remote && remote.type === 'speed-test' && remote.speedTests && typeof remote.speedTests === 'object') {
                        const speedTests = Object.fromEntries(
                            Object.entries(remote.speedTests).filter(([name]) => !deletedSet.has(normalizeProviderName(name)))
                        );
                        const total = Object.keys(speedTests).length;
                        const failed = Object.values(speedTests).filter((entry) => !entry || entry.ok !== true).length;
                        this.healthCheckResult = {
                            ...result,
                            ok: remainingIssues.length === 0 && failed === 0,
                            remote: {
                                ...remote,
                                speedTests
                            },
                            issues: remainingIssues
                        };
                        this.healthCheckBatchTotal = total;
                        this.healthCheckBatchDone = total;
                        this.healthCheckBatchFailed = failed;
                    } else {
                        const removedRemote = remote && remote.type === 'remote-health-check' && deletedSet.has(remote.provider);
                        this.healthCheckResult = {
                            ...result,
                            ok: remainingIssues.length === 0,
                            remote: removedRemote ? null : remote,
                            issues: remainingIssues
                        };
                    }
                }
                this.showMessage(this.t('toast.health.deleteFailedProvidersDone', { count: deleted.length }), 'success');
                this.showHealthCheckModal = false;
            } catch (e) {
                this.showMessage(e && e.message ? e.message : this.t('toast.delete.fail'), 'error');
            } finally {
                this.healthCheckFailedProviderDeleting = false;
            }
        },

        async runProvidersHealthCheck(options = {}) {
            this.providersHealthLoading = true;
            try {
                const res = await api('providers-health', {
                    remote: options.remote !== false
                });
                if (res && typeof res === 'object' && !res.error) {
                    this.providersHealthResult = res;
                } else {
                    this.providersHealthResult = null;
                }
            } catch (e) {
                this.providersHealthResult = null;
            } finally {
                this.providersHealthLoading = false;
            }
        },

        escapeTomlString(value) {
            return String(value || '')
                .replace(/\\/g, '\\\\')
                .replace(/"/g, '\\"');
        },

        async openConfigTemplateEditor(options = {}) {
            this.resetConfigTemplateDiffState();
            const modelContextWindow = this.normalizePositiveIntegerInput(
                this.modelContextWindowInput,
                'model_context_window',
                defaultModelContextWindow
            );
            if (!modelContextWindow.ok) {
                this.showMessage(modelContextWindow.error, 'error');
                return;
            }
            const modelAutoCompactTokenLimit = this.normalizePositiveIntegerInput(
                this.modelAutoCompactTokenLimitInput,
                'model_auto_compact_token_limit',
                defaultModelAutoCompactTokenLimit
            );
            if (!modelAutoCompactTokenLimit.ok) {
                this.showMessage(modelAutoCompactTokenLimit.error, 'error');
                return;
            }
            try {
                const res = await api('get-config-template', {
                    provider: this.currentProvider,
                    model: this.currentModel,
                    serviceTier: this.serviceTier,
                    reasoningEffort: this.modelReasoningEffort,
                    modelContextWindow: modelContextWindow.value,
                    modelAutoCompactTokenLimit: modelAutoCompactTokenLimit.value
                });
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }
                let template = res.template || '';
                const appendHint = typeof options.appendHint === 'string' ? options.appendHint.trim() : '';
                const appendBlock = typeof options.appendBlock === 'string' ? options.appendBlock.trim() : '';
                if (appendHint) {
                    template = `${template.trimEnd()}\n\n# -------------------------------\n# ${appendHint}\n# -------------------------------\n`;
                }
                if (appendBlock) {
                    template = `${template.trimEnd()}\n\n${appendBlock}\n`;
                }
                this.configTemplateContent = template;
                this.configTemplateOriginalContent = template;
                this.configTemplateContext = 'codex';
                this.showConfigTemplateModal = true;
            } catch (e) {
                this.showMessage(this.t('toast.template.loadFail'), 'error');
            }
        },

        hasPendingCodexDraft() {
            if (this.codexApplying || this.providerSwitchInProgress || this._pendingCodexApplyOptions
                || this.configChangeBusy || this.configChangeApplying || this.configChangePreview) return true;
            if (this.showConfigTemplateModal && this.configTemplateContext === 'codex'
                && (this.configTemplateApplying || this.configTemplateDiffLoading || this.configTemplateDiffVisible
                    || this.configTemplateContent !== this.configTemplateOriginalContent)) return true;
            return !!this.codexCommittedSelection && Object.entries(this.codexCommittedSelection)
                .some(([key, value]) => String(this[key] == null ? '' : this[key]) !== String(value == null ? '' : value));
        },

        async applyCodexConfigDirect(options = {}) {
            options = {
                provider: this.currentProvider, model: this.currentModel,
                serviceTier: this.serviceTier, reasoningEffort: this.modelReasoningEffort,
                modelContextWindow: this.modelContextWindowInput,
                modelAutoCompactTokenLimit: this.modelAutoCompactTokenLimitInput,
                ...options
            };
            const provider = String(options.provider || '').trim();
            const model = String(options.model || '').trim();
            if (!provider || !model) {
                const error = '请选择提供商和模型';
                this.showMessage(error, 'error');
                return { success: false, error };
            }
            const modelContextWindow = this.normalizePositiveIntegerInput(
                options.modelContextWindow !== undefined ? options.modelContextWindow : this.modelContextWindowInput,
                'model_context_window', defaultModelContextWindow
            );
            const modelAutoCompactTokenLimit = this.normalizePositiveIntegerInput(
                options.modelAutoCompactTokenLimit !== undefined ? options.modelAutoCompactTokenLimit : this.modelAutoCompactTokenLimitInput,
                'model_auto_compact_token_limit', defaultModelAutoCompactTokenLimit
            );
            if (!modelContextWindow.ok || !modelAutoCompactTokenLimit.ok) {
                const error = modelContextWindow.error || modelAutoCompactTokenLimit.error;
                this.showMessage(error, 'error');
                return { success: false, error };
            }
            this.modelContextWindowInput = modelContextWindow.text;
            this.modelAutoCompactTokenLimitInput = modelAutoCompactTokenLimit.text;
            const appliedKey = `${provider}|${model}|${options.serviceTier || ''}|${options.reasoningEffort || ''}|${modelContextWindow.value}|${modelAutoCompactTokenLimit.value}`;
            if (this.codexApplying) {
                this._pendingCodexApplyOptions = this._activeCodexApplyKey === appliedKey ? null
                    : { ...(this._pendingCodexApplyOptions || {}), ...options };
                return;
            }
            const committed = this.codexCommittedSelection;
            const committedKey = committed && [committed.currentProvider, committed.currentModel, committed.serviceTier || '',
                committed.modelReasoningEffort || '', committed.modelContextWindowInput, committed.modelAutoCompactTokenLimitInput].join('|');
            if (committedKey === appliedKey) return { success: true, refreshed: true, unchanged: true };
            this._activeCodexApplyKey = appliedKey;
            this.codexApplying = true;
            try {
                const template = await api('get-config-template', {
                    provider, model, serviceTier: options.serviceTier, reasoningEffort: options.reasoningEffort,
                    modelContextWindow: modelContextWindow.value, modelAutoCompactTokenLimit: modelAutoCompactTokenLimit.value
                });
                if (hasResponseError(template)) {
                    this.showMessage(getResponseMessage(template, '获取模板失败'), 'error');
                    return { ...template, success: false };
                }
                const result = await api('apply-config-template', { template: template.template });
                if (result && result.canceled) return result;
                if (hasResponseError(result) || result.success === false) {
                    this.showMessage(getResponseMessage(result, '应用模板失败'), 'error');
                    return { ...result, success: false };
                }
                const shouldNotify = options.silent !== true && this._lastAppliedCodexKey !== appliedKey;
                this._lastAppliedCodexKey = appliedKey;
                let refreshed = false;
                try {
                    refreshed = await this.loadAll(options.silent === true ? { preserveLoading: true } : {}) === true;
                } catch (_) {}
                if (!refreshed) {
                    this.showMessage('配置已应用，但界面刷新失败，请手动刷新', 'error');
                } else if (shouldNotify) {
                    this.showMessage('配置已应用', 'success');
                }
                return { ...result, success: true, refreshed, refreshFailed: !refreshed };
            } catch (_) {
                const error = '应用失败';
                this.showMessage(error, 'error');
                return { success: false, error };
            } finally {
                this.codexApplying = false;
                this._activeCodexApplyKey = '';
                const pending = this._pendingCodexApplyOptions;
                this._pendingCodexApplyOptions = null;
                if (pending) await this.applyCodexConfigDirect(pending);
            }
        },

        closeConfigTemplateModal(options = {}) {
            const force = !!options.force;
            if (!force && (this.configTemplateApplying || this.configTemplateDiffLoading)) {
                return;
            }
            this.showConfigTemplateModal = false;
            this.configTemplateContent = '';
            this.configTemplateOriginalContent = '';
            this.resetConfigTemplateDiffState();
        },

        resetConfigTemplateDiffState() {
            this.configTemplateDiffVisible = false;
            this.configTemplateDiffLoading = false;
            this.configTemplateDiffError = '';
            this.configTemplateDiffLines = [];
            this.configTemplateDiffStats = { added: 0, removed: 0, unchanged: 0 };
            this.configTemplateDiffHasChangesValue = false;
            this.configTemplateDiffFingerprint = '';
            this._configTemplateDiffPreviewRequestToken = null;
        },

        onConfigTemplateContentInput() {
            if (this.configTemplateDiffVisible || (this.configTemplateDiffLines && this.configTemplateDiffLines.length)) {
                this.resetConfigTemplateDiffState();
            }
        },

        async pasteConfigTemplateContent() {
            if (this.configTemplateApplying || this.configTemplateDiffLoading || this.configTemplateDiffVisible) {
                return;
            }
            let text = '';
            try {
                text = await navigator.clipboard.readText();
            } catch (_) {
                this.showMessage('无法读取剪贴板', 'error');
                return;
            }
            if (typeof text !== 'string' || !text) {
                this.showMessage('剪贴板为空', 'info');
                return;
            }
            this.configTemplateContent = text;
            this.onConfigTemplateContentInput();
            this.showMessage('已粘贴', 'success');
        },

        buildConfigTemplateDiffFingerprint() {
            const content = typeof this.configTemplateContent === 'string' ? this.configTemplateContent : '';
            return `${content.length}::${content}`;
        },

        hasConfigTemplateDiffChanges() {
            if (this.configTemplateDiffHasChangesValue !== undefined && this.configTemplateDiffHasChangesValue !== null) {
                return !!this.configTemplateDiffHasChangesValue;
            }
            const stats = this.configTemplateDiffStats && typeof this.configTemplateDiffStats === 'object'
                ? this.configTemplateDiffStats
                : {};
            const added = Number(stats.added || 0);
            const removed = Number(stats.removed || 0);
            return added > 0 || removed > 0;
        },

        async prepareConfigTemplateDiff() {
            const requestFingerprint = this.buildConfigTemplateDiffFingerprint();
            const requestToken = Symbol('config-template-diff-preview');
            this._configTemplateDiffPreviewRequestToken = requestToken;
            this.configTemplateDiffVisible = true;
            this.configTemplateDiffLoading = true;
            this.configTemplateDiffError = '';
            this.configTemplateDiffLines = [];
            this.configTemplateDiffStats = { added: 0, removed: 0, unchanged: 0 };
            this.configTemplateDiffHasChangesValue = false;
            try {
                const shouldApply = () => (
                    this.configTemplateDiffVisible
                    && this._configTemplateDiffPreviewRequestToken === requestToken
                    && this.buildConfigTemplateDiffFingerprint() === requestFingerprint
                );
                const res = this.configTemplateContext === 'claude'
                    ? await api('preview-claude-settings-diff', {
                        content: this.configTemplateContent
                    })
                    : await api('preview-config-template-diff', {
                        template: this.configTemplateContent
                    });
                if (!shouldApply()) {
                    return;
                }
                if (res.error) {
                    this.configTemplateDiffError = res.error;
                    return;
                }
                const diff = res.diff && typeof res.diff === 'object' ? res.diff : {};
                const lines = Array.isArray(diff.lines) ? diff.lines : [];
                this.configTemplateDiffLines = lines.filter(line => line && line.type);
                const stats = diff.stats && typeof diff.stats === 'object' ? diff.stats : null;
                if (stats) {
                    this.configTemplateDiffStats = {
                        added: Number(stats.added || 0),
                        removed: Number(stats.removed || 0),
                        unchanged: Number(stats.unchanged || 0)
                    };
                } else {
                    const nextStats = { added: 0, removed: 0, unchanged: 0 };
                    for (const line of this.configTemplateDiffLines) {
                        if (line && line.type === 'add') nextStats.added += 1;
                        else if (line && line.type === 'del') nextStats.removed += 1;
                        else nextStats.unchanged += 1;
                    }
                    this.configTemplateDiffStats = nextStats;
                }
                this.configTemplateDiffHasChangesValue = !!diff.hasChanges;
                this.configTemplateDiffFingerprint = requestFingerprint;
            } catch (_) {
                if (this._configTemplateDiffPreviewRequestToken === requestToken) {
                    this.configTemplateDiffError = '生成差异失败';
                }
            } finally {
                if (this._configTemplateDiffPreviewRequestToken === requestToken) {
                    this.configTemplateDiffLoading = false;
                }
            }
        },

        async applyConfigTemplate() {
            if (this.configTemplateApplying) {
                return;
            }
            if (!this.configTemplateContent || !this.configTemplateContent.trim()) {
                this.showMessage(this.t('toast.template.empty'), 'error');
                return;
            }

            // Default to two-step confirmation when the setting is unset.
            // (The normalize helper lives in session-actions; keep a safe fallback here.)
            const shouldUseTwoStepConfirm = normalizeConfigTemplateDiffConfirmEnabled(this.configTemplateDiffConfirmEnabled);

            const performApply = async () => {
                this.configTemplateApplying = true;
                try {
                    let res;
                    if (this.configTemplateContext === 'claude') {
                        res = await api('apply-claude-settings-raw', {
                            content: this.configTemplateContent
                        });
                        if (res && res.canceled) return;
                    } else {
                        res = await api('apply-config-template', {
                            template: this.configTemplateContent
                        });
                        if (res && res.canceled) return;
                    }
                    if (res.error) {
                        this.showMessage(res.error, 'error');
                        return;
                    }
                    this.closeConfigTemplateModal({ force: true });
                    let refreshed = false;
                    try { refreshed = await this.loadAll() === true; } catch (_) {}
                    this.showMessage(this.t(refreshed ? 'toast.template.applied' : 'toast.template.appliedButRefreshFail'), refreshed ? 'success' : 'error');
                    return { ...res, success: true, refreshed, refreshFailed: !refreshed };
                } catch (e) {
                    this.showMessage(this.t('toast.template.applyFail'), 'error');
                } finally {
                    this.configTemplateApplying = false;
                }
            };

            if (this._configChangeApiHandler) {
                return performApply();
            }

            // One-step mode: apply immediately unless user explicitly entered the diff preview state.
            if (!shouldUseTwoStepConfirm && !this.configTemplateDiffVisible) {
                return performApply();
            }

            if (!this.configTemplateDiffVisible) {
                await this.prepareConfigTemplateDiff();
                return;
            }
            if (this.configTemplateDiffLoading) {
                return;
            }
            if (this.configTemplateDiffError) {
                this.showMessage(this.configTemplateDiffError, 'error');
                return;
            }
            const fingerprint = this.buildConfigTemplateDiffFingerprint();
            if (this.configTemplateDiffFingerprint !== fingerprint) {
                await this.prepareConfigTemplateDiff();
                return;
            }
            if (!this.hasConfigTemplateDiffChanges()) {
                this.showMessage('未检测到改动', 'info');
                return;
            }

            return performApply();
        }
    };
}
