import { nextCodexProviderName } from './provider-default-names.mjs';

const PROVIDER_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
const RESERVED_PROXY_PROVIDER_NAME = 'codexmate-proxy';
const RESERVED_LOCAL_PROVIDER_NAME = 'local';

function normalizeText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeProviderUrl(value) {
    return normalizeText(value).replace(/\/+$/g, '');
}

function isValidHttpUrl(value) {
    if (!value) return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (_) {
        return false;
    }
}

function isReservedProviderCreationNameInput(name) {
    const normalized = normalizeText(name).toLowerCase();
    return normalized === RESERVED_PROXY_PROVIDER_NAME || normalized === RESERVED_LOCAL_PROVIDER_NAME;
}

function isValidProviderNameInputValue(name) {
    return PROVIDER_NAME_PATTERN.test(normalizeText(name));
}

function isValidProviderUrlInputValue(url) {
    return isValidHttpUrl(normalizeProviderUrl(url));
}

function findProviderByName(list, name) {
    const target = normalizeText(name);
    if (!target) return null;
    return (Array.isArray(list) ? list : []).find((item) => item && normalizeText(item.name) === target) || null;
}

function normalizeProviderDraftState(target) {
    if (!target || typeof target !== 'object') return;
    if (typeof target.name === 'string') {
        target.name = target.name.trim();
    }
    if (typeof target.url === 'string') {
        target.url = normalizeProviderUrl(target.url);
    }
    if (typeof target.model === 'string') {
        target.model = target.model.trim();
    }
    if (typeof target.key === 'string') {
        target.key = target.key.trim();
    }
}

function maskKeyLocal(key) {
    if (!key) return '';
    if (key.length <= 8) return '****';
    return key.substring(0, 4) + '...' + key.substring(key.length - 4);
}

function maskKeyForEdit(key) {
    if (!key) return '';
    if (key.length <= 12) return key.substring(0, 4) + '...' + key.substring(key.length - 4);
    return key.substring(0, 8) + '...' + key.substring(key.length - 4);
}

function getProviderValidationForContext(vm, mode = 'add') {
    const draft = mode === 'edit' ? vm.editingProvider : vm.newProvider;
    const editingName = mode === 'edit' ? normalizeText(draft && draft.name) : '';
    const name = normalizeText(draft && draft.name);
    const url = normalizeProviderUrl(draft && draft.url);
    const model = normalizeText(draft && draft.model);
    const key = normalizeText(draft && draft.key);
    const useTransform = !!(draft && draft.useTransform);
    const errors = {
        name: '',
        url: '',
        key: '',
        model: '',
    };

    if (mode === 'add') {
        if (!name) {
            errors.name = '名称不能为空';
        } else if (!isValidProviderNameInputValue(name)) {
            errors.name = '名称仅支持字母/数字/_-';
        } else if (isReservedProviderCreationNameInput(name)) {
            errors.name = 'codexmate-proxy 为保留名称，不可手动添加';
        } else if (findProviderByName(vm.providersList, name)) {
            errors.name = '名称已存在';
        }
    } else if (!editingName) {
        errors.name = '提供商名称不能为空';
    }

    if (!url) {
        errors.url = 'URL 必填';
    } else if (!isValidProviderUrlInputValue(url)) {
        errors.url = 'URL 仅支持 http/https';
    }

    if (mode === 'add' && !key) {
        errors.key = 'API Key 必填';
    }

    if (mode === 'add' && !model) {
        errors.model = '模型名称必填';
    }

    return {
        mode,
        name,
        url,
        key,
        model,
        useTransform,
        errors,
        ok: !errors.name && !errors.url && !errors.key && !errors.model
    };
}

function canSubmitProviderForContext(vm, mode = 'add') {
    if (mode === 'edit' && vm.editingProvider && (vm.editingProvider.readOnly || vm.editingProvider.nonEditable)) {
        return false;
    }
    return getProviderValidationForContext(vm, mode).ok;
}

