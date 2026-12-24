import { sharedKnowledgeMixin } from './modules/shared-knowledge.mjs';
import { modelTestMixin } from './modules/model-test.mjs';
import { configChangeMixin } from './modules/app.methods.config-changes.mjs';
import { threadHandoffMixin } from './modules/thread-handoff.mjs';
import { sessionFeaturesMixin } from './modules/session-features.mjs';
import {
    DEFAULT_MODEL_AUTO_COMPACT_TOKEN_LIMIT,
    DEFAULT_MODEL_CONTEXT_WINDOW,
    DEFAULT_OPENCLAW_TEMPLATE,
    SESSION_TRASH_PAGE_SIZE
} from './modules/app.constants.mjs';
import { createAppComputed } from './modules/app.computed.index.mjs';
import { createAppMethods } from './modules/app.methods.index.mjs';
import { installWebUiUrlCanonicalization } from './modules/sessions-filters-url.mjs';

document.addEventListener('DOMContentLoaded', () => {
    installWebUiUrlCanonicalization();
    if (typeof Vue === 'undefined') {
        console.error('Vue 库未能在 DOMContentLoaded 触发前加载完成。');
        const fallbackTarget = document.querySelector('#app') || document.querySelector('[v-cloak]');
        if (fallbackTarget) {
            fallbackTarget.removeAttribute('v-cloak');
            fallbackTarget.classList.remove('v-cloak');
            fallbackTarget.innerHTML = '';
            const notice = document.createElement('div');
            notice.className = 'fallback-message';
            notice.textContent = 'Web UI 加载失败：Vue 未加载。请检查网络或刷新页面。';
            fallbackTarget.appendChild(notice);
        }
        return;
    }

    const { createApp } = Vue;
    const showFatalErrorOverlay = (label, message, stack, extra) => {
        try {
            const target = document.querySelector('#app') || document.body;
            const pre = document.createElement('pre');
            pre.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:#900;color:#fff;padding:12px;white-space:pre-wrap;font-size:12px;z-index:9999;';
            pre.textContent = '[' + label + '] ' + (message || '') + '\n' + (stack || '') + (extra ? '\n' + extra : '');
            target.appendChild(pre);
        } catch (_) {}
    };
    window.addEventListener('error', (event) => {
        console.error('[window error]', event.message, event.filename, event.lineno, event.colno, event.error);
        try {
            const target = document.querySelector('#app') || document.body;
            const pre = document.createElement('pre');
            pre.style.cssText = 'position:fixed;bottom:60px;left:0;right:0;background:#b00;color:#fff;padding:12px;white-space:pre-wrap;font-size:12px;z-index:9999;';
            pre.textContent = '[window error] ' + (event.message || '') + '\n' + ((event.error && event.error.stack) || (event.filename + ':' + event.lineno + ':' + event.colno));
            target.appendChild(pre);
        } catch (_) {}
    });
    window.addEventListener('unhandledrejection', (event) => {
        console.error('[unhandled rejection]', event.reason);
        try {
            const target = document.querySelector('#app') || document.body;
            const pre = document.createElement('pre');
            pre.style.cssText = 'position:fixed;bottom:120px;left:0;right:0;background:#b00;color:#fff;padding:12px;white-space:pre-wrap;font-size:12px;z-index:9999;';
            pre.textContent = '[unhandled rejection] ' + (event.reason && event.reason.message ? event.reason.message : String(event.reason)) + '\n' + ((event.reason && event.reason.stack) || '');
            target.appendChild(pre);
        } catch (_) {}
    });

    const appOptions = {
        mixins: [threadHandoffMixin, configChangeMixin, sharedKnowledgeMixin],
        data() {
            return {
                workflowDefinitions: [], workflowRuns: [], workflowId: 'diagnose-config',
                workflowInput: '{}', workflowAllowWrite: false, workflowBusy: false, workflowError: '',
                workflowTimer: null,
                lang: 'zh',
                languageMenuOpen: false,
                appVersion: '',
                mainTab: 'dashboard',
                navigationReady: false,
                configMode: 'codex',
                currentProvider: '',
                currentModel: '',
                currentModels: {},
                codexCommittedSelection: null,
                serviceTier: 'fast',
                modelReasoningEffort: 'medium',
                modelContextWindowInput: String(DEFAULT_MODEL_CONTEXT_WINDOW),
                modelAutoCompactTokenLimitInput: String(DEFAULT_MODEL_AUTO_COMPACT_TOKEN_LIMIT),
                editingCodexBudgetField: '',
                providersList: [],
                localBridgeExcluded: [],
                claudeLocalBridgeExcluded: [],
                models: [],
                codexModelsLoading: false,
                modelsSource: 'remote',
                codexModelsWarning: '',
                modelsHasCurrent: true,
                claudeModels: [],
                claudeModelsSource: 'idle',
                claudeModelsHasCurrent: true,
                claudeModelsLoading: false,
                codexModelsRequestSeq: 0,
                claudeModelsRequestSeq: 0,
                loading: true,
                initError: '',
                message: '',
                messageType: '',
                showAddModal: false,
                showEditModal: false,
                showAddProviderKey: false,
                showEditProviderKey: false,
                showModelModal: false,
                showModelListModal: false,
                showClaudeConfigModal: false,
                showEditConfigModal: false,
                showAddClaudeConfigKey: false,
                showEditClaudeConfigKey: false,
                showOpenclawConfigModal: false,
                showConfigTemplateModal: false,
                showAgentsModal: false,
                promptsSubTab: 'codex',
                promptsPreviewEnabled: true,
                promptsPreviewCollapsed: true,
                promptsOutlineCollapsed: false,
                agentsChangeAxis: { mode: 'edit', ticks: [], truncated: false, totalLines: 0, added: 0, removed: 0 },
                sysChangeAxis: { mode: 'edit', ticks: [], truncated: false, totalLines: 0, added: 0, removed: 0 },
                promptsMobileView: 'edit',
                promptsPreviewLibsMissing: false,
                promptsPathReferencePaths: {},
                promptsPathReferenceLoading: false,
                promptsPathReferenceCacheKey: '',
                agentsPreviewHtml: '',
                sysPromptPreviewHtml: '',
                agentsPreviewHeadings: [],
                sysPreviewHeadings: [],
                projectClaudeMdPath: '',
                promptHistoryVisible: false,
                promptHistoryLoading: false,
                promptHistoryBucket: '',
                promptHistoryItems: [],
                promptHistoryPreviewId: '',
                promptHistoryPreviewContent: '',
                promptHistoryError: '',
                promptPresets: [],
                selectedPromptPresetId: '',
                promptPresetNameDraft: '',
                promptPresetRenameDraft: {},
                promptPresetSaving: false,
                __skipNextPromptsSubTabLoad: false,
                projectPathOptions: [],
                projectPathOptionsLoading: false,
                showSkillsModal: false,
                showHealthCheckModal: false,
                showProviderCacheModal: false,
                showProviderCacheAnnouncementModal: false,
                hasReadSideAnnouncement: false,
                showCodexBridgePoolModal: false,
                showClaudeBridgePoolModal: false,
                showWebhookModal: false,
                piProviders: {},
                piProviderIds: [],
                editingPiProvider: null,
                showAddPiProviderModal: false,
                piProviderLoading: false,
                piSaving: false,
                piRemoteModels: [],
                piRemoteModelsLoading: false,
                piRemoteModelError: '',
                piModelSearch: '',
                piProviderPickerQuery: '',
                piSelectedProviderTemplate: '',
                piRemoteChecked: {},
                piCatalogFillIndex: -1,
                piCatalogFillError: '',
                piActiveProvider: '',
                piActiveModel: '',
                piShowKey: false,
                piSettingsJsonDraft: '',
                piSettingsJsonError: '',
                piModelsJsonDraft: '',
                piModelsJsonError: '',
                piFileJsonSaving: false,
                piHistoryTarget: '',
                piHistoryLoading: false,
                piHistoryItems: [],
                piHistoryPreviewId: '',
                piHistoryPreviewContent: '',
                piHistoryError: '',
                piHistoryApplying: false,
                // Plugins
                pluginsActiveId: 'prompt-templates',
                pluginsLoading: false,
                pluginsError: '',
                textToolsActiveToolId: '',
                textToolsInput: '',
                fileSharingBatches: [],
                fileSharingPending: null,
                fileSharingBusy: false,
                fileSharingError: '',
                promptTemplatesListRaw: [],
                promptTemplatesLoadedOnce: false,
                promptTemplatesKeyword: '',
                promptTemplateSelectedId: '',
                promptTemplateDraftRaw: null,
                promptTemplateVarValuesRaw: {},
                promptTemplatesMode: 'compose',
                promptComposerCommand: '',
                promptComposerPickerVisible: false,
                promptComposerPickerKeyword: '',
                promptComposerSelectedTemplateId: '',
                promptComposerVarValuesRaw: {},
                promptInvocationVisible: false,
                promptInvocationTemplate: '',
                promptInvocationNames: [],
                promptInvocationValues: {},
                promptInvocationResolve: null,
                promptInvocationReturnFocus: null,
                promptInvocationError: '',
                pluginConfigHash: '',
                pluginHistoryBucket: '',
                pluginConfigLoaded: false,
                pluginConfigSaving: false,
                pluginHistoryVisible: false,
                pluginHistoryLoading: false,
                pluginHistoryItems: [],
                pluginHistorySelectedId: '',
                pluginHistoryContent: '',
                pluginHistoryError: '',
                showConfirmDialog: false,
                confirmDialogTitle: '',
                confirmDialogMessage: '',
                confirmDialogConfirmText: '确认',
                confirmDialogCancelText: '取消',
                confirmDialogDanger: false,
                confirmDialogConfirmDisabled: false,
                confirmDialogDisableWhen: null,
                confirmDialogResolver: null,
                configTemplateContent: '',
                configTemplateOriginalContent: '',
                configTemplateApplying: false,
                configTemplateContext: 'codex',
                configTemplateDiffVisible: false,
                configTemplateDiffLoading: false,
                configTemplateDiffError: '',
                configTemplateDiffLines: [],
                configTemplateDiffStats: {
                    added: 0,
                    removed: 0,
                    unchanged: 0
                },
                configTemplateDiffHasChangesValue: false,
                configTemplateDiffFingerprint: '',
                _configTemplateDiffPreviewRequestToken: null,
                configTemplateDiffConfirmEnabled: true,
                configModeVisibility: { codex: true, claude: true, openclaw: true, opencode: true, kilocode: true, pi: true },
                codexApplying: false,
                _pendingCodexApplyOptions: null,
                agentsContent: '',
                agentsPath: '',
                agentsExists: false,
                agentsLineEnding: '\n',
                agentsLoading: false,
                agentsSaving: false,
                agentsOriginalContent: '',
                agentsDiffVisible: false,
                agentsDiffLoading: false,
                agentsDiffError: '',
                agentsDiffLines: [],
                agentsDiffStats: {
                    added: 0,
                    removed: 0,
                    unchanged: 0
                },
                agentsDiffTruncated: false,
                agentsDiffHasChangesValue: false,
                agentsDiffFingerprint: '',
                agentsContext: 'codex',
                agentsModalTitle: 'AGENTS.md 编辑器',
                agentsModalHint: '保存后会写入目标 AGENTS.md（与 config.toml 同级）。',
                sysPromptScope: 'global',
                sysPromptMode: 'system',
                sysPromptFileName: '',
                sysPromptFiles: [],
                sysPromptFilesLoading: false,
                sysPromptFilesError: '',
                sysPromptFileMissing: false,
                _sysPromptFilesRequestToken: null,
                sysPromptContent: '',
                sysPromptOriginalContent: '',
                sysPromptPath: '',
                sysPromptExists: false,
                sysPromptHash: '',
                sysHistoryBucket: '',
                sysHistoryVisible: false,
                sysHistoryLoading: false,
                sysHistoryItems: [],
                sysHistoryPreviewId: '',
                sysHistoryPreviewContent: '',
                sysHistoryError: '',
                sysPromptLoading: false,
                sysPromptSaving: false,
                sysPromptDiffVisible: false,
                sysPromptDiffLoading: false,
                sysPromptDiffError: '',
                sysPromptDiffLines: [],
                sysPromptDiffStats: { added: 0, removed: 0, unchanged: 0 },
                sysPromptDiffTruncated: false,
                sysPromptDiffHasChangesValue: false,
                sysPromptDiffFingerprint: '',
                _sysPromptDiffPreviewRequestToken: null,
                _sysPromptOpenRequestToken: null,
                skillsTargetApp: 'codex',
                skillsRootPath: '',
                skillsList: [],
                skillsSelectedNames: [],
                skillsMarketSelectedNames: [],
                skillsLoading: false,
                skillsDeleting: false,
                skillsKeyword: '',
                skillsStatusFilter: 'all',
                skillsImportList: [],
                skillsImportSelectedKeys: [],
                skillsScanningImports: false,
                skillsImporting: false,
                skillsZipImporting: false,
                skillsExporting: false,
                skillsBackingUp: false,
                skillsMarketLoading: false,
                skillsMarketLocalLoadedOnce: false,
                skillsMarketImportLoadedOnce: false,
                sessionPinnedMap: {},
                __mainTabSwitchState: {
                    intent: '',
                    pendingTarget: '',
                    pendingConfigMode: '',
                    ticket: 0
                },
                sessionsViewMode: 'browser',
                sessionsUsageTimeRange: '7d',
                sessionsUsageList: [],
                usageRecords: null,
                usageRecordsLoading: false,
                usageRecordsError: '',
                usageRecordsRange: '',
                usageRecordsOpen: false,
                sessionsUsageCompareEnabled: false,
                sessionsUsageSelectedDayKey: '',
                sessionsUsageLoadedOnce: false,
                sessionsUsageLoadedLimit: 0,
                sessionsUsageLoading: false,
                sessionsUsageError: '',
                sessionsList: [],
                sessionsLoadedOnce: false,
                sessionsLoading: false,
                sessionFilterSource: 'all',
                sessionPathFilter: '',
                sessionQuery: '',
                sessionPreviewScrollAtTop: true,
                sessionRoleFilter: 'all',
                sessionTimePreset: 'all',
                sessionSortMode: 'time',
                sessionPathOptions: [],
                sessionPathOptionsLoading: false,
                sessionPathOptionsMap: {
                    all: [],
                    codex: [],
                    claude: [],
                    gemini: [],
                    codebuddy: [],
                    pi: [],
                    opencode: []
                },
                sessionPathOptionsLoadedMap: {
                    all: false,
                    codex: false,
                    claude: false,
                    gemini: false,
                    codebuddy: false,
                    pi: false,
                    opencode: false
                },
                sessionPathRequestSeqMap: {
                    all: 0,
                    codex: 0,
                    claude: 0,
                    gemini: 0,
                    codebuddy: 0,
                    pi: 0,
                    opencode: 0
                },
                sessionExporting: {},
                sessionExportNotice: null,
                sessionSearchInfo: null,
                sessionConverting: {},
                sessionImportingNative: {},
                sessionCloning: {},
                sessionDeleting: {},
                sessionDeletingSelected: false,
                sessionBatchSelectMode: false,
                sessionSelectedKeys: {},
                activeSession: null,
                activeSessionMessages: [],
                activeSessionDetailError: '',
                activeSessionDetailClipped: false,
                sessionDetailLoading: false,
                sessionDetailRequestSeq: 0,
                sessionContextHealth: null,
                sessionContextHealthStamp: '',
                sessionContextHealthLoading: false,
                sessionContextHealthError: '',
                sessionContextHealthExpanded: false,
                sessionContextHealthPinned: false,
                sessionContextHealthFocusedNode: null,
                sessionContextHealthNodeLoading: false,
                sessionDetailInitialMessageLimit: 300,
                sessionDetailFetchStep: 300,
                sessionDetailMessageLimit: 80,
                sessionDetailMessageLimitCap: 1000,
                sessionTimelineActiveKey: '',
                sessionTimelineRafId: 0,
                sessionTimelineLastSyncAt: 0,
                sessionTimelineLastScrollTop: 0,
                sessionTimelineLastAnchorY: 0,
                sessionTimelineLastDirection: 0,
                sessionTimelineEnabled: true,
                sessionTimelineStyle: 'dots',
                sessionMessageRefMap: Object.create(null),
                sessionMessageRefBinderMap: Object.create(null),
                sessionPreviewScrollEl: null,
                sessionPreviewContainerEl: null,
                sessionPreviewHeaderEl: null,
                sessionPreviewHeaderResizeObserver: null,
                sessionListRenderEnabled: false,
                preserveSessionRenderOnTabLeave: true,
                sessionListVisibleCount: 0,
                sessionListInitialBatchSize: 40,
                sessionListLoadStep: 80,
                sessionPreviewRenderEnabled: false,
                sessionTabRenderTicket: 0,
                sessionPreviewVisibleCount: 0,
                sessionPreviewInitialBatchSize: 12,
                sessionPreviewLoadStep: 24,
                sessionPreviewPendingVisibleCount: 0,
                sessionPreviewLoadingMore: false,
                sessionStandalone: false,
                sessionStandaloneError: '',
                sessionStandaloneText: '',
                sessionStandaloneTitle: '',
                sessionStandaloneSourceLabel: '',
                sessionStandaloneLoading: false,
                sessionStandaloneRequestSeq: 0,
                speedResults: {},
                speedLoading: {},
                claudeSpeedResults: {},
                claudeSpeedLoading: {},
                claudeShareLoading: {},
                providerShareLoading: {},
                shareCommandPrefix: 'npm start',
                providerSwitchInProgress: false,
                pendingProviderSwitch: '',
                providerSwitchDisplayTarget: '',
                healthCheckBatchTotal: 0,
                healthCheckBatchDone: 0,
                healthCheckBatchFailed: 0,
                healthCheckFailedProviderSelections: {},
                healthCheckFailedProviderDeleting: false,
                installPackageManager: 'npm',
                installCommandAction: 'install',
                installRegistryPreset: 'npmmirror',
                installRegistryCustom: '',
                installStatusTargets: null,
                appLatestVersion: '',
                showAppUpdateModal: false,
                appUpdateAction: 'command',
                appUpdateAsset: null,
                appUpdateDownloadPending: false,
                appUpdateDownloadStatus: '',
                appVersionStatusLoading: false,
                appVersionStatusError: '',
                appVersionStatusChecked: false,
                appVersionStatusCheckedAt: '',
                appVersionStatusSource: '',
                newProvider: { name: '', url: '', key: '', model: '', useTransform: false },
                resetConfigLoading: false,
                editingProvider: { name: '', url: '', key: '', readOnly: false, nonEditable: false, useTransform: false },
                newModelName: '',
                currentClaudeConfig: '',
                currentClaudeModel: '',
                claudeCustomModelDraft: '',
                claudeProviderPresetQuery: '',
                claudeAddFromPreset: false,
                editingConfig: { name: '', apiKey: '', baseUrl: '', model: '', targetApi: 'responses' },
                claudeConfigs: {
                    '智谱GLM': {
                        apiKey: '',
                        baseUrl: 'https://open.bigmodel.cn/api/anthropic',
                        model: 'glm-4.7',
                        targetApi: 'responses',
                        hasKey: false
                    }
                },
                newClaudeConfig: {
                    name: '',
                    apiKey: '',
                    baseUrl: '',
                    model: '',
                    targetApi: 'responses'
                },
                currentOpenclawConfig: '',
                openclawConfigs: {
                    '默认配置': {
                        content: DEFAULT_OPENCLAW_TEMPLATE,
                        isDefault: true
                    }
                },
                openclawEditing: { name: '', content: '', lockName: false },
                openclawEditorTitle: '添加 OpenClaw 配置',
                openclawConfigPath: '',
                openclawConfigExists: false,
                openclawLineEnding: '\n',
                openclawAuthProfilesByProvider: {},
                openclawPendingAuthProfileUpdates: {},
                openclawFileLoading: false,
                openclawSaving: false,
                openclawApplying: false,
                openclawWorkspaceFileName: 'SOUL.md',
                agentsWorkspaceFileName: '',
                openclawStructured: {
                    agentPrimary: '',
                    agentFallbacks: [],
                    workspace: '',
                    timeout: '',
                    contextTokens: '',
                    maxConcurrent: '',
                    envItems: [],
                    toolsProfile: 'default',
                    toolsAllow: [],
                    toolsDeny: []
                },
                openclawQuick: {
                    providerName: '',
                    baseUrl: '',
                    baseUrlReadOnly: false,
                    baseUrlDisplayKind: 'missing',
                    apiKey: '',
                    apiKeyReadOnly: false,
                    apiKeyDisplayKind: 'missing',
                    apiKeySourceKind: '',
                    apiKeySourceProfileId: '',
                    apiKeySourceWriteField: '',
                    apiKeySourceOriginalValue: '',
                    apiKeySourceCredentialType: '',
                    apiType: 'openai-responses',
                    modelId: '',
                    modelName: '',
                    contextWindow: '',
                    maxTokens: '',
                    setPrimary: true,
                    overrideProvider: true,
                    overrideModels: true,
                    showKey: false
                },
                openclawAccordionStep: 1,
                openclawValidation: {
                    providerName: { valid: true, message: '' },
                    modelId: { valid: true, message: '' }
                },
                openclawAgentsList: [],
                openclawProviders: [],
                openclawMissingProviders: [],
                healthCheckLoading: false,
                healthCheckResult: null,
                healthCheckRemote: false,
                providersHealthLoading: false,
                providersHealthResult: null,
                claudeDownloadLoading: false,
                claudeDownloadProgress: 0,
                claudeDownloadTimer: null,
                codexDownloadLoading: false,
                codexDownloadProgress: 0,
                codexDownloadTimer: null,
                providerCacheRecords: { root: '', generatedAt: '', groups: [] },
                providerCacheLoadedOnce: false,
                providerCacheLoadedAt: '',
                providerCacheLoading: false,
                providerCacheSyncing: false,
                providerCacheSyncMessage: '',
                providerCacheError: '',
                providerCacheRequestSeq: 0,
                settingsTab: 'general',
                toolConfigPermissions: { codex: false, claude: false, opencode: false, kilocode: false, openclaw: false, pi: false },
                toolConfigPermissionSaving: { codex: false, claude: false, opencode: false, kilocode: false, openclaw: false, pi: false },
                sessionTrashEnabled: true,
                sessionTrashItems: [],
                sessionTrashVisibleCount: SESSION_TRASH_PAGE_SIZE,
                sessionTrashTotalCount: 0,
                sessionTrashCountLoadedOnce: false,
                sessionTrashLoadedOnce: false,
                sessionTrashLastLoadFailed: false,
                sessionTrashCountRequestToken: 0,
                sessionTrashListRequestToken: 0,
                sessionTrashCountPendingOptions: null,
                sessionTrashPendingOptions: null,
                sessionTrashCountLoading: false,
                sessionTrashLoading: false,
                sessionTrashRestoring: {},
                sessionTrashPurging: {},
                sessionTrashClearing: false,
                sessionTrashRetentionDays: 30,
                claudeImportLoading: false,
                codexImportLoading: false,
                codexAuthProfiles: [],
                opencodeConfigPath: '',
                opencodeProviderStorePath: '',
                opencodeConfigExists: false,
                opencodeContent: '{}',
                opencodeLoading: false,
                opencodeSaving: false,
                opencodeApplying: false,
                opencodeError: '',
                opencodeImportError: '',
                opencodeImportFileName: '',
                opencodeProviders: [],
                opencodeAgents: [],
                opencodeProvider: 'anthropic',
                opencodeModel: '',
                opencodeApiKey: '',
                opencodeShowKey: false,
                opencodeProviderDisabled: false,
                opencodeAgent: 'build',
                opencodeApplyToCoreAgents: true,
                opencodeAutoCompact: true,
                opencodeMaxTokens: '',
                opencodeReasoningEffort: '',
                kilocodeConfigPath: '',
                kilocodeConfigExists: false,
                kilocodeContent: '{}\n',
                kilocodeLoading: false,
                kilocodeSaving: false,
                kilocodeStarting: false,
                kilocodeError: '',
                kilocodeProviders: [],
                kilocodeProvider: 'codexmate',
                kilocodeBaseUrl: '',
                kilocodeModel: 'gpt-5.3',
                kilocodeApiKey: '',
                kilocodeShowKey: false,
                kilocodeAutoSaveSignature: '',
                forceCompactLayout: false,
                sidebarCollapsed: true,
                theme: 'light',
                sessionLoadNativeDialog: false,
                starPrompted: false,
                webhookConfig: { enabled: false, url: '', events: ['provider-switch', 'claude-md-edit'] },
                webhookEventOptions: ['provider-switch', 'claude-md-edit', 'workflow-completed', 'workflow-failed', 'workflow-waiting'],
                webhookSaving: false,
                webhookTestResult: null,
                webhookTesting: false,
            };
        },

        mounted() {
            if (typeof this.installConfigChangePreview === 'function') this.installConfigChangePreview();
            this.refreshWorkflowRuns();
            this.workflowTimer = setInterval(() => this.refreshWorkflowRuns(), 3000);
            // URL 规范化：将 /web-ui/* 重定向到根路径 /
            try {
                const pathname = window.location.pathname;
                if (pathname === '/web-ui' || pathname === '/web-ui/' || pathname === '/web-ui/index.html') {
                    const url = new URL(window.location.href);
                    url.pathname = '/';
                    // Preserve startup query/hash flags while normalizing the legacy web-ui path.
                    window.location.replace(url.toString());
                    return;
                }
                // Do not strip query/hash during startup: /session uses them to identify the
                // standalone session, and shareable tab/filter URLs are consumed below before
                // later runtime canonicalization can clean the address bar.
            } catch (_) {}

            if (typeof this.initI18n === 'function') {
                this.initI18n();
            }
            if (typeof this.applyDocumentTheme === 'function') {
                this.applyDocumentTheme();
            }
            if (typeof this.loadWebhookSettings === 'function') {
                this.loadWebhookSettings();
            }
            if (typeof this.loadWebUiPreferences === 'function') {
                const applyPreferenceNavigation = (() => {
                    try {
                        const url = new URL(window.location.href);
                        if (url.pathname === '/session') return false;
                        return !String(url.searchParams.get('tab') || '').trim();
                    } catch (_) {
                        return true;
                    }
                })();
                const preferencesReady = this.loadWebUiPreferences({ applyNavigation: applyPreferenceNavigation });
                preferencesReady.then(() => {
                    if (this.mainTab === 'prompts' && typeof this.loadPromptsTabContent === 'function') {
                        this.loadPromptsTabContent();
                    }
                }).finally(() => {
                    this.navigationReady = true;
                });
            } else {
                this.navigationReady = true;
            }
            if (typeof this.t === 'function') {
                this.confirmDialogConfirmText = this.t('confirm.ok');
                this.confirmDialogCancelText = this.t('confirm.cancel');
                this.agentsModalTitle = this.t('modal.agents.title');
                this.agentsModalHint = this.t('modal.agents.hint');
            }
            {
                const mainTabSet = new Set(['dashboard', 'config', 'routing', 'sessions', 'usage', 'market', 'plugins', 'docs', 'settings', 'trash', 'prompts', 'knowledge']);
                let urlMainTab = '';
                try {
                    const url = new URL(window.location.href);
                    if (url.pathname !== '/session') {
                        urlMainTab = String(url.searchParams.get('tab') || '').trim().toLowerCase();
                    }
                } catch (_) {
                    urlMainTab = '';
                }
                let resolvedMainTab = urlMainTab && mainTabSet.has(urlMainTab) ? urlMainTab : '';
                if (typeof this.isMainTabDisabled === 'function' && this.isMainTabDisabled(resolvedMainTab)) {
                    resolvedMainTab = typeof this.getFirstSelectableMainTab === 'function'
                        ? this.getFirstSelectableMainTab()
                        : 'dashboard';
                }
                if (resolvedMainTab && mainTabSet.has(resolvedMainTab) && resolvedMainTab !== this.mainTab) {
                    this.__navStateRestoring = true;
                    try {
                        this.switchMainTab(resolvedMainTab);
                    } finally {
                        this.__navStateRestoring = false;
                    }
                }
            }
            this.initSessionStandalone();
            this.updateCompactLayoutMode();
            if (typeof this.isMainTabDisabled === 'function' && this.isMainTabDisabled(this.mainTab)) {
                const fallbackTab = typeof this.getFirstSelectableMainTab === 'function'
                    ? this.getFirstSelectableMainTab()
                    : 'dashboard';
                this.switchMainTab(fallbackTab);
            }
            this.restoreSessionFilterCache();
            this.restoreSessionPinnedMap();
            window.addEventListener('resize', this.onWindowResize);
            window.addEventListener('keydown', this.handleGlobalKeydown);
            window.addEventListener('beforeunload', this.handleBeforeUnload);
            if (typeof this.normalizeStoredClaudeConfigs === 'function') {
                const claudeConfigsChanged = this.normalizeStoredClaudeConfigs();
                if (claudeConfigsChanged && typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({
                        claudeConfigs: this.claudeConfigs,
                        currentClaudeConfig: this.currentClaudeConfig || ''
                    });
                }
            }
            if (!this.currentClaudeConfig) {
                const claudeConfigNames = Object.keys(this.claudeConfigs || {});
                if (claudeConfigNames.length > 0) {
                    this.currentClaudeConfig = claudeConfigNames[0];
                }
            }
            if (this.currentClaudeConfig && !this.currentClaudeModel) {
                const initialClaudeConfig = this.claudeConfigs[this.currentClaudeConfig];
                this.currentClaudeModel = initialClaudeConfig && initialClaudeConfig.model ? initialClaudeConfig.model : '';
            }
            const normalizeOpenclawConfigs = (configs) => {
                const source = configs && typeof configs === 'object' && !Array.isArray(configs)
                    ? configs
                    : {};
                const defaultEntry = source['默认配置']
                    && typeof source['默认配置'] === 'object'
                    && !Array.isArray(source['默认配置'])
                        ? source['默认配置']
                        : { content: DEFAULT_OPENCLAW_TEMPLATE };
                const normalized = {
                    '默认配置': {
                        content: typeof defaultEntry.content === 'string' ? defaultEntry.content : DEFAULT_OPENCLAW_TEMPLATE,
                        isDefault: true
                    }
                };
                for (const [name, value] of Object.entries(source)) {
                    if (name === '默认配置') continue;
                    normalized[name] = value;
                }
                return normalized;
            };
            this.openclawConfigs = normalizeOpenclawConfigs(this.openclawConfigs);
            const configNames = Object.keys(this.openclawConfigs);
            if (configNames.length > 0) {
                this.currentOpenclawConfig = this.openclawConfigs['默认配置'] ? '默认配置' : configNames[0];
            }
            const runInitialLoad = () => {
                const triggerLoad = async () => {
                    this._initialLoadTimer = 0;
                    const sessionStartup = this.mainTab === 'sessions';
                    if (sessionStartup) {
                        this.loading = false;
                        if (!this.sessionsLoadedOnce && !this.sessionsLoading) {
                            await this.loadSessions();
                        }
                    }
                    const startupOk = await this.loadAll({ preserveLoading: sessionStartup });
                    if (!startupOk) {
                        return;
                    }
                    if (this.mainTab === 'dashboard') {
                        if (!this.__doctorLoadedOnce) {
                            this.__doctorLoadedOnce = true;
                            if (typeof this.runHealthCheck === 'function') {
                                void this.runHealthCheck({ doctor: true, silent: true });
                            }
                            if (typeof this.runProvidersHealthCheck === 'function') {
                                void this.runProvidersHealthCheck({ remote: true });
                            }
                        }
                    }
                    if (typeof this.loadAppVersionStatus === 'function') {
                        void this.loadAppVersionStatus({ silent: true });
                    }
                    if (typeof this.hydrateClaudeConfigsFromProviderCache === 'function') {
                        await this.hydrateClaudeConfigsFromProviderCache({ silent: true });
                    }
                    void this.refreshClaudeSelectionFromSettings({ silent: true });
                    void this.syncDefaultOpenclawConfigEntry({ silent: true });
                    if (typeof this.loadProviderCacheRecords === 'function') {
                        void this.loadProviderCacheRecords({ background: true });
                    }
                };
                if (typeof this.scheduleAfterFrame === 'function') {
                    this.scheduleAfterFrame(() => {
                        this._initialLoadTimer = setTimeout(triggerLoad, 0);
                    });
                    return;
                }
                if (typeof requestAnimationFrame === 'function') {
                    this._initialLoadRafId = requestAnimationFrame(() => {
                        this._initialLoadRafId = 0;
                        if (typeof setTimeout === 'function') {
                            this._initialLoadTimer = setTimeout(triggerLoad, 120);
                            return;
                        }
                        triggerLoad();
                    });
                    return;
                }
                if (typeof setTimeout === 'function') {
                    this._initialLoadTimer = setTimeout(triggerLoad, 120);
                    return;
                }
                triggerLoad();
            };
            if (document.readyState === 'complete') {
                runInitialLoad();
            } else {
                this._initialLoadOnWindowLoad = () => {
                    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                        window.removeEventListener('load', this._initialLoadOnWindowLoad);
                    }
                    this._initialLoadOnWindowLoad = null;
                    runInitialLoad();
                };
                window.addEventListener('load', this._initialLoadOnWindowLoad, { once: true });
            }
        },

        beforeUnmount() {
            if (typeof this.uninstallConfigChangePreview === 'function') this.uninstallConfigChangePreview();
            clearInterval(this.workflowTimer);
            this.teardownSessionTabRender();
            this.cancelScheduledSessionTabDeferredTeardown();
            this.disconnectSessionPreviewHeaderResizeObserver();
            if (this._initialLoadOnWindowLoad) {
                window.removeEventListener('load', this._initialLoadOnWindowLoad);
                this._initialLoadOnWindowLoad = null;
            }
            if (this._initialLoadRafId) {
                cancelAnimationFrame(this._initialLoadRafId);
                this._initialLoadRafId = 0;
            }
            if (this._initialLoadTimer) {
                clearTimeout(this._initialLoadTimer);
                this._initialLoadTimer = 0;
            }
            if (this.__webUiPreferencesPersistTimer) {
                if (typeof this.flushWebUiPreferences === 'function') {
                    this.flushWebUiPreferences();
                } else {
                    clearTimeout(this.__webUiPreferencesPersistTimer);
                    this.__webUiPreferencesPersistTimer = 0;
                }
            }
            window.removeEventListener('resize', this.onWindowResize);
            window.removeEventListener('keydown', this.handleGlobalKeydown);
            window.removeEventListener('beforeunload', this.handleBeforeUnload);
            this.applyCompactLayoutClass(false);
            this.sessionPreviewScrollEl = null;
            this.sessionPreviewContainerEl = null;
            this.sessionPreviewHeaderEl = null;
            this.clearSessionTimelineRefs();
        },

        watch: {
            mainPanelTabKey: {
                flush: 'post',
                handler() {
                    const root = document.getElementById('app');
                    root?.querySelector('.main-panel')?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                    // The outer app container owns vertical scroll in the narrow touch layout.
                    if (root?.scrollTop) root.scrollTo({ top: 0, behavior: 'instant' });
                }
            },
            mainTab(newTab) {
                if (typeof this.isMainTabDisabled === 'function' && this.isMainTabDisabled(newTab)) {
                    const fallbackTab = typeof this.getFirstSelectableMainTab === 'function'
                        ? this.getFirstSelectableMainTab()
                        : 'dashboard';
                    if (fallbackTab && fallbackTab !== newTab && typeof this.switchMainTab === 'function') {
                        this.switchMainTab(fallbackTab);
                    }
                    return;
                }
                if (newTab === 'prompts') {
                    if (typeof this.loadPromptsTabContent === 'function') this.loadPromptsTabContent();
                }
            },
            promptsSubTab(newVal) {
                if (typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({ promptsSubTab: newVal });
                }
                if (this.__skipNextPromptsSubTabLoad) {
                    this.__skipNextPromptsSubTabLoad = false;
                    return;
                }
                if (this.mainTab === 'prompts') {
                    if (typeof this.loadPromptsTabContent === 'function') this.loadPromptsTabContent();
                }
            },
            agentsContent() {
                if (typeof this.schedulePromptsEditorRefresh === 'function') this.schedulePromptsEditorRefresh('agents');
            },
            sysPromptContent() {
                if (typeof this.schedulePromptsEditorRefresh === 'function') this.schedulePromptsEditorRefresh('sys');
            },
            agentsOriginalContent() {
                if (typeof this.schedulePromptsChangeAxis === 'function') this.schedulePromptsChangeAxis('agents');
            },
            sysPromptOriginalContent() {
                if (typeof this.schedulePromptsChangeAxis === 'function') this.schedulePromptsChangeAxis('sys');
            },
            agentsDiffVisible() {
                if (typeof this.refreshPromptsChangeAxis === 'function') this.refreshPromptsChangeAxis('agents');
            },
            sysPromptDiffVisible() {
                if (typeof this.refreshPromptsChangeAxis === 'function') this.refreshPromptsChangeAxis('sys');
            },
            agentsDiffLines() {
                if (this.agentsDiffVisible && typeof this.refreshPromptsChangeAxis === 'function') this.refreshPromptsChangeAxis('agents');
            },
            sysPromptDiffLines() {
                if (this.sysPromptDiffVisible && typeof this.refreshPromptsChangeAxis === 'function') this.refreshPromptsChangeAxis('sys');
            },
            projectClaudeMdPath(newPath) {
                if (typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({ projectClaudeMdPath: newPath || '' });
                }
            },
            sysPromptScope(newVal) {
                if (typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({ sysPromptScope: newVal });
                }
            },
            sysPromptFileName(newVal) {
                if (typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({ sysPromptFileName: newVal });
                }
            },
            sysPromptMode(newVal) {
                if (typeof this.persistWebUiPreferences === 'function') {
                    this.persistWebUiPreferences({ sysPromptMode: newVal });
                }
            },
            configMode(newMode) {
                if (typeof this.refreshLastConfigChange === 'function') this.refreshLastConfigChange();
                if (newMode === 'pi' && typeof this.loadPiSources === 'function') {
                    this.loadPiSources();
                }
            }
        },

        computed: createAppComputed(),
        methods: {
            ...createAppMethods(),
            ...(typeof createPiConfigMethods === 'function' ? createPiConfigMethods({ api }) : {})
        }
    };

    if (typeof window.__CODEXMATE_WEB_UI_RENDER__ === 'function') {
        appOptions.render = window.__CODEXMATE_WEB_UI_RENDER__;
    }

    appOptions.mixins.push(modelTestMixin);
    appOptions.mixins.push(sessionFeaturesMixin);
    const app = createApp(appOptions);
    app.config.errorHandler = (err, vm, info) => {
        console.error('[Vue error handler]', err, info);
        if (err && err.stack) console.error(err.stack);
        showFatalErrorOverlay('Vue error', err && err.message ? err.message : String(err), err && err.stack ? err.stack : '', info || '');
    };

    try {
        app.mount('#app');
    } catch (error) {
        console.error('Failed to mount Web UI:', error);
        const fallback = document.querySelector('#app');
        if (fallback) {
            fallback.innerHTML = '<pre style="color:red;white-space:pre-wrap;">Failed to mount Web UI\n' + (error && error.stack ? error.stack : String(error)) + '</pre>';
        }
    }
});
