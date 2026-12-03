const { createHash, randomUUID } = require('crypto');
const http = require('http');
const https = require('https');
const { modelTestClientHeaders } = require('./model-test-client');
const { buildApiProbeUrlCandidates, extractModelResponseText } = require('./cli-models-utils');

const MAX_PROMPT_LENGTH = 8000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_OUTPUT_TOKENS = 2048;
const MAX_CATALOG_BYTES = 8 * 1024 * 1024;
const MAX_CATALOG_PAGES = 1000;
const MAX_CATALOG_SNAPSHOTS = 32;
const CATALOG_TIMEOUT_MS = 20000;
const SUPPORTED_APIS = new Set(['responses', 'chat_completions', 'completions', 'anthropic-messages']);
const PI_NON_STANDARD_PROVIDERS = new Set(['cerebras', 'xai', 'zai', 'opencode']);

function buildTestRequest(provider, model, prompt) {
    const api = provider.api;
    if (!SUPPORTED_APIS.has(api)) throw new Error('此配置的接口暂不支持真实测试');
    const paths = { responses: 'responses', chat_completions: 'chat/completions', completions: 'completions', 'anthropic-messages': 'messages' };
    const url = buildApiProbeUrlCandidates(provider.baseUrl, paths[api])[0];
    const headers = buildTestHeaders(provider);
    const maxTokens = Number.isFinite(provider.maxTokens) && provider.maxTokens > 0
        ? Math.min(provider.maxTokens, MAX_OUTPUT_TOKENS) : MAX_OUTPUT_TOKENS;
    let body;
    if (api === 'responses') {
        body = { model, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
            store: false, max_output_tokens: maxTokens, stream: false };
        if (provider.target === 'codex') {
            body.instructions = '';
            body.parallel_tool_calls = false;
            if (provider.reasoningEffort) body.reasoning = { effort: provider.reasoningEffort };
            if (provider.reasoningSummary && provider.reasoningSummary !== 'none') {
                body.reasoning = { ...body.reasoning, summary: provider.reasoningSummary };
            }
            if (provider.verbosity) body.text = { verbosity: provider.verbosity };
        }
    } else if (api === 'completions') {
        body = { model, prompt, max_tokens: maxTokens, stream: false };
    } else {
        body = { model, messages: [{ role: 'user', content: prompt }], stream: false };
        const isPiChat = provider.target === 'pi' && api === 'chat_completions';
        const maxTokensField = isPiChat && provider.compat?.maxTokensField !== 'max_tokens' && !url.includes('chutes.ai')
            ? 'max_completion_tokens' : 'max_tokens';
        body[maxTokensField] = maxTokens;
        const isNonStandard = PI_NON_STANDARD_PROVIDERS.has(provider.name) || /cerebras\.ai|api\.x\.ai|chutes\.ai|deepseek\.com|api\.z\.ai|opencode\.ai/.test(url);
        if (isPiChat && (provider.compat?.supportsStore ?? !isNonStandard)) body.store = false;
    }
    return { url, headers, body };
}

function buildTestHeaders(provider) {
    const key = (provider.apiKey || '').replace(/^Bearer\s+/i, '');
    const authentication = provider.api === 'anthropic-messages'
        ? { 'anthropic-version': '2023-06-01', ...(key ? { 'x-api-key': key } : {}) }
        : key ? { authorization: `Bearer ${key}` } : {};
    return Object.fromEntries([
        ...Object.entries(provider.clientHeaders || {}), ...Object.entries(authentication),
        ...Object.entries(provider.headers || {})
    ].map(([name, value]) => [name.toLowerCase(), value]));
}

