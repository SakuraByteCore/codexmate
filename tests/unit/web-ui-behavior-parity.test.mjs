import assert from 'assert';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
    captureBehaviorParityBaselineAppOptions,
    captureCurrentBundledAppOptions,
    withGlobalOverrides
} from './helpers/web-ui-app-options.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { createI18nMethods } = await import(
    pathToFileURL(path.join(__dirname, '..', '..', 'web-ui', 'modules', 'i18n.mjs'))
);

const currentAppOptions = await captureCurrentBundledAppOptions();
const parityBaseline = await captureBehaviorParityBaselineAppOptions();
const headAppOptions = parityBaseline.options;
const currentMethods = currentAppOptions.methods;
const headMethods = headAppOptions.methods;
const currentComputed = currentAppOptions.computed;
const headComputed = headAppOptions.computed;
const parityAgainstHead = String(parityBaseline.ref || '').startsWith('HEAD');
function cloneJson(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createJsonFetchHarness(resolver) {
    const calls = [];
    const fetch = async (_url, init = {}) => {
        const payload = init && typeof init.body === 'string' ? JSON.parse(init.body) : {};
        const action = payload.action || '';
        const params = payload.params || {};
        calls.push({
            action,
            params: cloneJson(params)
        });
        const result = await resolver(action, params, calls.length - 1);
        return {
            ok: result && Object.prototype.hasOwnProperty.call(result, 'ok') ? result.ok : true,
            status: result && Number.isFinite(result.status) ? result.status : 200,
            headers: {
                get(name) {
                    return String(name || '').toLowerCase() === 'content-type'
                        ? 'application/json'
                        : '';
                }
            },
            async json() {
                return result;
            },
            async text() {
                return JSON.stringify(result);
            }
        };
    };
    return { calls, fetch };
}

async function runWithFetch(resolver, callback) {
    const harness = createJsonFetchHarness(resolver);
    const value = await withGlobalOverrides({ fetch: harness.fetch }, callback);
    return {
        calls: harness.calls,
        value
    };
}

function createMessagesRecorder() {
    const messages = [];
    return {
        messages,
        showMessage(text, type) {
            messages.push({
                text: String(text),
                type: type || 'info'
            });
        }
    };
}

function createSwitchConfigContext() {
    const calls = [];
    const scheduled = [];
    return {
        mainTab: 'config',
        configMode: 'codex',
        calls,
        scheduled,
        cancelTouchNavIntentReset() {},
        scheduleAfterFrame(fn) {
            scheduled.push(fn);
        },
        refreshClaudeModelContext() {
            calls.push(['refreshClaudeModelContext']);
        },
        clearMainTabSwitchIntent(tab) {
            calls.push(['clearMainTabSwitchIntent', tab]);
        },
        switchMainTab(tab) {
            calls.push(['switchMainTab', tab]);
        }
    };
}

function createLoadAllContext() {
    const messages = createMessagesRecorder();
    const calls = [];
    return {
        ...messages,
        loading: false,
        initError: 'stale',
        currentProvider: 'existing-provider',
        currentModel: 'existing-model',
        serviceTier: 'fast',
        modelReasoningEffort: 'medium',
        modelContextWindowInput: 'dirty-context',
        modelAutoCompactTokenLimitInput: 'dirty-limit',
        editingCodexBudgetField: 'modelContextWindowInput',
        providersList: [],
        normalizePositiveIntegerInput(value, _label, fallback) {
            const normalized = Number.isFinite(Number(value)) && Number(value) > 0
                ? String(Math.floor(Number(value)))
                : String(fallback);
            return {
                ok: true,
                text: normalized
            };
        },
        maybeShowStarPrompt() {
            calls.push(['maybeShowStarPrompt']);
        },
        async loadModelsForProvider(name) {
            calls.push(['loadModelsForProvider', name]);
        },
        async loadCodexAuthProfiles() {
            calls.push(['loadCodexAuthProfiles']);
        },
        calls
    };
}

function createSessionTrashContext(methods) {
    const messages = createMessagesRecorder();
    const context = {
        ...messages,
        sessionTrashItems: [
            { trashId: 'old-1', title: 'old-1' },
            { trashId: 'old-2', title: 'old-2' }
        ],
        sessionTrashVisibleCount: 2,
        sessionTrashTotalCount: 2,
        sessionTrashCountLoadedOnce: false,
        sessionTrashLoadedOnce: false,
        sessionTrashLastLoadFailed: false,
        sessionTrashCountPendingOptions: null,
        sessionTrashPendingOptions: null,
        sessionTrashCountLoading: false,
        sessionTrashLoading: false,
        sessionTrashCountRequestToken: 0,
        sessionTrashListRequestToken: 0,
        sessionTrashRestoring: {},
        sessionTrashPurging: {},
        sessionTrashClearing: false,
        sessionTrashRetentionDays: 30
    };
    for (const name of [
        'getSessionTrashActionKey',
        'normalizeSessionTrashTotalCount',
        'issueSessionTrashListRequestToken',
        'isLatestSessionTrashListRequestToken',
        'resetSessionTrashVisibleCount',
        'loadSessionTrash'
    ]) {
        context[name] = methods[name];
    }
    return context;
}

function createOpenclawContext() {
    const messages = createMessagesRecorder();
    const syncCalls = [];
    return {
        ...messages,
        openclawEditing: {
            name: 'draft',
            content: '',
            lockName: false
        },
        openclawFileLoading: false,
        openclawConfigPath: '',
        openclawConfigExists: false,
        openclawLineEnding: '\n',
        syncCalls,
        syncOpenclawStructuredFromText(options = {}) {
            syncCalls.push(cloneJson(options));
        }
    };
}

function createClipboardEnvironment() {
    const clipboardWrites = [];
    const windowObject = {
        isSecureContext: true,
        location: {
            origin: 'http://127.0.0.1:3737',
            href: 'http://127.0.0.1:3737/web-ui',
            pathname: '/web-ui',
            search: ''
        },
        open() {}
    };
    return {
        globals: {
            navigator: {
                clipboard: {
                    async writeText(text) {
                        clipboardWrites.push(String(text));
                    }
                }
            },
            window: windowObject
        },
        clipboardWrites
    };
}

function createDownloadEnvironment() {
    const createdBlobs = [];
    const createdUrls = [];
    const revokedUrls = [];
    const linkState = {
        href: '',
        download: '',
        clicked: 0
    };

    class FakeBlob {
        constructor(parts, options = {}) {
            this.parts = parts;
            this.type = options.type || '';
            createdBlobs.push({
                parts: [...parts],
                type: this.type
            });
        }
    }

    const globals = {
        Blob: FakeBlob,
        URL: {
            createObjectURL(blob) {
                createdUrls.push(blob);
                return `blob:${createdUrls.length}`;
            },
            revokeObjectURL(url) {
                revokedUrls.push(url);
            }
        },
        document: {
            createElement(tagName) {
                assert.strictEqual(tagName, 'a');
                return {
                    set href(value) {
                        linkState.href = value;
                    },
                    get href() {
                        return linkState.href;
                    },
                    set download(value) {
                        linkState.download = value;
                    },
                    get download() {
                        return linkState.download;
                    },
                    click() {
                        linkState.clicked += 1;
                    }
                };
            }
        }
    };

    return {
        globals,
        snapshot() {
            return {
                createdBlobs: cloneJson(createdBlobs),
                createdUrls: createdUrls.length,
                revokedUrls: cloneJson(revokedUrls),
                linkState: cloneJson(linkState)
            };
        }
    };
}

function createCopyActionContext(methods) {
    const messages = createMessagesRecorder();
    return {
        ...createI18nMethods(),
        lang: 'zh',
        ...messages,
        sessionResumeWithYolo: true,
        shareCommandPrefix: 'npm start',
        providerShareLoading: {},
        claudeShareLoading: {},
        claudeConfigs: {
            shared: {
                baseUrl: 'https://api.example.com',
                apiKey: 'secret',
                model: 'glm-4.7'
            }
        },
        fallbackCopyText() {
            return false;
        },
        shouldAllowProviderShare() {
            return true;
        },
        isResumeCommandAvailable: methods.isResumeCommandAvailable,
        buildResumeCommand: methods.buildResumeCommand,
        quoteResumeArg: methods.quoteResumeArg,
        quoteShellArg: methods.quoteShellArg,
        normalizeShareCommandPrefix: methods.normalizeShareCommandPrefix,
        getShareCommandPrefixInvocation: methods.getShareCommandPrefixInvocation,
        buildProviderShareCommand: methods.buildProviderShareCommand,
        buildClaudeShareCommand: methods.buildClaudeShareCommand
    };
}

test('usage records initialize closed and expose only explicit read actions', () => {
    const state = currentAppOptions.data();
    assert.strictEqual(state.usageRecords, null);
    assert.strictEqual(state.usageRecordsLoading, false);
    assert.strictEqual(state.usageRecordsOpen, false);
    assert.strictEqual(state.usageRecordsError, '');
    assert.strictEqual(state.usageRecordsRange, '');
    for (const name of ['toggleUsageRecords', 'loadUsageRecords', 'formatUsageRecordCount']) {
        assert.strictEqual(typeof currentMethods[name], 'function', name);
    }
});

test('captured bundled app skeleton only exposes expected data key drift versus parity baseline', () => {
    const currentDataKeys = Object.keys(currentAppOptions.data()).sort();
    const headDataKeys = Object.keys(headAppOptions.data()).sort();
    const extraCurrentKeys = currentDataKeys.filter((key) => !headDataKeys.includes(key)).sort();
    const missingCurrentKeys = headDataKeys.filter((key) => !currentDataKeys.includes(key)).sort();
    const allowedExtraCurrentKeys = parityAgainstHead ? [
        'sysPromptFileName',
        'sysPromptFiles',
        'sysPromptFilesLoading',
        'sysPromptFilesError',
        'sysPromptFileMissing',
        '_sysPromptFilesRequestToken',
        'appVersion',
        'appLatestVersion',
        'appVersionStatusError',
        'appVersionStatusLoading',
        'appVersionStatusChecked',
        'appVersionStatusCheckedAt',
        'appVersionStatusSource',
        'sessionListInitialBatchSize',
        'sessionListLoadStep',
        'sessionListVisibleCount',
        'openclawAuthProfilesByProvider',
        'openclawPendingAuthProfileUpdates',
        'sessionTrashEnabled',
        'sessionTrashRetentionDays',
        'webhookConfig',
        'webhookEventOptions',
        'webhookSaving',
        'webhookTestResult',
        'webhookTesting',
        'shareCommandPrefix',
        'sessionsUsageLoadedLimit',
        'taskOrchestrationTabEnabled',
        'taskOrchestration',
        '_taskOrchestrationPollTimer',
        'displayProviderUrl',
        'isTransformProvider',
        'openCloneClaudeConfigModal',
        'openCloneProviderModal',
        'localBridgeExcluded',
        'claudeLocalBridgeExcluded',
        'providersHealthLoading',
        'providersHealthResult',
        'showAddClaudeConfigKey',
        'showAddProviderKey',
        'showEditClaudeConfigKey',
        'showEditProviderKey',
        'toolConfigPermissionSaving',
        'toolConfigPermissions',
        'promptsHint',
        'sessionExportNotice',
        'sessionSearchInfo',
        'promptsSubTab',
        '__skipNextPromptsSubTabLoad',
        'promptPresetNameDraft',
        'promptPresetRenameDraft',
        'promptPresetSaving',
        'promptPresets',
        'selectedPromptPresetId',
        'projectClaudeMdPath',
        'projectPathOptions',
        'projectPathOptionsLoading',
        'promptsPathReferencePaths',
        'promptsPathReferenceLoading',
        'promptsPathReferenceCacheKey'
    ] : [
        'sysPromptFileName',
        'sysPromptFiles',
        'sysPromptFilesLoading',
        'sysPromptFilesError',
        'sysPromptFileMissing',
        '_sysPromptFilesRequestToken',
        'appVersion',
        'appLatestVersion',
        'appVersionStatusError',
        'appVersionStatusLoading',
        'appVersionStatusChecked',
        'appVersionStatusCheckedAt',
        'appVersionStatusSource',
        '__mainTabSwitchState',
        'openclawAuthProfilesByProvider',
        'openclawPendingAuthProfileUpdates',
        'sessionListVisibleCount',
        'sessionListInitialBatchSize',
        'sessionListLoadStep',
        'sessionTrashEnabled',
        'sessionTrashRetentionDays',
        'shareCommandPrefix',
        'sessionsUsageError',
        'sessionsUsageList',
        'sessionsUsageLoadedOnce',
        'sessionsUsageLoadedLimit',
        'sessionsUsageLoading',
        'sessionsViewMode',
        'taskOrchestrationTabEnabled',
        'taskOrchestration',
        '_taskOrchestrationPollTimer',
        'webhookConfig',
        'webhookEventOptions',
        'webhookSaving',
        'webhookTestResult',
        'webhookTesting',
        'openCloneClaudeConfigModal',
        'openCloneProviderModal',
        'localBridgeExcluded',
        'claudeLocalBridgeExcluded',
        'providersHealthLoading',
        'providersHealthResult',
        'showAddClaudeConfigKey',
        'showAddProviderKey',
        'showEditClaudeConfigKey',
        'showEditProviderKey',
        'promptsHint',
        'sessionExportNotice',
        'sessionSearchInfo',
        'promptsSubTab',
        '__skipNextPromptsSubTabLoad',
        'promptPresetNameDraft',
        'promptPresetRenameDraft',
        'promptPresetSaving',
        'promptPresets',
        'selectedPromptPresetId',
        'projectClaudeMdPath',
        'projectPathOptions',
        'projectPathOptionsLoading',
        'promptsPathReferencePaths',
        'promptsPathReferenceLoading',
        'promptsPathReferenceCacheKey'
    ];
    const allowedMissingCurrentKeys = [
        'sessionExportRange',
        'sessionPreviewQuery',
        'sessionMatchSearched',
        'sessionMatchPendingJump',
        'sessionMatchTokens',
        'sessionMatchPositions',
        'sessionMatchTotalCount',
        'sessionMatchNavIndex',
        'sessionMatchNavBlocked',
        'sessionMatchHighlightStamp',
        'addingPiProviderApi',
        'addingPiProviderApiKey',
        'addingPiProviderBaseUrl',
        'addingPiProviderId',
        'addingPiProviderModel',
        'addingPiProviderName',
        'addingPiRemoteDebounce',
        'addingPiRemoteError',
        'addingPiRemoteLoading',
        'addingPiRemoteModels',
        'localProxyRunning',
        'localProxyRuntime',
        'localProxySettings',
        'localProxyStatusLoading',
        'showInstallModal',
        'sessionListInitialBatchSize',
        'sessionListLoadStep',
        'sessionListVisibleCount',
        'showHealthCheckDialog',
        'promptsUndoStackDepths',
        'sessionResumeWithYolo',
        'healthCheckDialogLastResult',
        'healthCheckDialogLockedProvider',
        'healthCheckDialogMessages',
        'healthCheckDialogPrompt',
        'healthCheckDialogSelectedProvider',
        'healthCheckDialogSending',
        'claudeLocalBridgeEnabled',
        'claudeLocalBridgeActive',
        'promptTemplateVarDraftError',
        'promptTemplateVarDraftName',
        'showPromptTemplateVarModal',
        'brandHovered',
        'promptsHint',
        'currentInstalledCommandCards',
        'agentsHighlightHtml',
        'sysPromptHighlightHtml'
    ];
    allowedExtraCurrentKeys.push(
        'appUpdateAction',
        'appUpdateAsset',
        'appUpdateDownloadPending',
        'appUpdateDownloadStatus',
        'usageRecords',
        'usageRecordsError',
        'usageRecordsLoading',
        'usageRecordsOpen',
        'usageRecordsRange',
        'sessionContextHealth',
        'sessionContextHealthStamp',
        'sessionContextHealthLoading',
        'sessionContextHealthError',
        'sessionContextHealthExpanded',
        'sessionContextHealthPinned',
        'sessionContextHealthFocusedNode',
        'sessionContextHealthNodeLoading',
        'pluginConfigHash',
        'pluginConfigLoaded',
        'pluginConfigSaving',
        'pluginHistoryBucket',
        'pluginHistoryContent',
        'pluginHistoryError',
        'pluginHistoryItems',
        'pluginHistoryLoading',
        'pluginHistorySelectedId',
        'pluginHistoryVisible',
        'promptInvocationError',
        'promptInvocationNames',
        'promptInvocationResolve',
        'promptInvocationReturnFocus',
        'promptInvocationTemplate',
        'promptInvocationValues',
        'promptInvocationVisible',
        'languageMenuOpen',
        'navigationReady',
        'skillsBackingUp',
        'skillsMarketSelectedNames',
        'lang',
        'configModeVisibility',
        'configTemplateContext',
        'configTemplateDiffVisible',
        'configTemplateDiffLoading',
        'configTemplateDiffError',
        'configTemplateDiffLines',
        'configTemplateDiffStats',
        'configTemplateDiffHasChangesValue',
        'configTemplateDiffFingerprint',
        '_configTemplateDiffPreviewRequestToken',
        'configTemplateDiffConfirmEnabled',
        'healthCheckBatchTotal',
        'healthCheckBatchDone',
        'healthCheckBatchFailed',
        'healthCheckFailedProviderSelections',
        'healthCheckFailedProviderDeleting',
        'showHealthCheckModal',
        'showCodexBridgePoolModal',
        'showClaudeBridgePoolModal',
        'pluginsActiveId',
        'pluginsLoading',
        'pluginsError',
        'textToolsActiveToolId',
        'fileSharingBatches',
        'fileSharingPending',
        'fileSharingBusy',
        'fileSharingError',
        'textToolsInput',
        'promptTemplatesListRaw',
        'promptTemplatesLoadedOnce',
        'promptTemplatesKeyword',
        'promptTemplateSelectedId',
        'promptTemplateDraftRaw',
        'promptTemplateVarValuesRaw',
        'promptTemplatesMode',
        'promptComposerCommand',
        'promptComposerPickerVisible',
        'promptComposerPickerKeyword',
        'promptComposerSelectedTemplateId',
        'promptComposerVarValuesRaw',
        'sessionConverting',
        'sessionImportingNative',
        'sessionLoadNativeDialog',
        'sessionPreviewQuery',
        'sessionMatchSearched',
        'sessionMatchPendingJump',
        'sessionMatchTokens',
        'sessionMatchPositions',
        'sessionMatchTotalCount',
        'sessionMatchNavIndex',
        'sessionMatchNavBlocked',
        'sessionMatchHighlightStamp',
        'sessionPreviewScrollAtTop',
        'preserveSessionRenderOnTabLeave',
        'sidebarCollapsed',
        'starPrompted',
        'theme',
        'sessionSortMode',
        'sessionsUsageCompareEnabled',
        'sessionsUsageSelectedDayKey',
        'currentModels',
        'openclawAccordionStep',
        'openclawValidation',
        'toolConfigPermissionSaving',
        'toolConfigPermissions',
        'opencodeConfigPath',
        'opencodeProviderStorePath',
        'opencodeConfigExists',
        'opencodeContent',
        'opencodeLoading',
        'opencodeSaving',
        'opencodeApplying',
        'opencodeError',
        'opencodeImportError',
        'opencodeImportFileName',
        'opencodeProviders',
        'opencodeAgents',
        'opencodeProvider',
        'opencodeModel',
        'opencodeApiKey',
        'opencodeShowKey',
        'opencodeProviderDisabled',
        'opencodeAgent',
        'opencodeApplyToCoreAgents',
        'opencodeAutoCompact',
        'opencodeMaxTokens',
        'opencodeReasoningEffort',
        'kilocodeConfigPath',
        'kilocodeConfigExists',
        'kilocodeContent',
        'kilocodeLoading',
        'kilocodeSaving',
        'kilocodeStarting',
        'kilocodeError',
        'kilocodeProviders',
        'kilocodeProvider',
        'kilocodeBaseUrl',
        'kilocodeModel',
        'kilocodeApiKey',
        'kilocodeShowKey',
        'kilocodeAutoSaveSignature',
        'sessionBatchSelectMode',
        'sessionSelectedKeys',
        'sessionDeletingSelected',
        'sessionTimelineStyle',
        'providerCacheError',
        'providerCacheLoadedAt',
        'providerCacheLoadedOnce',
        'providerCacheLoading',
        'providerCacheRecords',
        'providerCacheRequestSeq',
        'providerCacheSyncing',
        'providerCacheSyncMessage',
        'showProviderCacheModal',
        'showProviderCacheAnnouncementModal',
        'hasReadSideAnnouncement',
        'piProviders',
        'piProviderIds',
        'editingPiProvider',
        'addingPiProviderId',
        'addingPiProviderName',
        'addingPiProviderBaseUrl',
        'addingPiProviderApi',
        'showAddPiProviderModal',
        'piProviderLoading',
        'piSaving',
        'piShowKey',
        'piSettingsJsonDraft',
        'piSettingsJsonError',
        'piModelsJsonDraft',
        'piModelsJsonError',
        'piFileJsonSaving',
        'piActiveProvider',
        'piActiveModel',
        'addingPiProviderApiKey',
        'addingPiProviderModel',
        'addingPiRemoteModels',
        'addingPiRemoteLoading',
        'addingPiRemoteError',
        'addingPiRemoteDebounce',
        'piRemoteModels',
        'piRemoteModelsLoading',
        'piRemoteModelError',
        'piModelSearch',
        'piProviderPickerQuery',
        'piSelectedProviderTemplate',
        'piRemoteChecked',
        'piCatalogFillIndex',
        'piCatalogFillError',
        'sysPromptScope',
        'sysPromptMode',
        'sysPromptContent',
        'sysPromptOriginalContent',
        'sysPromptPath',
        'sysPromptExists',
        'sysPromptHash',
        'sysPromptLoading',
        'sysPromptSaving',
        'sysPromptDiffVisible',
        'sysPromptDiffLoading',
        'sysPromptDiffError',
        'sysPromptDiffLines',
        'sysPromptDiffStats',
        'sysPromptDiffTruncated',
        'sysPromptDiffHasChangesValue',
        'sysPromptDiffFingerprint',
        '_sysPromptDiffPreviewRequestToken',
        '_sysPromptOpenRequestToken',
        'promptsPreviewEnabled',
        'promptsPreviewCollapsed',
        'agentsChangeAxis',
        'sysChangeAxis',
        'promptsMobileView',
        'promptsPreviewLibsMissing',
        'agentsPreviewHtml',
        'sysPromptPreviewHtml'
    );
    if (parityAgainstHead) {
        const allowedExtraKeySet = new Set(allowedExtraCurrentKeys);
        const allowedMissingKeySet = new Set(allowedMissingCurrentKeys);
        const unexpectedExtraCurrentKeys = extraCurrentKeys.filter((key) => !allowedExtraKeySet.has(key));
        const unexpectedMissingCurrentKeys = missingCurrentKeys.filter((key) => !allowedMissingKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentKeys, [], `unexpected extra data keys against ${parityBaseline.ref}`);
        assert.deepStrictEqual(unexpectedMissingCurrentKeys, [], `unexpected missing data keys against ${parityBaseline.ref}`);
    } else {
        const allowedExtraKeySet = new Set(allowedExtraCurrentKeys);
        const allowedMissingKeySet = new Set(allowedMissingCurrentKeys);
        const unexpectedExtraCurrentKeys = extraCurrentKeys.filter((key) => !allowedExtraKeySet.has(key));
        const unexpectedMissingCurrentKeys = missingCurrentKeys.filter((key) => !allowedMissingKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentKeys, [], `unexpected extra data keys against ${parityBaseline.ref}`);
        assert.deepStrictEqual(unexpectedMissingCurrentKeys, [], `unexpected missing data keys against ${parityBaseline.ref}`);
    }
    const normalizedCurrentKeys = currentDataKeys.filter((key) => !extraCurrentKeys.includes(key)).sort();
    const normalizedHeadKeys = headDataKeys.filter((key) => !missingCurrentKeys.includes(key)).sort();
    assert.deepStrictEqual(normalizedCurrentKeys, normalizedHeadKeys);
    const currentMethodKeys = Object.keys(currentMethods).sort();
    const headMethodKeys = Object.keys(headMethods).sort();
    const extraCurrentMethodKeys = currentMethodKeys.filter((key) => !headMethodKeys.includes(key)).sort();
    const missingCurrentMethodKeys = headMethodKeys.filter((key) => !currentMethodKeys.includes(key)).sort();
    const allowedExtraCurrentMethodKeys = [
        'currentSysPromptFileName',
        'isSysPromptCustomFile',
        'sysPromptTargetParams',
        'canSwitchSysPromptTarget',
        'loadSystemPromptFiles',
        'switchSysPromptFileName',
        'loadSessionContextHealth',
        'toggleContextHealthDetails',
        'leaveContextHealthDetails',
        'contextHealthReasonLabel',
        'jumpToContextHealthNode',
        'sharePromptTemplate',
        'resolvePromptTemplateInvocation',
        'finishPromptTemplateInvocation',
        'closePromptTemplateInvocation',
        'onPromptInvocationKeydown',
        'promptHistoryTarget',
        'rollbackPromptHistory',
        'loadPluginConfig',
        'persistPluginTemplates',
        'openPluginHistory',
        'viewPluginHistory',
        'rollbackPluginConfig',
        'parseSessionTitleInfo',
        'normalizeTheme',
        'setTheme',
        'applyDocumentTheme',
        'initI18n',
        'normalizeLang',
        'setLang',
        't',
        'loadWebhookSettings',
        'saveWebhookSettings',
        'testWebhook',
        'deleteSelectedHealthCheckFailedProviders',
        'setAllHealthCheckFailedProviderSelections',
        'toggleHealthCheckFailedProviderSelection',
        'areAllHealthCheckFailedProvidersSelected',
        'hasHealthCheckFailedProviderSelection',
        'getSelectableHealthCheckFailedProviderItems',
        'getHealthCheckFailedProviderItems',
        'toggleWebhookEvent',
        'restoreNavStateFromStorage',
        'getFirstSelectableMainTab',
        'isMainTabDisabled',
        'cancelScheduledSessionListViewportFill',
        'canSubmitProvider',
        'expandVisibleSessionList',
        'getSessionListRenderSource',
        'findProviderByName',
        'getProviderValidation',
        'getShareCommandPrefixInvocation',
        'openAddProviderModal',
        'invalidateSessionsUsageData',
        'isReservedProviderCreationName',
        'isSessionLoadNativeDialogEnabled',
        'isValidProviderNameInput',
        'isValidProviderUrlInput',
        'loadSessionsUsage',
        'setSessionsUsageTimeRange',
        'onSessionListScroll',
        'normalizeSessionTrashEnabled',
        'normalizeShareCommandPrefix',
        'normalizeProviderDraft',
        'primeSessionListRender',
        'providerFieldError',
        'emitSessionLoadNativeDialog',
        'normalizeSessionSortMode',
        'onSessionSortChange',
        'getSessionHotLabel',
        'cancelScheduledSessionListMessageCountHydrate',
        'hydrateVisibleSessionListMessageCounts',
        'resetSessionListMessageCountHydrate',
        'resetSessionListRender',
        'scheduleSessionListMessageCountHydrate',
        'scheduleSessionListViewportFill',
        'toggleSessionsUsageCompare',
        'selectSessionsUsageDay',
        'clearSessionsUsageDay',
        'setSessionTrashEnabled',
        'setSessionTimelineStyle',
        'normalizeSessionTimelineStyle',
        'onSettingsTabKeydown',
        'setShareCommandPrefix',
        'setSessionListRef',
        'hasRenderableSessionTimeline',
        'syncDefaultOpenclawConfigEntry',
        'ensureTaskOrchestrationState',
        'buildTaskOrchestrationRequest',
        'buildTaskOrchestrationFingerprint',
        'taskRunStatusTone',
        'isTaskRunActive',
        'formatTaskNodeDependencies',
        'formatTaskNodeLogs',
        'loadTaskOrchestrationOverview',
        'previewTaskPlan',
        'runTaskOrchestration',
        'addTaskOrchestrationToQueue',
        'startTaskQueueRunner',
        'planAndRunTaskOrchestration',
        'queueTaskOrchestrationAndStart',
        'loadTaskRunDetail',
        'selectTaskRun',
        'retryTaskRunFromUi',
        'cancelTaskRunFromUi',
        'continueTaskThreadFromUi',
        'taskOrchestrationHasLiveActivity',
        'stopTaskOrchestrationPolling',
        'syncTaskOrchestrationPolling',
        'resetTaskOrchestrationDraft',
        'appendTaskChatMessage',
        'submitTaskOrchestrationChatMessage',
        'appendTaskWorkflowId',
        'openClaudeMdEditor',
        'applyPromptPresetToEditor',
        'applyPromptPresetSelection',
        'buildPromptPresetId',
        'deletePromptPreset',
        'findPromptPresetByName',
        'formatPromptPresetTime',
        'getPromptPresetRenameDraft',
        'normalizePromptPresetName',
        'persistPromptPresets',
        'renamePromptPreset',
        'saveCurrentPromptAsPreset',
        'setPromptPresetRenameDraft',
        'promptsEditorMeta',
        'promptsEditorUndoStack',
        'refreshPromptsPreview',
        'schedulePromptsPreview',
        'schedulePromptsEditorRefresh',
        'setPromptsMobileView',
        'togglePromptsPreviewCollapsed',
        'refreshPromptsChangeAxis',
        'schedulePromptsChangeAxis',
        'jumpToPromptsChangeTick',,
        'applyPromptsToolbarAction',
        'promptsUndo',
        'clearPromptsEditorUndoStack',
        'switchPromptsSubTab',
        'loadPromptsContent',
        'loadPromptsTabContent',
        'openSessionLink',
        'saveNavState',
        'isLocalBridgeExcluded',
        'loadLocalBridgeExcluded',
        'toggleLocalBridgeExcluded',
        'localBridgeCandidateProviders',
        'loadClaudeLocalBridgeStatus',
        'toggleClaudeLocalBridge',
        'toggleClaudeLocalBridgeExcluded',
        'isClaudeLocalBridgeExcluded',
        'claudeLocalBridgeCandidateProviders',
        'claudeLocalBridgeConfigured',
        'syncClaudeBridgeProviders',
        'rememberDeletedClaudeSettingsImport',
        'applyCurrentClaudeConfigSilently',
        'selectClaudeFallbackConfigName',
        'deleteClaudeProviderCacheRef',
        'syncProviderCacheRecords',
        'toggleAddClaudeConfigKey',
        'toggleAddProviderKey',
        'toggleEditClaudeConfigKey',
        'toggleEditProviderKey',
        'isToolConfigWriteAllowed',
        'toolConfigPermissionStatusLabel',
        'setToolConfigPermission',
        'opencodeProviderCatalog',
        'opencodeModelCatalogForProvider',
        'refreshKilocodeSelectionFromSummary',
        'loadKilocodeConfig',
        'saveKilocodeConfig',
        'hasKilocodeStoredKey',
        'kilocodeConfigSignature',
        'normalizeKilocodeProviderNameForUi',
        'selectKilocodeProvider',
        'autoSaveKilocodeConfig',
        'startKilocode',
        'fillOpencodeProvider',
        'refreshOpencodeSelectionFromSummary',
        'loadOpencodeConfig',
        'parseOpencodeImportContent',
        'handleOpencodeImportChange',
        'saveOpencodeConfig',
        'applyOpencodeSelection',
        'selectProjectClaudeMdPath',
        'setProjectClaudeMdPathManual',
        'loadProjectPathOptions',
        'scrollSessionsUsageDayIntoView'
    ];
    allowedExtraCurrentMethodKeys.push(
        'hasNativeAppUpdateDownload',
        'downloadAppUpdate',
        'retryAppUpdateDownloadCheck',
        'toggleUsageRecords',
        'loadUsageRecords',
        'formatUsageRecordCount',
        'normalizePackageVersion',
        'comparePackageVersions',
        'isAppUpdateAvailable',
        'isAppVersionStatusVisible',
        'appVersionStatusKind',
        'appUpdateNoticeText',
        'appUpdateNoticeMeta',
        'appVersionStatusTitle',
        'handleAppVersionStatusClick',
        'loadAppVersionStatus',
        'openAppUpdateDocs',
        'hasActiveSessionFilters',
        'getSessionFilterChips',
        'clearSessionFilterChip',
        'buildSessionPreviewQueryTokens',
        'submitSessionPreviewSearch',
        'clearSessionPreviewSearch',
        'resetSessionPreviewSearchNav',
        'findSessionMatchMessageIndex',
        'scrollSessionMessageIntoView',
        'flashSessionMessageKey',
        'revealSessionMatchPosition',
        'stepSessionMatchNav',
        'getSessionPreviewScrollContainer',
        'scrollSessionPreviewToTop',
        'scrollSessionPreviewToBottom',
        'getResumeCommandTitle',
        'copySessionLink',
        'normalizeSessionTrashRetentionDays',
        'setSessionTrashRetentionDays',
        'resetConfigTemplateDiffState',
        'onConfigTemplateContentInput',
        'buildConfigTemplateDiffFingerprint',
        'prepareConfigTemplateDiff',
        'hasConfigTemplateDiffChanges',
        'normalizeConfigTemplateDiffConfirmEnabled',
        'setConfigTemplateDiffConfirmEnabled',
        'extractClaudeResumeKeyFromFilePath',
        'openClaudeConfigTemplateEditor',
        'applyClaudeLocalBridge',
        'loadPluginsOverview',
        'selectPlugin',
        'createPromptTemplate',
        'selectPromptTemplate',
        'resetPromptVariableValues',
        'setPromptVariableValue',
        'copyRenderedPrompt',
        'savePromptTemplate',
        'duplicatePromptTemplate',
        'deletePromptTemplate',
        'exportPromptTemplates',
        'triggerPromptTemplatesImport',
        'handlePromptTemplatesImportChange',
        'onPromptComposerInput',
        'resetPromptComposerVarValues',
        'focusPromptComposerFirstMissingVar',
        'selectPromptComposerTemplate',
        'onPromptComposerKeydown',
        'onPromptComposerPickerKeydown',
        'openPromptComposerPicker',
        'closePromptComposerPicker',
        'usePromptTemplateInComposer',
        'resetPromptComposer',
        'setPromptComposerVarValue',
        'copyPromptComposerRendered',
        'copyTextToolsOutput',
        'refreshFileSharing',
        'selectFileSharingItems',
        'runFileSharingAction',
        'uploadFileSharingItems',
        'removeFileSharingBatch',
        'fileSharingDownloadUrl',
        'copyFileSharingLink',
        'switchPluginsTab',
        'onPluginsTabPointerDown',
        'onPluginsTabClick',
        'isPluginsIdNavActive',
        'copySessionsFilterShareUrl',
        'getInstallStatusTarget',
        'isInstallTargetInstalled',
        'shouldShowCliInstallPlaceholder',
        'openCloneClaudeConfigModal',
        'openCloneProviderModal',
        'runProvidersHealthCheck',
        'setSessionSource',
        'highlightQueryText',
        'pasteConfigTemplateContent',
        'pasteAgentsContent',
        'importSingleSkill',
        'openSkillsMenu',
        'isClaudeLocalBridgeDisabled',
        'languageOptions',
        'currentLanguageLabel',
        'openLanguageSettings',
        'isDefaultOpenclawConfig',
        'getClaudeConfigValidation',
        'claudeConfigFieldError',
        'canSubmitClaudeConfig',
        'matchBuiltinClaudeProxyConfigFromSettings',
        'shouldSuppressClaudeSettingsImport',
        'toggleAccordionStep',
        'nextAccordionStep',
        'prevAccordionStep',
        'finishAccordionStep',
        'validateProviderName',
        'validateModelId',
        'getSessionFilePath',
        'copySessionPath',
        'canBuildStandaloneUrl',
        'openProviderCacheModal',
        'closeProviderCacheModal',
        'openProviderCacheAnnouncementModal',
        'closeProviderCacheAnnouncementModal',
        'openProviderCacheDetailsFromAnnouncement',
        'loadProviderCacheRecords',
        'getProviderCacheGroups',
        'getProviderCacheAnnouncementSummary',
        'getProviderCacheAnnouncementGroups',
        'hasProviderCacheExistingFiles',
        'getProviderCacheExistingFiles',
        'getProviderCacheFileKey',
        'getProviderCacheFilePath',
        'getProviderCacheFileSummary',
        'formatProviderCacheFileSize',
        'hasProviderCacheProviders',
        'getProviderCacheFileProviders',
        'getProviderCacheProviderMeta',
        'getProviderCacheProviderText',
        'getProviderCacheRecordText',
        'buildWebUiPreferencesSnapshot',
        'clearLegacyWebUiPreferencesAfterMigration',
        'collectLegacyWebUiPreferencesForMigration',
        'flushWebUiPreferences',
        'hydrateClaudeConfigsFromProviderCache',
        'normalizeStoredClaudeConfigs',
        'applyWebUiPreferences',
        'loadWebUiPreferences',
        'persistWebUiPreferences',
        'toggleSidebarCollapsed',
        'copySessionWorkspaceBrief',
        'notifyBriefCopied',
        'formatTaskNodeOutputText',
        'openTaskOpenAiChatConfig',
        'selectTaskWorkspace',
        'startNewTaskWorkspaceSession',
        'continueTaskWorkspaceSession',
        'getCurrentPromptPresetDefaultName',
        'saveEditorPromptAsPreset',
        'previewTaskPlanFromChat',
        'planAndRunTaskOrchestrationFromChat',
        'getOpenclawConfigSummary',
        'getOpenclawQuickWorkspaceFiles',
        'getOpenclawStatusSummaryItems',
        'openOpenclawQuickWorkspaceFile',
        'applySessionTrashEnabledChange',
        'switchSysPromptScope',
        'switchSysPromptMode',
        'resetSysPromptDiffState',
        'hasSysPromptContentChanged',
        'buildSysPromptDiffFingerprint',
        'loadSystemPrompt',
        'prepareSysPromptDiff',
        'cancelSysPromptEdit',
        'applySystemPrompt',
        'copySysPromptContent',
        'exportSysPromptContent',
        'pasteSysPromptContent',
        'sysPromptContextHint',
        'isSessionBatchSelectable',
        'isSessionSelectedForBatch',
        'toggleSessionSelectionForBatch',
        'enterSessionBatchSelectMode',
        'exitSessionBatchSelectMode',
        'getSelectedBatchCount',
        'getVisibleBatchSelectableCount',
        'isAllVisibleBatchSelected',
        'toggleSelectAllVisibleForBatch',
        'clearSessionBatchSelection',
        'deleteSelectedSessions',
        'isConfigModeVisible',
        'normalizeConfigModeVisibility',
        'setConfigModeVisibility',
        'addPiProviderFromModal',
        'derivePiProviderId',
        'fetchAddingPiRemoteModels',
        'onAddingPiEndpointChange',
        'piFilteredAddingRemoteModels',
        'startPiProviderDraft',
        'resetPiEditorTransientState',
        'fetchPiRemoteModels',
        'piFilteredRemoteModels',
        'addPiRemoteModel',
        'cancelAddPiProviderModal',
        'closePiProviderEditor',
        'confirmDeletePiProvider',
        'loadPiProviders',
        'loadPiSettings',
        'switchPiActiveProvider',
        'loadPiSources',
        'openEditPiProvider',
        'persistPiProvider',
        'piProviderName',
        'piProviderSummary',
        'piParseEditorJsonDraft',
        'piBuildMergedEditorRecord',
        'piProviderPreviewJson',
        'piEditorJsonDraftInput',
        'piProviderUrlTitle',
        'removePiProvider',
        'removePiProviderModel',
        'resetPiProviderEditing',
        'savePiProvider',
        'savePiProviders',
        'piParseFileJsonDraft',
        'loadPiFileJsons',
        'piSettingsJsonInput',
        'piModelsJsonInput',
        'savePiSettingsJson',
        'savePiModelsJson',
        'startAddPiProvider',
        'piProviderTemplateGroups',
        'selectPiProviderTemplate',
        'resetPiProviderTemplateSelection',
        'piRemoteSelectableModels',
        'isPiRemoteChecked',
        'togglePiRemoteChecked',
        'piCheckedRemoteCount',
        'piCreateModelRecord',
        'addSelectedPiRemoteModels',
        'fillPiModelFromCatalog',
        'buildPromptsPathReferenceCacheKey',
        'loadPromptsPathReferences',
        'promptsPathReferenceOptionList',
        'insertPromptPathReference',
        'promptPathFileName',
        'backupCurrentSkills',
        'closeLanguageMenu',
        'exportMarketSelectedSkills',
        'exportSkillSelection',
        'handleLanguageMenuFocusOut',
        'selectLanguage',
        'toggleAllSkillsMarketSelection',
        'toggleLanguageMenu',
        'toggleSkillsMarketSelection'
    );
    const allowedMissingCurrentMethodKeys = [
        'highlightQueryText',
        'copySessionsFilterShareUrl',
        'buildSessionPreviewQueryTokens',
        'submitSessionPreviewSearch',
        'clearSessionPreviewSearch',
        'resetSessionPreviewSearchNav',
        'findSessionMatchMessageIndex',
        'scrollSessionMessageIntoView',
        'flashSessionMessageKey',
        'revealSessionMatchPosition',
        'stepSessionMatchNav',
        'clearPromptsAxisPendingJump',
        'consumePromptsAxisPendingJump',
        'addPiProviderFromModal',
        'promptsEditorUndoStack',
        'applyPromptsToolbarAction',
        'promptsUndo',
        'clearPromptsEditorUndoStack',
        'fetchAddingPiRemoteModels',
        'onAddingPiEndpointChange',
        'piFilteredAddingRemoteModels',
        'convertSession',
        'importDerivedSessionToNative',
        'isDerivedSession',
        'isDerivedSessionId',
        'isImportToNativeAvailable',
        'isSessionConvertAvailable',
        'addPiProviderModel',
        'tryParseJsonValue',
        'isSessionNativeAvailable',
        'openSessionStandalone',
        'closeInstallModal',
        'getFirstNonLocalProviderName',
        'isLocalLikeProvider',
        'loadBuiltinLocalProxyStatus',
        'openInstallModal',
        'onLocalProxyUpstreamChange',
        'cancelScheduledSessionListViewportFill',
        'expandVisibleSessionList',
        'getSessionListRenderSource',
        'onSessionListScroll',
        'primeSessionListRender',
        'resetSessionListRender',
        'scheduleSessionListViewportFill',
        'persistClaudeChatProjectPath',
        'togglePromptsPreview',
        'openClaudeChatFromTaskOrchestration',
        'setSessionListRef',
        'buildDefaultHealthCheckPrompt',
        'openHealthCheckDialog',
        'closeHealthCheckDialog',
        'sendHealthCheckDialogMessage',
        'addPromptTemplateVariable',
        'closePromptTemplateVarModal',
        'confirmAddPromptTemplateVariable',
        'onSessionResumeYoloChange',
        'refreshPromptsHighlight',
        'schedulePromptsHighlight',
        'syncPromptsOverlayScroll'
    ];
    if (parityAgainstHead) {
        const allowedExtraMethodKeySet = new Set(allowedExtraCurrentMethodKeys);
        const allowedMissingMethodKeySet = new Set(allowedMissingCurrentMethodKeys);
        const unexpectedExtraCurrentMethodKeys = extraCurrentMethodKeys.filter((key) => !allowedExtraMethodKeySet.has(key));
        const unexpectedMissingCurrentMethodKeys = missingCurrentMethodKeys.filter((key) => !allowedMissingMethodKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentMethodKeys, [], `unexpected extra method keys against ${parityBaseline.ref}`);
        assert.deepStrictEqual(unexpectedMissingCurrentMethodKeys, [], `unexpected missing method keys against ${parityBaseline.ref}`);
    } else {
        const allowedExtraMethodKeySet = new Set(allowedExtraCurrentMethodKeys);
        const allowedMissingMethodKeySet = new Set(allowedMissingCurrentMethodKeys);
        const unexpectedExtraCurrentMethodKeys = extraCurrentMethodKeys.filter((key) => !allowedExtraMethodKeySet.has(key));
        const unexpectedMissingCurrentMethodKeys = missingCurrentMethodKeys.filter((key) => !allowedMissingMethodKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentMethodKeys, []);
        assert.deepStrictEqual(unexpectedMissingCurrentMethodKeys, []);
    }
    assert.deepStrictEqual(
        currentMethodKeys.filter((key) => !extraCurrentMethodKeys.includes(key)).sort(),
        headMethodKeys.filter((key) => !missingCurrentMethodKeys.includes(key)).sort()
    );
    const currentComputedKeys = Object.keys(currentComputed).sort();
    const headComputedKeys = Object.keys(headComputed).sort();
    const extraCurrentComputedKeys = currentComputedKeys.filter((key) => !headComputedKeys.includes(key)).sort();
    const missingCurrentComputedKeys = headComputedKeys.filter((key) => !currentComputedKeys.includes(key)).sort();
    const allowedExtraCurrentComputedKeys = [
        'promptHistoryComparison',
        'sysHistoryComparison',
        'pluginHistoryComparison',
        'sessionSourceOptions',
        'queryTokens',
        'visibleSessionsList',
        'mainTabKicker',
        'mainTabTitle',
        'mainTabSubtitle',
        'configTemplateDiffHasChanges',
        'pluginsCatalog',
        'pluginsSidebarVisible',
        'pluginsActiveMeta',
        'pluginsActiveAttribution',
        'textToolsList',
        'textToolsOutput',
        'promptTemplatesList',
        'filteredPromptTemplates',
        'promptTemplateDraft',
        'promptTemplateVars',
        'promptTemplateVarValues',
        'renderedPrompt',
        'promptComposerVarValues',
        'promptComposerActiveTemplate',
        'promptComposerParts',
        'promptComposerRendered',
        'promptComposerPickerList',
        'promptComposerMissingVars',
        'promptsContextHint',
        'agentsTokenCount',
        'sysPromptTokenCount',
        'agentsDiffTokenStats',
        'sysPromptDiffTokenStats',
        'sessionUsageDaily',
        'sessionUsageHeatmap',
        'sessionUsageHourlyHeatmap',
        'sessionUsageDailyTableRows',
        'sessionsUsageSelectedDaySummary',
        'sessionsUsageSelectedDay',
        'sessionUsageWave',
        'usageHeroDelta',
        'usageHeroDeltaClass',
        'usageKpiCards',
        'usageWaveHeaderSummary',
        'usageRankedLists',
        'usageCurrentSessionStats',
        'taskOrchestrationSelectedRun',
        'taskOrchestrationSelectedRunNodes',
        'taskOrchestrationActiveQueue',
        'taskOrchestrationEngineLabel',
        'taskOrchestrationWorkbenchVisible',
        'taskOrchestrationWorkspacePath',
        'taskOrchestrationWorkspaceItems',
        'taskOrchestrationWorkspaceQueue',
        'taskOrchestrationWorkspaceRuns',
        'taskOrchestrationWorkspaceSessions',
        'taskOrchestrationQueueStats',
        'taskOrchestrationDraftMetrics',
        'taskOrchestrationDraftChecklist',
        'taskOrchestrationDraftReadiness',
        'taskOrchestrationConversationMessages',
        'displayProviderUrl',
        'isTransformProvider',
        'activeProviderModel',
        'codexModelOptions',
        'codexModelHasList',
        'codexProviderTemplates',
        'providersHealthSummary',
        'providersHealthTone',
        'sessionContextUtilization',
        'isLocalProviderDisabled',
        'sessionTimelineProgressPercent',
        'activeSessionWorkspaceSummary',
        'currentInstalledCommandCards',
        'skillsMarketAllSelected',
        'skillsMarketSelectedCount'
    ];
    const allowedMissingCurrentComputedKeys = [
        'hasLocalAndProxy',
        'isCurrentLocalProvider',
        'localProviderEntry',
        'localProxyListenUrl',
        'localProxyUpstreamOptions',
        'currentClaudeHaikuModel',
        'currentClaudeSonnetModel',
        'currentClaudeOpusModel',
        'currentInstalledCommandCards',
        'usageHeroMainValue',
        'usageHeroSubLabel'
    ];
    if (parityAgainstHead) {
        const allowedExtraComputedKeySet = new Set(allowedExtraCurrentComputedKeys);
        const allowedMissingComputedKeySet = new Set(allowedMissingCurrentComputedKeys);
        const unexpectedExtraCurrentComputedKeys = extraCurrentComputedKeys.filter((key) => !allowedExtraComputedKeySet.has(key));
        const unexpectedMissingCurrentComputedKeys = missingCurrentComputedKeys.filter((key) => !allowedMissingComputedKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentComputedKeys, [], `unexpected extra computed keys against ${parityBaseline.ref}`);
        assert.deepStrictEqual(unexpectedMissingCurrentComputedKeys, [], `unexpected missing computed keys against ${parityBaseline.ref}`);
    } else {
        const allowedExtraComputedKeySet = new Set(allowedExtraCurrentComputedKeys);
        const allowedMissingComputedKeySet = new Set(allowedMissingCurrentComputedKeys);
        const unexpectedExtraCurrentComputedKeys = extraCurrentComputedKeys.filter((key) => !allowedExtraComputedKeySet.has(key));
        const unexpectedMissingCurrentComputedKeys = missingCurrentComputedKeys.filter((key) => !allowedMissingComputedKeySet.has(key));
        assert.deepStrictEqual(unexpectedExtraCurrentComputedKeys, []);
        assert.deepStrictEqual(unexpectedMissingCurrentComputedKeys, []);
    }
    assert.deepStrictEqual(
        currentComputedKeys.filter((key) => !extraCurrentComputedKeys.includes(key)).sort(),
        headComputedKeys.filter((key) => !missingCurrentComputedKeys.includes(key)).sort()
    );
    assert.strictEqual(typeof currentAppOptions.mounted, typeof headAppOptions.mounted);
    assert.strictEqual(typeof currentAppOptions.beforeUnmount, typeof headAppOptions.beforeUnmount);
});

test('switchConfigMode keeps config and navigation behavior aligned with HEAD', () => {
    const currentConfigContext = createSwitchConfigContext();
    currentMethods.switchConfigMode.call(currentConfigContext, 'claude');
    for (const task of currentConfigContext.scheduled) {
        task();
    }

    const headConfigContext = createSwitchConfigContext();
    headMethods.switchConfigMode.call(headConfigContext, 'claude');
    for (const task of headConfigContext.scheduled) {
        task();
    }

    assert.deepStrictEqual({
        configMode: currentConfigContext.configMode,
        calls: currentConfigContext.calls
    }, {
        configMode: headConfigContext.configMode,
        calls: headConfigContext.calls
    });

    const currentNavigationContext = {
        mainTab: 'sessions',
        configMode: 'claude',
        calls: [],
        cancelTouchNavIntentReset() {},
        switchMainTab(tab) {
            this.calls.push(['switchMainTab', tab]);
        }
    };
    currentMethods.switchConfigMode.call(currentNavigationContext, 'invalid-mode');

    const headNavigationContext = {
        mainTab: 'sessions',
        configMode: 'claude',
        calls: [],
        cancelTouchNavIntentReset() {},
        switchMainTab(tab) {
            this.calls.push(['switchMainTab', tab]);
        }
    };
    headMethods.switchConfigMode.call(headNavigationContext, 'invalid-mode');

    assert.deepStrictEqual({
        configMode: currentNavigationContext.configMode,
        calls: currentNavigationContext.calls
    }, {
        configMode: headNavigationContext.configMode,
        calls: headNavigationContext.calls
    });
});

test('loadAll keeps success transitions aligned with HEAD and stops after startup status failure', async () => {
    const successStatus = {
        provider: 'remote-provider',
        model: 'gpt-4.1',
        serviceTier: 'standard',
        modelReasoningEffort: 'medium',
        modelContextWindow: 210000,
        modelAutoCompactTokenLimit: 180000,
        configReady: false,
        initNotice: true
    };
    const successList = {
        providers: ['remote-provider', 'backup-provider']
    };

    const currentSuccessContext = createLoadAllContext();
    const currentSuccess = await runWithFetch(async (action) => {
        if (action === 'status') return successStatus;
        if (action === 'list') return successList;
        throw new Error(`Unexpected action: ${action}`);
    }, () => currentMethods.loadAll.call(currentSuccessContext));

    const headSuccessContext = createLoadAllContext();
    const headSuccess = await runWithFetch(async (action) => {
        if (action === 'status') return successStatus;
        if (action === 'list') return successList;
        throw new Error(`Unexpected action: ${action}`);
    }, () => headMethods.loadAll.call(headSuccessContext));

    const normalizeLoadAllCalls = (calls) => (Array.isArray(calls) ? calls.filter((item) => item && item.action !== 'install-status') : []);

    assert.deepStrictEqual({
        calls: normalizeLoadAllCalls(currentSuccess.calls),
        snapshot: {
            loading: currentSuccessContext.loading,
            initError: currentSuccessContext.initError,
            currentProvider: currentSuccessContext.currentProvider,
            currentModel: currentSuccessContext.currentModel,
            serviceTier: currentSuccessContext.serviceTier,
            modelReasoningEffort: currentSuccessContext.modelReasoningEffort,
            modelContextWindowInput: currentSuccessContext.modelContextWindowInput,
            modelAutoCompactTokenLimitInput: currentSuccessContext.modelAutoCompactTokenLimitInput,
            providersList: currentSuccessContext.providersList,
            messages: currentSuccessContext.messages,
            calls: normalizeLoadAllCalls(currentSuccessContext.calls)
        }
    }, {
        calls: normalizeLoadAllCalls(headSuccess.calls),
        snapshot: {
            loading: headSuccessContext.loading,
            initError: headSuccessContext.initError,
            currentProvider: headSuccessContext.currentProvider,
            currentModel: headSuccessContext.currentModel,
            serviceTier: headSuccessContext.serviceTier,
            modelReasoningEffort: headSuccessContext.modelReasoningEffort,
            modelContextWindowInput: headSuccessContext.modelContextWindowInput,
            modelAutoCompactTokenLimitInput: headSuccessContext.modelAutoCompactTokenLimitInput,
            providersList: headSuccessContext.providersList,
            messages: headSuccessContext.messages,
            calls: normalizeLoadAllCalls(headSuccessContext.calls)
        }
    });

    const currentFailureContext = createLoadAllContext();
    const currentFailure = await runWithFetch(async (action) => {
        if (action === 'status') {
            throw new Error('offline');
        }
        if (action === 'list') {
            return successList;
        }
        throw new Error(`Unexpected action: ${action}`);
    }, () => currentMethods.loadAll.call(currentFailureContext));

    assert.deepStrictEqual(currentFailure.calls.map(({ action }) => action), ['status']);
    assert.deepStrictEqual({
        loading: currentFailureContext.loading,
        initError: currentFailureContext.initError,
        providersList: currentFailureContext.providersList,
        messages: currentFailureContext.messages,
        calls: currentFailureContext.calls.filter(([name]) => name !== 'loadModelsForProvider')
    }, {
        loading: false,
        initError: '连接失败: offline',
        providersList: [],
        messages: [],
        calls: []
    });
    assert.ok(!currentFailureContext.calls.some(([name]) => name === 'loadModelsForProvider'));
    assert.ok(!currentFailureContext.calls.some(([name]) => name === 'loadCodexAuthProfiles'));
});

test('session trash list helpers stay aligned with HEAD for prepend and pagination', () => {
    const newTrashItem = {
        trashId: 'fresh-1',
        title: 'fresh-1'
    };

    const currentPrependContext = createSessionTrashContext(currentMethods);
    currentMethods.prependSessionTrashItem.call(currentPrependContext, newTrashItem);

    const headPrependContext = createSessionTrashContext(headMethods);
    headMethods.prependSessionTrashItem.call(headPrependContext, newTrashItem);

    assert.deepStrictEqual({
        sessionTrashItems: currentPrependContext.sessionTrashItems,
        sessionTrashVisibleCount: currentPrependContext.sessionTrashVisibleCount,
        sessionTrashTotalCount: currentPrependContext.sessionTrashTotalCount
    }, {
        sessionTrashItems: headPrependContext.sessionTrashItems,
        sessionTrashVisibleCount: headPrependContext.sessionTrashVisibleCount,
        sessionTrashTotalCount: headPrependContext.sessionTrashTotalCount
    });

    const currentPaginationContext = createSessionTrashContext(currentMethods);
    currentPaginationContext.sessionTrashItems = Array.from({ length: 230 }, (_, index) => ({ trashId: `item-${index}` }));
    currentPaginationContext.sessionTrashVisibleCount = 0;
    currentMethods.resetSessionTrashVisibleCount.call(currentPaginationContext);
    currentMethods.loadMoreSessionTrashItems.call(currentPaginationContext);

    const headPaginationContext = createSessionTrashContext(headMethods);
    headPaginationContext.sessionTrashItems = Array.from({ length: 230 }, (_, index) => ({ trashId: `item-${index}` }));
    headPaginationContext.sessionTrashVisibleCount = 0;
    headMethods.resetSessionTrashVisibleCount.call(headPaginationContext);
    headMethods.loadMoreSessionTrashItems.call(headPaginationContext);

    assert.deepStrictEqual({
        sessionTrashVisibleCount: currentPaginationContext.sessionTrashVisibleCount
    }, {
        sessionTrashVisibleCount: headPaginationContext.sessionTrashVisibleCount
    });
});

test('loadSessionTrash keeps request queuing and failure handling aligned with HEAD', async () => {
    const currentQueueContext = createSessionTrashContext(currentMethods);
    currentQueueContext.sessionTrashLoading = true;
    await currentMethods.loadSessionTrash.call(currentQueueContext, { forceRefresh: true });

    const headQueueContext = createSessionTrashContext(headMethods);
    headQueueContext.sessionTrashLoading = true;
    await headMethods.loadSessionTrash.call(headQueueContext, { forceRefresh: true });

    assert.deepStrictEqual({
        sessionTrashPendingOptions: currentQueueContext.sessionTrashPendingOptions
    }, {
        sessionTrashPendingOptions: headQueueContext.sessionTrashPendingOptions
    });

    const successItems = [
        { trashId: 'fresh-1', title: 'fresh-1' },
        { trashId: 'fresh-2', title: 'fresh-2' },
        { trashId: 'fresh-3', title: 'fresh-3' }
    ];

    const currentSuccessContext = createSessionTrashContext(currentMethods);
    const currentSuccess = await runWithFetch(async (action) => {
        if (action !== 'list-session-trash') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            items: successItems,
            totalCount: 7
        };
    }, () => currentMethods.loadSessionTrash.call(currentSuccessContext, { forceRefresh: true }));

    const headSuccessContext = createSessionTrashContext(headMethods);
    const headSuccess = await runWithFetch(async (action) => {
        if (action !== 'list-session-trash') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            items: successItems,
            totalCount: 7
        };
    }, () => headMethods.loadSessionTrash.call(headSuccessContext, { forceRefresh: true }));

    const normalizedCurrentCalls = currentSuccess.calls.map((call) => {
        if (call.action === 'list-session-trash' && call.params) {
            const { retentionDays, ...rest } = call.params;
            return { action: call.action, params: rest };
        }
        return call;
    });
    assert.deepStrictEqual({
        calls: normalizedCurrentCalls,
        snapshot: {
            sessionTrashItems: currentSuccessContext.sessionTrashItems,
            sessionTrashVisibleCount: currentSuccessContext.sessionTrashVisibleCount,
            sessionTrashTotalCount: currentSuccessContext.sessionTrashTotalCount,
            sessionTrashCountLoadedOnce: currentSuccessContext.sessionTrashCountLoadedOnce,
            sessionTrashLoadedOnce: currentSuccessContext.sessionTrashLoadedOnce,
            sessionTrashLastLoadFailed: currentSuccessContext.sessionTrashLastLoadFailed,
            messages: currentSuccessContext.messages
        }
    }, {
        calls: headSuccess.calls.map((call) => {
            if (call.action === 'list-session-trash' && call.params) {
                const { retentionDays, ...rest } = call.params;
                return { action: call.action, params: rest };
            }
            return call;
        }),
        snapshot: {
            sessionTrashItems: headSuccessContext.sessionTrashItems,
            sessionTrashVisibleCount: headSuccessContext.sessionTrashVisibleCount,
            sessionTrashTotalCount: headSuccessContext.sessionTrashTotalCount,
            sessionTrashCountLoadedOnce: headSuccessContext.sessionTrashCountLoadedOnce,
            sessionTrashLoadedOnce: headSuccessContext.sessionTrashLoadedOnce,
            sessionTrashLastLoadFailed: headSuccessContext.sessionTrashLastLoadFailed,
            messages: headSuccessContext.messages
        }
    });

    const currentFailureContext = createSessionTrashContext(currentMethods);
    const currentFailure = await runWithFetch(async (action) => {
        if (action !== 'list-session-trash') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            error: 'trash-backend-error'
        };
    }, () => currentMethods.loadSessionTrash.call(currentFailureContext, { forceRefresh: false }));

    const headFailureContext = createSessionTrashContext(headMethods);
    const headFailure = await runWithFetch(async (action) => {
        if (action !== 'list-session-trash') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            error: 'trash-backend-error'
        };
    }, () => headMethods.loadSessionTrash.call(headFailureContext, { forceRefresh: false }));

    const normalizedFailureCalls = currentFailure.calls.map((call) => {
        if (call.action === 'list-session-trash' && call.params) {
            const { retentionDays, ...rest } = call.params;
            return { action: call.action, params: rest };
        }
        return call;
    });
    assert.deepStrictEqual({
        calls: normalizedFailureCalls,
        snapshot: {
            sessionTrashItems: currentFailureContext.sessionTrashItems,
            sessionTrashVisibleCount: currentFailureContext.sessionTrashVisibleCount,
            sessionTrashTotalCount: currentFailureContext.sessionTrashTotalCount,
            sessionTrashLoadedOnce: currentFailureContext.sessionTrashLoadedOnce,
            sessionTrashLastLoadFailed: currentFailureContext.sessionTrashLastLoadFailed,
            messages: currentFailureContext.messages
        }
    }, {
        calls: headFailure.calls.map((call) => {
            if (call.action === 'list-session-trash' && call.params) {
                const { retentionDays, ...rest } = call.params;
                return { action: call.action, params: rest };
            }
            return call;
        }),
        snapshot: {
            sessionTrashItems: headFailureContext.sessionTrashItems,
            sessionTrashVisibleCount: headFailureContext.sessionTrashVisibleCount,
            sessionTrashTotalCount: headFailureContext.sessionTrashTotalCount,
            sessionTrashLoadedOnce: headFailureContext.sessionTrashLoadedOnce,
            sessionTrashLastLoadFailed: headFailureContext.sessionTrashLastLoadFailed,
            messages: headFailureContext.messages
        }
    });
});

