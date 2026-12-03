import { api } from './api.mjs';
import { buildMarkdownPreviewHtml } from '../logic.markdown-editor.mjs';

const MAX_PROMPT_LENGTH = 8000;
const MODEL_TEST_SELECTIONS_KEY = 'codexmate.modelTest.selections';

export function modelTestData() {
    return {
        modelTestTarget: 'codex', modelTestCatalogs: { codex: [], pi: [] }, modelTestProvider: '', modelTestModel: '',
        modelTestSelections: null, modelTestPrompt: '', modelTestLoading: false, modelTestRunning: false, modelTestError: '', modelTestResult: null, modelTestBatch: null, modelTestDiscovering: false
    };
}

export function createModelTestMethods({ request, getStorage = () => globalThis.localStorage }) {
    return {
        async loadModelTestCatalog() {
            if (this.modelTestLoading || this.modelTestRunning || this.modelTestDiscovering) return;
            this.modelTestLoading = true;
            this.modelTestError = '';
            try {
                const state = await request('model-test-catalog');
                if (state.error) throw new Error(typeof state.error === 'string' ? state.error : state.error.message);
                this.modelTestCatalogs = state.catalogs;
                this.selectModelTestProvider();
            } catch (error) { this.modelTestError = error.message; }
            finally { this.modelTestLoading = false; }
        },
        modelTestProviders() { return this.modelTestCatalogs[this.modelTestTarget]; },
        modelTestModels() { return this.modelTestProviders().find(entry => entry.name === this.modelTestProvider)?.models || []; },
        canRunModelTest() {
            return this.modelTestModel === null ? Boolean(this.modelTestProvider) : this.modelTestModels().includes(this.modelTestModel);
        },
        getModelTestSelections() {
            if (this.modelTestSelections === null) {
                let saved;
                try { saved = JSON.parse(getStorage()?.getItem(MODEL_TEST_SELECTIONS_KEY) ?? 'null'); }
                catch (_) { /* Storage may be blocked or corrupted; keep an in-memory selection. */ }
                this.modelTestSelections = { codex: saved?.codex, pi: saved?.pi };
            }
            return this.modelTestSelections;
        },
        saveModelTestSelection() {
            if (!this.modelTestProviders().some(({ name }) => name === this.modelTestProvider)) return;
            const selections = this.getModelTestSelections();
            const previous = selections[this.modelTestTarget];
            selections[this.modelTestTarget] = {
                provider: this.modelTestProvider,
                models: { ...previous?.models, [this.modelTestProvider]: this.modelTestModel }
            };
            try { getStorage()?.setItem(MODEL_TEST_SELECTIONS_KEY, JSON.stringify(selections)); }
            catch (_) { /* Retain the in-memory selection if writing fails. */ }
        },
        selectModelTestProvider(event) {
            const providers = this.modelTestProviders();
            if (!providers.length) {
                this.modelTestProvider = '';
                this.modelTestModel = '';
                return;
            }
            const saved = this.getModelTestSelections()[this.modelTestTarget];
            const current = this.modelTestTarget === 'codex' ? this.currentProvider : this.piActiveProvider;
            const hasProvider = providers.some(({ name }) => name === this.modelTestProvider);
            if (!hasProvider) {
                this.modelTestProvider = providers.find(({ name }) => name === saved?.provider)?.name
                    || providers.find(({ name }) => name === current)?.name || providers[0].name;
            }
            const models = this.modelTestModels();
            const savedModels = saved?.models;
            const hasSavedModel = savedModels && Object.hasOwn(savedModels, this.modelTestProvider);
            const savedModel = hasSavedModel ? savedModels[this.modelTestProvider] : undefined;
            if ((event || !hasProvider) && (savedModel === null || models.includes(savedModel))) {
                this.modelTestModel = savedModel;
            } else if (!(models.includes(this.modelTestModel) || (!event && hasProvider && this.modelTestModel === null))) {
                const currentModel = this.modelTestTarget === 'codex' ? this.currentModels?.[this.modelTestProvider] || this.currentModel : this.piActiveModel;
                this.modelTestModel = models.includes(currentModel) ? currentModel : models[0] || '';
            }
            if (event) this.saveModelTestSelection();
        },
        setModelTestTarget(target) {
            if (this.modelTestRunning || this.modelTestDiscovering) return;
            if (this.modelTestTarget !== target) {
                this.modelTestTarget = target;
                this.modelTestProvider = '';
                this.modelTestModel = '';
                this.selectModelTestProvider();
            }
            if (!this.__webUiPreferencesApplying && typeof this.persistWebUiPreferences === 'function') {
                this.persistWebUiPreferences({ navigation: { modelTestTarget: target } });
            }
        },
        modelTestDuration(result = this.modelTestResult) {
            return this.t('modelTest.seconds', { seconds: (result.durationMs / 1000).toFixed(2) });
        },
        modelTestPreview(result = this.modelTestResult) {
            return buildMarkdownPreviewHtml(result?.text, globalThis.marked, globalThis.DOMPurify);
        },
        toggleModelTestResult(result, event) {
            result.open = event.currentTarget.open;
            if (result.open && result.ok && !result.rendered) result.rendered = this.modelTestPreview(result);
        },
        async sendModelTest(identity, prompt, catalogId) {
            const entry = { ...identity, prompt };
            const started = Date.now();
            try {
                const result = await request('model-test-run', { ...entry, ...(catalogId === undefined ? {} : { catalogId }) });
                return { ...entry, durationMs: Date.now() - started, ...result };
            } catch (error) {
                return { ...entry, ok: false, error: error.message, durationMs: Date.now() - started };
            }
        },
        async runAllModelTests() {
            if (this.modelTestRunning || this.modelTestLoading || this.modelTestDiscovering) return;
            const prompt = this.modelTestPrompt.trim();
            if (!prompt || this.modelTestPrompt.length > MAX_PROMPT_LENGTH || !this.modelTestProvider) {
                this.modelTestError = this.t('modelTest.batchRequired');
                return;
            }
            const identity = { target: this.modelTestTarget, provider: this.modelTestProvider };
            this.modelTestError = '';
            this.modelTestDiscovering = true;
            try {
                const catalog = await request('model-test-discover', identity);
                if (catalog.error) throw new Error(catalog.error.message || catalog.error);
                const models = [...new Set(catalog.models)];
                if (!models.length) throw new Error(this.t('modelTest.batchEmpty'));
                const confirmed = await this.requestConfirmDialog({
                    title: this.t('modelTest.runAll'), confirmText: this.t('modelTest.runAll'),
                    message: this.t('modelTest.confirmAll', { provider: identity.provider, count: models.length })
                });
                if (!confirmed) return;
                this.modelTestRunning = true;
                this.modelTestDiscovering = false;
                this.modelTestResult = null;
                this.modelTestBatch = { ...identity, prompt, total: models.length, current: '', results: [] };
                for (const model of models) {
                    this.modelTestBatch.current = model;
                    const result = await this.sendModelTest({ ...identity, model }, prompt, catalog.catalogId);
                    this.modelTestBatch.results.push(result);
                }
            } catch (error) { this.modelTestError = error.message; }
            finally {
                this.modelTestDiscovering = false;
                this.modelTestRunning = false;
                if (this.modelTestBatch) this.modelTestBatch.current = '';
            }
        },
        async runModelTest() {
            if (this.modelTestRunning || this.modelTestLoading || this.modelTestDiscovering) return;
            if (this.modelTestModel === null) return this.runAllModelTests();
            const prompt = this.modelTestPrompt.trim();
            if (!prompt || this.modelTestPrompt.length > MAX_PROMPT_LENGTH || !this.modelTestModels().includes(this.modelTestModel)) {
                this.modelTestError = this.t('modelTest.required'); return;
            }
            this.modelTestRunning = true;
            this.modelTestError = '';
            const identity = { target: this.modelTestTarget, provider: this.modelTestProvider, model: this.modelTestModel };
            this.modelTestBatch = null;
            this.modelTestResult = { ...identity, prompt };
            try { this.modelTestResult = await this.sendModelTest(identity, prompt); }
            finally { this.modelTestRunning = false; }
        }
    };
}

export const modelTestMixin = {
    data: modelTestData,
    computed: { modelTestRenderedResponse() { return this.modelTestPreview(); } },
    watch: { mainTab(tab) { if (tab === 'routing') this.loadModelTestCatalog(); } },
    methods: createModelTestMethods({ request: api })
};