function requestModel({ url, headers, body }, { timeoutMs = 0, maxBytes = MAX_RESPONSE_BYTES } = {}) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('供应商地址必须使用 HTTP 或 HTTPS');
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const transport = parsed.protocol === 'https:' ? https : http;
        const request = transport.request(parsed, { method: payload === undefined ? 'GET' : 'POST', headers: {
            ...headers, Accept: 'application/json',
            ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
        } }, response => {
            const chunks = [];
            let size = 0;
            response.on('data', chunk => {
                size += chunk.length;
                if (size > maxBytes) {
                    reject(new Error(`回复超过 ${body === undefined ? '8 MiB' : '256 KiB'}，测试已停止`));
                    response.destroy(); request.destroy(); return;
                }
                chunks.push(chunk);
            });
            response.on('error', reject);
            response.on('aborted', () => reject(new Error('上游回复中断')));
            response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });
        if (timeoutMs > 0) {
            const timer = setTimeout(() => {
                reject(new Error('测试等待超时'));
                request.destroy();
            }, timeoutMs);
            request.on('close', () => clearTimeout(timer));
        }
        request.on('error', error => reject(new Error(`连接失败：${error.code || 'network-error'}`)));
        request.end(payload);
    });
}

function readListedModels(payload) {
    const items = Array.isArray(payload) ? payload : payload.data ?? payload.models;
    if (!Array.isArray(items)) throw new Error('上游未返回有效模型目录');
    return items.map(item => {
        const id = typeof item === 'string' ? item : item?.id ?? item?.model ?? item?.name;
        if (typeof id !== 'string' || !id.trim()) throw new Error('上游模型目录缺少模型 ID');
        return id.trim();
    });
}

function nextCatalogPage(payload, currentUrl, ids) {
    const next = payload.next ?? payload.links?.next;
    if (next != null && typeof next !== 'string') throw new Error('上游返回无效的模型目录分页地址');
    if (next) {
        const url = new URL(next, currentUrl);
        if (url.origin !== currentUrl.origin || url.pathname !== currentUrl.pathname || url.username || url.password) {
            throw new Error('上游目录分页地址超出当前供应商模型目录');
        }
        url.hash = '';
        return url;
    }
    if (!payload.has_more) return null;
    const cursor = payload.last_id ?? ids.at(-1);
    if (typeof cursor !== 'string' || !cursor) throw new Error('上游模型目录缺少分页游标');
    const url = new URL(currentUrl);
    url.searchParams.set('after', cursor);
    return url;
}

async function discoverProviderModels(provider, request) {
    const baseUrl = new URL(provider.baseUrl);
    if (!['http:', 'https:'].includes(baseUrl.protocol)) throw new Error('供应商地址必须使用 HTTP 或 HTTPS');
    const urls = /\/models\/?$/.test(baseUrl.pathname) ? [baseUrl.href]
        : buildApiProbeUrlCandidates(baseUrl.origin + baseUrl.pathname, 'models');
    const headers = buildTestHeaders(provider);
    const deadline = Date.now() + CATALOG_TIMEOUT_MS;
    for (const candidate of urls) {
        let url = new URL(candidate);
        url.search = baseUrl.search;
        url.hash = '';
        const models = new Set();
        const visited = new Set();
        let bytesRead = 0;
        do {
            if (visited.has(url.href) || visited.size >= MAX_CATALOG_PAGES) throw new Error('上游模型目录分页循环或超出上限');
            visited.add(url.href);
            const timeoutMs = deadline - Date.now();
            if (timeoutMs <= 0) throw new Error('读取上游模型目录超时');
            const result = await request({ url: url.href, headers }, { timeoutMs, maxBytes: MAX_CATALOG_BYTES - bytesRead });
            bytesRead += Buffer.byteLength(result.body);
            if (visited.size === 1 && [404, 405, 501].includes(result.status)) break;
            if (result.status !== 200) throw new Error(`读取上游模型目录失败：HTTP ${result.status}`);
            let payload;
            try { payload = JSON.parse(result.body); } catch (_) { throw new Error('上游未返回有效模型目录'); }
            if (!payload || payload.error) throw new Error('上游未返回有效模型目录');
            const ids = readListedModels(payload);
            for (const id of ids) models.add(id);
            url = nextCatalogPage(payload, url, ids);
        } while (url);
        if (!url) return models;
    }
    throw new Error('供应商未开放模型目录');
}