test('loadOpenclawConfigFromFile keeps fallback and draft-preservation behavior aligned with HEAD', async () => {
    const currentFallbackContext = createOpenclawContext();
    const currentFallback = await runWithFetch(async (action) => {
        if (action !== 'get-openclaw-config') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            path: '/tmp/openclaw.json5',
            exists: false,
            lineEnding: '\r\n',
            content: ''
        };
    }, () => currentMethods.loadOpenclawConfigFromFile.call(currentFallbackContext, {
        silent: false,
        force: true,
        fallbackToTemplate: true
    }));

    const headFallbackContext = createOpenclawContext();
    const headFallback = await runWithFetch(async (action) => {
        if (action !== 'get-openclaw-config') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            path: '/tmp/openclaw.json5',
            exists: false,
            lineEnding: '\r\n',
            content: ''
        };
    }, () => headMethods.loadOpenclawConfigFromFile.call(headFallbackContext, {
        silent: false,
        force: true,
        fallbackToTemplate: true
    }));

    assert.deepStrictEqual({
        calls: currentFallback.calls,
        snapshot: {
            openclawEditing: currentFallbackContext.openclawEditing,
            openclawFileLoading: currentFallbackContext.openclawFileLoading,
            openclawConfigPath: currentFallbackContext.openclawConfigPath,
            openclawConfigExists: currentFallbackContext.openclawConfigExists,
            openclawLineEnding: currentFallbackContext.openclawLineEnding,
            syncCalls: currentFallbackContext.syncCalls,
            messages: currentFallbackContext.messages
        }
    }, {
        calls: headFallback.calls,
        snapshot: {
            openclawEditing: headFallbackContext.openclawEditing,
            openclawFileLoading: headFallbackContext.openclawFileLoading,
            openclawConfigPath: headFallbackContext.openclawConfigPath,
            openclawConfigExists: headFallbackContext.openclawConfigExists,
            openclawLineEnding: headFallbackContext.openclawLineEnding,
            syncCalls: headFallbackContext.syncCalls,
            messages: headFallbackContext.messages
        }
    });

    const currentDraftContext = createOpenclawContext();
    currentDraftContext.openclawEditing.content = 'draft-content';
    await runWithFetch(async (action) => {
        if (action !== 'get-openclaw-config') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            path: '/tmp/openclaw.json5',
            exists: true,
            lineEnding: '\n',
            content: 'file-content'
        };
    }, () => currentMethods.loadOpenclawConfigFromFile.call(currentDraftContext, {
        silent: true,
        force: false
    }));

    const headDraftContext = createOpenclawContext();
    headDraftContext.openclawEditing.content = 'draft-content';
    await runWithFetch(async (action) => {
        if (action !== 'get-openclaw-config') {
            throw new Error(`Unexpected action: ${action}`);
        }
        return {
            path: '/tmp/openclaw.json5',
            exists: true,
            lineEnding: '\n',
            content: 'file-content'
        };
    }, () => headMethods.loadOpenclawConfigFromFile.call(headDraftContext, {
        silent: true,
        force: false
    }));

    assert.deepStrictEqual({
        openclawEditing: currentDraftContext.openclawEditing,
        messages: currentDraftContext.messages
    }, {
        openclawEditing: headDraftContext.openclawEditing,
        messages: headDraftContext.messages
    });
});