export function createProvidersMethods(options = {}) {
    const { api } = options;

    return {
        normalizeProviderDraft(mode = 'add') {
            normalizeProviderDraftState(mode === 'edit' ? this.editingProvider : this.newProvider);
        },

        isReservedProviderCreationName(name) {
            return isReservedProviderCreationNameInput(name);
        },

        isValidProviderNameInput(name) {
            return isValidProviderNameInputValue(name);
        },

        isValidProviderUrlInput(url) {
            return isValidProviderUrlInputValue(url);
        },

        findProviderByName(name) {
            return findProviderByName(this.providersList, name);
        },

        getProviderValidation(mode = 'add') {
            return getProviderValidationForContext(this, mode);
        },

        providerFieldError(mode, fieldName) {
            const validation = getProviderValidationForContext(this, mode);
            return validation && validation.errors && typeof validation.errors[fieldName] === 'string'
                ? validation.errors[fieldName]
                : '';
        },

        canSubmitProvider(mode = 'add') {
            return canSubmitProviderForContext(this, mode);
        },

        async addProvider() {
            normalizeProviderDraftState(this.newProvider);
            const validation = getProviderValidationForContext(this, 'add');
            if (!validation.ok) {
                return this.showMessage(validation.errors.name || validation.errors.url || validation.errors.key || validation.errors.model || this.t('toast.provider.fieldsRequired'), 'error');
            }

            try {
                const payload = {
                    name: validation.name,
                    url: validation.url,
                    key: validation.key,
                    model: validation.model
                };
                if (this.newProvider && this.newProvider.useTransform) {
                    payload.useTransform = true;
                }
                const suggestedModel = validation.model;
                const res = await api('add-provider', payload);
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }

                // 本地更新：构造新 provider 对象并追加到列表
                const newProvider = {
                    name: validation.name,
                    url: validation.url,
                    upstreamUrl: '',
                    codexmate_bridge: payload.useTransform ? 'openai' : '',
                    key: maskKeyLocal(payload.key),
                    hasKey: !!payload.key,
                    models: suggestedModel ? [{ id: suggestedModel, name: suggestedModel, cost: null, contextWindow: undefined, maxTokens: undefined }] : [],
                    current: false,
                    readOnly: false,
                    nonDeletable: false,
                    nonEditable: false
                };
                this.providersList = [...this.providersList, newProvider];

                this.showMessage(this.t('toast.operation.success'), 'success');
                this.closeAddModal();

                if (suggestedModel) {
                    if (!this.currentModels || typeof this.currentModels !== 'object') this.currentModels = {};
                    this.currentModels[validation.name] = suggestedModel;
                }
            } catch (e) {
                this.showMessage(this.t('toast.provider.addFail'), 'error');
            }
        },

        getCurrentCodexAuthProfile() {
            const list = Array.isArray(this.codexAuthProfiles) ? this.codexAuthProfiles : [];
            return list.find((item) => !!(item && item.current)) || null;
        },

        providerPillState(provider) {
            const configured = !!(provider && provider.hasKey);
            return {
                configured,
                text: configured ? this.t('common.configured') : this.t('common.notConfigured')
            };
        },

        providerPillConfigured(provider) {
            return this.providerPillState(provider).configured;
        },

        providerPillText(provider) {
            return this.providerPillState(provider).text;
        },

        isReadOnlyProvider(providerOrName) {
            if (!providerOrName) return false;
            if (typeof providerOrName === 'object') {
                return !!providerOrName.readOnly;
            }
            const name = String(providerOrName).trim();
            if (!name) return false;
            const target = (this.providersList || []).find((item) => item && item.name === name);
            return !!(target && target.readOnly);
        },

        isNonDeletableProvider(providerOrName) {
            if (!providerOrName) return false;
            if (typeof providerOrName === 'object') {
                return !!providerOrName.nonDeletable;
            }
            const name = String(providerOrName).trim();
            if (!name) return false;
            const target = (this.providersList || []).find((item) => item && item.name === name);
            return !!(target && target.nonDeletable);
        },

        shouldShowProviderDelete(provider) {
            return !this.isReadOnlyProvider(provider) && !this.isNonDeletableProvider(provider);
        },

        shouldShowProviderEdit(provider) {
            return !this.isReadOnlyProvider(provider) && !this.isNonDeletableProvider(provider);
        },

        shouldAllowProviderShare(provider) {
            return !this.isReadOnlyProvider(provider);
        },

        async deleteProvider(name) {
            if (this.isNonDeletableProvider(name)) {
                this.showMessage(this.t('toast.provider.notDeletable'), 'info');
                return;
            }
            try {
                const res = await api('delete-provider', { name });
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }

                // 本地更新：从列表中移除
                this.providersList = this.providersList.filter(p => p.name !== name);

                // 清理 currentModels
                if (this.currentModels && this.currentModels[name]) {
                    delete this.currentModels[name];
                }

                if (res.switched && res.provider) {
                    this.currentProvider = res.provider;
                    this.currentModel = res.model || '';
                    if (res.model) this.currentModels[res.provider] = res.model;
                    this.models = [];
                    this.codexModelsWarning = '';
                    if (this.codexCommittedSelection) this.codexCommittedSelection = {
                        ...this.codexCommittedSelection, currentProvider: res.provider, currentModel: res.model || ''
                    };
                    await this.loadModelsForProvider(res.provider);
                    // 更新 current 标记
                    this.providersList = this.providersList.map(p => ({
                        ...p,
                        current: p.name === res.provider
                    }));
                    const modelSuffix = res.model ? ` / ${res.model}` : '';
                    this.showMessage(this.t('toast.provider.deletedAndSwitched', { provider: res.provider, model: modelSuffix }), 'success');
                } else {
                    this.showMessage(this.t('toast.operation.success'), 'success');
                }
            } catch (_) {
                this.showMessage(this.t('toast.delete.fail'), 'error');
            }
        },

        openCloneProviderModal(provider) {
            const isTransform = !!(provider.codexmate_bridge || '').trim() || /\/bridge\/openai\//.test(provider.url || '');
            const cloneUrl = isTransform && provider.upstreamUrl
                ? normalizeProviderUrl(provider.upstreamUrl)
                : normalizeProviderUrl(provider.url || '');
            this.newProvider = {
                name: '',
                url: cloneUrl,
                key: '',
                model: '',
                useTransform: isTransform,
            };
            this.showAddProviderKey = false;
            this.showAddModal = true;
        },

        openCodexProviderPreset(preset) {
            if (!this.isToolConfigWriteAllowed('codex')) return;
            this.openAddProviderModal();
            Object.assign(this.newProvider, {
                name: preset.name,
                url: preset.url,
                model: preset.model || '',
                useTransform: !!preset.useTransform
            });
        },

        openAddProviderModal() {
            this.newProvider = {
                name: nextCodexProviderName(this.providersList),
                url: '',
                key: '',
                model: '',
                useTransform: false,
            };
            this.showAddProviderKey = false;
            this.showAddModal = true;
        },

        async openEditModal(provider) {
            const requestId = Symbol('openEditModal');
            this._openEditModalRequestId = requestId;
            if (!this.shouldShowProviderEdit(provider)) {
                this.showMessage(this.t('toast.provider.notEditable'), 'info');
                return;
            }
            const isTransformProvider = (() => {
                if (!provider || typeof provider !== 'object') return false;
                const bridge = typeof provider.codexmate_bridge === 'string' ? provider.codexmate_bridge.trim() : '';
                if (bridge === 'openai') return true;
                const url = String(provider.url || '');
                return url.includes('/bridge/openai/');
            })();
            const initialUrl = normalizeProviderUrl(isTransformProvider && provider.upstreamUrl ? provider.upstreamUrl : (provider.url || ''));
            this.editingProvider = {
                name: provider.name,
                url: initialUrl,
                key: maskKeyForEdit(provider.key || ''),
                readOnly: !!provider.readOnly,
                nonEditable: typeof provider.nonEditable === 'boolean'
                    ? provider.nonEditable
                    : this.isNonDeletableProvider(provider),
                useTransform: isTransformProvider,
            };
            this._editProviderOriginalKey = '';
            this._editProviderRealKeyLoaded = false;
            this._editProviderInitialKey = this.editingProvider.key;
            this.showEditProviderKey = false;
            this.showEditModal = true;

            // 后台加载真实密钥
            try {
                const res = await api('get-provider-key', { name: provider.name });
                if (
                    this._openEditModalRequestId === requestId
                    && this.showEditModal
                    && this.editingProvider
                    && this.editingProvider.name === provider.name
                    && res && !res.error
                ) {
                    this._editProviderOriginalKey = typeof res.key === 'string' ? res.key : '';
                    this._editProviderRealKeyLoaded = true;
                    // 如果用户未修改输入框，替换为真实密钥
                    if (this.editingProvider.key === maskKeyForEdit(provider.key || '')) {
                        this.editingProvider.key = this._editProviderOriginalKey;
                    }
                }
            } catch (_) {
                // ignore
            }

            if (isTransformProvider) {
                try {
                    const res = await api('openai-bridge-get-provider', { name: provider.name });
                    if (
                        this._openEditModalRequestId === requestId
                        && this.showEditModal
                        && this.editingProvider
                        && this.editingProvider.name === provider.name
                        && res && !res.error
                        && typeof res.baseUrl === 'string'
                        && res.baseUrl.trim()
                        && this.editingProvider.url === initialUrl
                    ) {
                        this.editingProvider.url = normalizeProviderUrl(res.baseUrl);
                    }
                } catch (_) {
                    // ignore
                }
            }
        },

        async updateProvider() {
            if (this.editingProvider.readOnly || this.editingProvider.nonEditable) {
                this.showMessage(this.t('toast.provider.notEditable'), 'error');
                this.closeEditModal();
                return;
            }
            normalizeProviderDraftState(this.editingProvider);
            const validation = getProviderValidationForContext(this, 'edit');
            if (!validation.ok) {
                return this.showMessage(validation.errors.name || validation.errors.url || this.t('toast.provider.urlRequired'), 'error');
            }

            const params = { name: validation.name, url: validation.url, useTransform: !!this.editingProvider.useTransform };
            const originalKey = this._editProviderRealKeyLoaded
                ? this._editProviderOriginalKey : this._editProviderInitialKey;
            const currentKey = typeof this.editingProvider.key === 'string' ? this.editingProvider.key : '';
            if (currentKey !== (originalKey || '')) params.key = currentKey;
            try {
                const res = await api('update-provider', params);
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }

                const previous = this.providersList.find(provider => provider.name === validation.name);
                const modeChanged = !!(previous && (previous.codexmate_bridge === 'openai' || /\/bridge\/openai\//.test(previous.url || ''))) !== params.useTransform;
                // 本地更新：更新列表中对应 provider 的 url 和 key
                this.providersList = this.providersList.map(p => {
                    if (p.name === validation.name) {
                        const keyUpdated = typeof params.key === 'string';
                        return {
                            ...p,
                            url: validation.url,
                            key: keyUpdated ? maskKeyLocal(params.key) : p.key,
                            hasKey: keyUpdated ? !!params.key : p.hasKey,
                            codexmate_bridge: params.useTransform ? 'openai' : '',
                            upstreamUrl: params.useTransform ? validation.url : '',
                        };
                    }
                    return p;
                });

                if (modeChanged) {
                    const list = await api('list');
                    if (!list.error && Array.isArray(list.providers)) this.providersList = list.providers;
                }
                this.closeEditModal();
                this.showMessage(this.t('toast.operation.success'), 'success');
            } catch (e) {
                this.showMessage(this.t('toast.provider.updateFail'), 'error');
            }
        },

        closeEditModal() {
            this.showEditModal = false;
            this.showEditProviderKey = false;
            this._editProviderOriginalKey = '';
            this._editProviderRealKeyLoaded = false;
            this._editProviderInitialKey = '';
            this.editingProvider = { name: '', url: '', key: '', readOnly: false, nonEditable: false, useTransform: false };
        },

        toggleEditProviderKey() {
            this.showEditProviderKey = !this.showEditProviderKey;
        },

        async resetConfig() {
            if (this.resetConfigLoading) return;
            const confirmed = await this.requestConfirmDialog({
                title: this.t('settings.reset.confirmTitle'),
                message: this.t('settings.reset.confirmMessage'),
                confirmText: this.t('settings.reset.button'),
                cancelText: this.t('confirm.cancel'),
                danger: true
            });
            if (!confirmed) return;
            this.resetConfigLoading = true;
            try {
                const res = await api('reset-config');
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }
                const backup = res.backupFile ? this.t('toast.provider.resetBackup', { file: res.backupFile }) : '';
                this.showMessage(this.t('toast.provider.resetSuccess', { backup }), 'success');
                await this.loadAll();
            } catch (e) {
                this.showMessage(this.t('toast.provider.resetFail'), 'error');
            } finally {
                this.resetConfigLoading = false;
            }
        },

        async addModel() {
            if (!this.newModelName || !this.newModelName.trim()) {
                return this.showMessage(this.t('toast.provider.modelRequired'), 'error');
            }
            try {
                const modelName = this.newModelName.trim();
                const res = await api('add-model', { model: modelName });
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                } else {
                    // 本地更新：在当前 provider 的 models 中追加
                    this.providersList = this.providersList.map(p => {
                        if (p.name === this.currentProvider) {
                            const exists = p.models.some(m => m.id === modelName);
                            if (!exists) {
                                return {
                                    ...p,
                                    models: [...p.models, { id: modelName, name: modelName, cost: null, contextWindow: undefined, maxTokens: undefined }]
                                };
                            }
                        }
                        return p;
                    });
                    this.showMessage(this.t('toast.operation.success'), 'success');
                    this.closeModelModal();
                }
            } catch (_) {
                this.showMessage(this.t('toast.provider.addModelFail'), 'error');
            }
        },

        async removeModel(model) {
            try {
                const res = await api('delete-model', { model });
                if (res && res.canceled) return;
                if (res.error) {
                    this.showMessage(res.error, 'error');
                } else {
                    // 本地更新：从当前 provider 的 models 中移除
                    this.providersList = this.providersList.map(p => {
                        if (p.name === this.currentProvider) {
                            return {
                                ...p,
                                models: p.models.filter(m => m.id !== model)
                            };
                        }
                        return p;
                    });
                    this.showMessage(this.t('toast.operation.success'), 'success');
                }
            } catch (_) {
                this.showMessage(this.t('toast.provider.deleteModelFail'), 'error');
            }
        },

        closeAddModal() {
            this.showAddModal = false;
            this.showAddProviderKey = false;
            this.newProvider = { name: nextCodexProviderName(this.providersList), url: '', key: '', model: '', useTransform: false };
        },

        toggleAddProviderKey() {
            this.showAddProviderKey = !this.showAddProviderKey;
        },

        closeModelModal() {
            this.showModelModal = false;
            this.newModelName = '';
        },

        formatKey(key) {
            if (!key) return '(未设置)';
            if (key.length > 10) {
                return key.substring(0, 3) + '****' + key.substring(key.length - 3);
            }
            return '****';
        },

        displayApiKey(configName) {
            const config = this.claudeConfigs && this.claudeConfigs[configName]
                ? this.claudeConfigs[configName]
                : null;
            const key = config ? config.apiKey : '';
            return this.formatKey(key);
        },

        async loadLocalBridgeExcluded() {
            if (this._localBridgeExcludedLoad) return this._localBridgeExcludedLoad;
            const revision = Number(this._localBridgeExcludedRevision) || 0;
            const loading = (async () => {
                try {
                    const res = await api('local-bridge-get-excluded');
                    if (res && !res.error && Array.isArray(res.excludedProviders)
                        && revision === (Number(this._localBridgeExcludedRevision) || 0)) {
                        this.localBridgeExcluded = res.excludedProviders;
                    }
                } catch (_) {}
            })();
            this._localBridgeExcludedLoad = loading;
            try { return await loading; } finally { this._localBridgeExcludedLoad = null; }
        },

        async toggleLocalBridgeExcluded(providerName) {
            const name = String(providerName || '').trim();
            if (!name) return;
            const previous = Promise.all([this._localBridgeExcludedQueue, this._localBridgeExcludedLoad]);
            this._localBridgeExcludedQueue = previous.then(async () => {
                const next = this.localBridgeExcluded.includes(name)
                    ? this.localBridgeExcluded.filter(item => item !== name) : [...this.localBridgeExcluded, name];
                try {
                    const res = await api('local-bridge-set-excluded', { names: next });
                    if (res && res.canceled) return;
                    if (!res || res.error || res.success === false) {
                        this.showMessage(res && res.error || this.t('toast.operation.fail'), 'error');
                        return;
                    }
                    this._localBridgeExcludedRevision = (Number(this._localBridgeExcludedRevision) || 0) + 1;
                    this.localBridgeExcluded = Array.isArray(res.excludedProviders) ? res.excludedProviders : next;
                } catch (e) {
                    this.showMessage(this.t('toast.operation.fail'), 'error');
                }
            });
            return this._localBridgeExcludedQueue;
        },

        isLocalBridgeExcluded(providerName) {
            return this.localBridgeExcluded.indexOf(String(providerName || '').trim()) >= 0;
        },

        localBridgeCandidateProviders() {
            return (this.providersList || []).filter(p => p && p.name !== 'local' && p.name !== 'codexmate-proxy' && p.codexmate_bridge !== 'local');
        }
    };
}