function providerFingerprint(provider) {
    return createHash('sha256').update(JSON.stringify(provider)).digest('hex');
}

function createModelTestService({ providers, request = requestModel, listRequest = requestModel, clientHeaders = modelTestClientHeaders }) {
    const snapshots = new Map();
    function resolveProvider(target, name) {
        if (!['codex', 'pi'].includes(target)) throw new Error('测试仅支持 Codex 和 Pi');
        const provider = providers(target).find(entry => entry.name === name);
        if (!provider) throw new Error('请选择已有供应商与模型，刷新后重试');
        if (provider.error) throw new Error(provider.error);
        return provider;
    }
    async function discover({ target, provider: name } = {}) {
        try {
            const provider = resolveProvider(target, name);
            if (!provider.baseUrl) throw new Error('供应商未配置模型目录地址');
            const models = await discoverProviderModels({ ...provider, clientHeaders: clientHeaders(target, provider.api) }, listRequest);
            const catalogId = randomUUID();
            // Bind the allowlist to the selected configuration. A changed provider must be rediscovered.
            snapshots.set(catalogId, { target, name, fingerprint: providerFingerprint(provider), models });
            if (snapshots.size > MAX_CATALOG_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value);
            return { models: [...models], catalogId };
        } catch (error) { return { error: error.message }; }
    }
    function catalog() {
        return Object.fromEntries(['codex', 'pi'].map(target => [target, providers(target).map(provider => ({
            name: provider.name, models: provider.models, supported: SUPPORTED_APIS.has(provider.api)
        }))]));
    }
    async function run(params = {}) {
        const started = Date.now();
        const identity = { target: params.target, provider: params.provider, model: params.model };
        const elapsed = () => Date.now() - started;
        try {
            const { target, provider: name, model, prompt, catalogId } = params;
            if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT_LENGTH) throw new Error('输入 1–8000 字符的测试内容');
            const provider = resolveProvider(target, name);
            if (catalogId !== undefined) {
                const snapshot = snapshots.get(catalogId);
                if (snapshot?.target !== target || snapshot.name !== name || !snapshot.models.has(model)
                    || snapshot.fingerprint !== providerFingerprint(provider)) throw new Error('模型目录已失效，请重新读取供应商目录');
                // Keep active batches in the bounded cache, without persisting any results.
                snapshots.delete(catalogId);
                snapshots.set(catalogId, snapshot);
            } else if (!provider.models.includes(model)) throw new Error('请选择已有供应商与模型，刷新后重试');
            const overrides = provider.modelOptions && Object.hasOwn(provider.modelOptions, model) ? provider.modelOptions[model] : {};
            const selected = { ...provider, ...overrides, target };
            // The batch belongs to the endpoint that advertised these IDs, not a saved model’s alternate endpoint.
            if (catalogId !== undefined) selected.baseUrl = provider.baseUrl;
            selected.clientHeaders = clientHeaders(target, selected.api);
            const result = await request(buildTestRequest(selected, model, prompt.trim()));
            if (result.status < 200 || result.status >= 300) return { ...identity, ok: false, status: result.status, durationMs: elapsed(), error: `HTTP ${result.status}` };
            let payload;
            try { payload = JSON.parse(result.body); } catch (_) { throw new Error('上游未返回有效 JSON 回复'); }
            if (payload.error) throw new Error('上游返回错误，未生成回复');
            const text = extractModelResponseText(payload);
            if (!text) throw new Error('上游未返回可显示的回复内容');
            const incomplete = payload.status === 'incomplete' || payload.choices?.[0]?.finish_reason === 'length' || payload.stop_reason === 'max_tokens';
            return { ...identity, ok: true, status: result.status, durationMs: elapsed(), text, incomplete,
                responseModel: typeof payload.model === 'string' ? payload.model : model };
        } catch (error) {
            return { ...identity, ok: false, durationMs: elapsed(), error: error.message };
        }
    }
    return { catalog, discover, run };
}

module.exports = { createModelTestService, buildTestRequest, requestModel };