test('share, copy, and standalone helpers remain aligned with HEAD', async () => {
    assert.strictEqual(
        currentMethods.buildClaudeImportedConfigName.call({}, 'https://example.com:8443/v1'),
        headMethods.buildClaudeImportedConfigName.call({}, 'https://example.com:8443/v1')
    );
    const standaloneGlobals = {
        window: {
            location: {
                origin: 'http://127.0.0.1:3737'
            }
        }
    };
    const currentStandaloneUrl = await withGlobalOverrides(standaloneGlobals, () => currentMethods.buildSessionStandaloneUrl.call({}, {
        source: 'claude',
        sessionId: 'sess-1',
        filePath: '/tmp/chat.jsonl'
    }));
    const headStandaloneUrl = await withGlobalOverrides(standaloneGlobals, () => headMethods.buildSessionStandaloneUrl.call({}, {
        source: 'claude',
        sessionId: 'sess-1',
        filePath: '/tmp/chat.jsonl'
    }));
    assert.strictEqual(currentStandaloneUrl, headStandaloneUrl);

    const currentInstallEnv = createClipboardEnvironment();
    const currentInstallContext = createCopyActionContext(currentMethods);
    await withGlobalOverrides(currentInstallEnv.globals, () => currentMethods.copyInstallCommand.call(currentInstallContext, 'npm install codexmate'));

    const headInstallEnv = createClipboardEnvironment();
    const headInstallContext = createCopyActionContext(headMethods);
    await withGlobalOverrides(headInstallEnv.globals, () => headMethods.copyInstallCommand.call(headInstallContext, 'npm install codexmate'));

    assert.deepStrictEqual({
        clipboardWrites: currentInstallEnv.clipboardWrites,
        messages: currentInstallContext.messages
    }, {
        clipboardWrites: headInstallEnv.clipboardWrites,
        messages: headInstallContext.messages
    });

    const currentResumeEnv = createClipboardEnvironment();
    const currentResumeContext = createCopyActionContext(currentMethods);
    await withGlobalOverrides(currentResumeEnv.globals, () => currentMethods.copyResumeCommand.call(currentResumeContext, {
        source: 'codex',
        sessionId: 'sess-2'
    }));

    const headResumeEnv = createClipboardEnvironment();
    const headResumeContext = createCopyActionContext(headMethods);
    await withGlobalOverrides(headResumeEnv.globals, () => headMethods.copyResumeCommand.call(headResumeContext, {
        source: 'codex',
        sessionId: 'sess-2'
    }));

    assert.deepStrictEqual({
        clipboardWrites: currentResumeEnv.clipboardWrites,
        messages: currentResumeContext.messages
    }, {
        clipboardWrites: headResumeEnv.clipboardWrites,
        messages: headResumeContext.messages
    });

    const currentProviderContext = createCopyActionContext(currentMethods);
    const currentProviderEnv = createClipboardEnvironment();
    const currentProvider = await withGlobalOverrides({
        ...currentProviderEnv.globals,
        fetch: createJsonFetchHarness(async (action) => {
            if (action !== 'export-provider') {
                throw new Error(`Unexpected action: ${action}`);
            }
            return {
                payload: {
                    name: 'demo-provider',
                    baseUrl: 'https://provider.example.com',
                    apiKey: 'provider-secret',
                    model: 'gpt-4.1'
                }
            };
        }).fetch
    }, () => currentMethods.copyProviderShareCommand.call(currentProviderContext, {
        name: 'demo-provider'
    }));

    const headProviderContext = createCopyActionContext(headMethods);
    const headProviderEnv = createClipboardEnvironment();
    const headProvider = await withGlobalOverrides({
        ...headProviderEnv.globals,
        fetch: createJsonFetchHarness(async (action) => {
            if (action !== 'export-provider') {
                throw new Error(`Unexpected action: ${action}`);
            }
            return {
                payload: {
                    name: 'demo-provider',
                    baseUrl: 'https://provider.example.com',
                    apiKey: 'provider-secret',
                    model: 'gpt-4.1'
                }
            };
        }).fetch
    }, () => headMethods.copyProviderShareCommand.call(headProviderContext, {
        name: 'demo-provider'
    }));

    assert.deepStrictEqual(currentProvider, headProvider);
    assert.deepStrictEqual(currentProviderEnv.clipboardWrites, [
        "npm start -- add demo-provider https://provider.example.com provider-secret && npm start -- switch demo-provider && npm start -- use gpt-4.1"
    ]);
    assert.deepStrictEqual(currentProviderContext.providerShareLoading, headProviderContext.providerShareLoading);
    assert.deepStrictEqual(currentProviderContext.messages, headProviderContext.messages);

    const currentClaudeContext = createCopyActionContext(currentMethods);
    const currentClaudeEnv = createClipboardEnvironment();
    await withGlobalOverrides({
        ...currentClaudeEnv.globals,
        fetch: createJsonFetchHarness(async (action) => {
            if (action !== 'export-claude-share') {
                throw new Error(`Unexpected action: ${action}`);
            }
            return {
                payload: {
                    baseUrl: 'https://claude.example.com',
                    apiKey: 'claude-secret',
                    model: 'claude-3-7'
                }
            };
        }).fetch
    }, () => currentMethods.copyClaudeShareCommand.call(currentClaudeContext, 'shared'));

    const headClaudeContext = createCopyActionContext(headMethods);
    const headClaudeEnv = createClipboardEnvironment();
    await withGlobalOverrides({
        ...headClaudeEnv.globals,
        fetch: createJsonFetchHarness(async (action) => {
            if (action !== 'export-claude-share') {
                throw new Error(`Unexpected action: ${action}`);
            }
            return {
                payload: {
                    baseUrl: 'https://claude.example.com',
                    apiKey: 'claude-secret',
                    model: 'claude-3-7'
                }
            };
        }).fetch
    }, () => headMethods.copyClaudeShareCommand.call(headClaudeContext, 'shared'));

    assert.deepStrictEqual(currentClaudeEnv.clipboardWrites, [
        "npm start -- claude https://claude.example.com claude-secret claude-3-7"
    ]);
    assert.deepStrictEqual(currentClaudeContext.claudeShareLoading, headClaudeContext.claudeShareLoading);
    assert.deepStrictEqual(currentClaudeContext.messages, headClaudeContext.messages);
});

test('downloadTextFile keeps parity and activeSessionVisibleMessages keeps the initial preview batch before priming completes', async () => {
    const currentDownloadEnv = createDownloadEnvironment();
    await withGlobalOverrides(currentDownloadEnv.globals, () => currentMethods.downloadTextFile.call({}, 'notes.md', 'payload', 'text/plain'));

    const headDownloadEnv = createDownloadEnvironment();
    await withGlobalOverrides(headDownloadEnv.globals, () => headMethods.downloadTextFile.call({}, 'notes.md', 'payload', 'text/plain'));

    assert.deepStrictEqual(currentDownloadEnv.snapshot(), headDownloadEnv.snapshot());

    const currentVisible = currentComputed.activeSessionVisibleMessages.call({
        mainTab: 'sessions',
        sessionPreviewRenderEnabled: true,
        activeSessionMessages: Array.from({ length: 12 }, (_, index) => ({ id: index + 1 })),
        sessionPreviewInitialBatchSize: 4,
        sessionPreviewVisibleCount: 0
    });
    assert.deepStrictEqual(currentVisible, [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
});

test('system prompt download uses UTF-8 BOM', async () => {
    const env = createDownloadEnvironment();
    await withGlobalOverrides(env.globals, () => currentMethods.exportSysPromptContent.call({
        sysPromptContent: '中文提示词', sysPromptMode: 'system', downloadTextFile: currentMethods.downloadTextFile
    }));
    assert.deepStrictEqual(env.snapshot().createdBlobs, [{
        parts: ['\uFEFF中文提示词'], type: 'text/markdown;charset=utf-8'
    }]);
});


test('Pi dynamic file state and methods retain explicit defaults in the bundled app', () => {
    const state = currentAppOptions.data();
    assert.strictEqual(state.sysPromptFileName, '');
    assert.deepStrictEqual(state.sysPromptFiles, []);
    assert.strictEqual(state.sysPromptFilesLoading, false);
    assert.strictEqual(state.sysPromptFileMissing, false);
    for (const name of ['currentSysPromptFileName', 'loadSystemPromptFiles', 'switchSysPromptFileName']) {
        assert.strictEqual(typeof currentMethods[name], 'function', name);
    }
});
