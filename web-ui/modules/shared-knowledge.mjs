import { apiWithMeta } from './api.mjs';

const FILE_LIMIT = 256 * 1024;
const errorKeys = Object.freeze({
    'knowledge-invalid': 'knowledge.invalid',
    'knowledge-not-found': 'knowledge.notFound',
    'knowledge-conflict': 'knowledge.conflict',
    'knowledge-entry-too-large': 'knowledge.tooLarge',
    'payload-too-large': 'knowledge.tooLarge',
    'knowledge-store-full': 'knowledge.full',
    'knowledge-store-error': 'knowledge.failed'
});
const newDraft = () => ({ id: '', revision: '', title: '', content: '', filename: '' });

async function knowledgeRequest(action, params) {
    try {
        const result = await apiWithMeta(`knowledge-${action}`, params);
        if (result.ok) return result;
        const error = result.status === 401 || result.status === 403
            ? 'knowledge.unauthorized'
            : errorKeys[result.errorCode] || 'knowledge.failed';
        return { error };
    } catch (_) {
        return { error: 'knowledge.failed' };
    }
}

export const sharedKnowledgeMixin = {
    data() {
        return {
            knowledgeQuery: '', knowledgeEntries: [], knowledgeListLoading: false, knowledgeListError: '',
            knowledgeListRequest: 0, knowledgeDetailRequest: 0, knowledgeLoadingId: '', knowledgeDetailError: '',
            knowledgeDraft: null, knowledgeLatest: null, knowledgeWriting: false, knowledgeWriteError: '', knowledgeNotice: ''
        };
    },
    watch: {
        mainTab(tab) {
            if (tab === 'knowledge') this.loadKnowledgeEntries();
        }
    },
    methods: {
        async loadKnowledgeEntries() {
            const request = ++this.knowledgeListRequest;
            const query = this.knowledgeQuery;
            this.knowledgeListLoading = true;
            this.knowledgeListError = '';
            const result = await knowledgeRequest('list', { query });
            if (request !== this.knowledgeListRequest) return;
            this.knowledgeListLoading = false;
            this.knowledgeListError = result.error || '';
            if (!result.error) this.knowledgeEntries = result.entries;
        },
        resetKnowledgeDraft(draft) {
            ++this.knowledgeDetailRequest;
            this.knowledgeLoadingId = '';
            this.knowledgeDetailError = '';
            this.knowledgeWriteError = '';
            this.knowledgeNotice = '';
            this.knowledgeDraft = draft;
            this.knowledgeLatest = null;
        },
        newKnowledgeEntry() {
            if (!this.knowledgeWriting) this.resetKnowledgeDraft(newDraft());
        },
        async openKnowledgeEntry(id, reloadRevision = false) {
            if (this.knowledgeWriting) return;
            const request = ++this.knowledgeDetailRequest;
            this.knowledgeLoadingId = id;
            this.knowledgeDetailError = '';
            const result = await knowledgeRequest('get', { id });
            if (request !== this.knowledgeDetailRequest) return;
            this.knowledgeLoadingId = '';
            if (result.error) {
                this.knowledgeDetailError = result.error;
                return;
            }
            if (reloadRevision) {
                this.knowledgeLatest = result.entry;
                return;
            }
            this.resetKnowledgeDraft(result.entry);
        },
        useLatestKnowledgeRevision() {
            if (!this.knowledgeLatest || this.knowledgeWriting || this.knowledgeLoadingId) return;
            this.knowledgeDraft.revision = this.knowledgeLatest.revision;
            this.knowledgeLatest = null;
            this.knowledgeWriteError = '';
        },
        async chooseKnowledgeFile(event) {
            const input = event.target;
            const file = input.files && input.files[0];
            input.value = '';
            if (!file || this.knowledgeWriting) return;
            this.knowledgeWriteError = '';
            this.knowledgeNotice = '';
            if (!/\.(md|txt)$/i.test(file.name)) {
                this.knowledgeWriteError = 'knowledge.invalidFile';
                return;
            }
            if (file.size > FILE_LIMIT) {
                this.knowledgeWriteError = 'knowledge.tooLarge';
                return;
            }
            const request = ++this.knowledgeDetailRequest;
            this.knowledgeLoadingId = '';
            this.knowledgeDetailError = '';
            this.knowledgeWriting = true;
            try {
                const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
                if (request !== this.knowledgeDetailRequest) return;
                const title = (file.name.replace(/\.(md|txt)$/i, '').trim() || file.name).slice(0, 160);
                this.resetKnowledgeDraft({ ...newDraft(), title, filename: file.name, content });
            } catch (_) {
                this.knowledgeWriteError = 'knowledge.invalidFile';
            } finally {
                this.knowledgeWriting = false;
            }
        },
        async saveKnowledgeEntry() {
            if (!this.knowledgeDraft || this.knowledgeWriting || this.knowledgeLoadingId) return;
            const { id, revision, title, filename, content } = this.knowledgeDraft;
            this.knowledgeWriting = true;
            this.knowledgeLatest = null;
            this.knowledgeWriteError = '';
            this.knowledgeNotice = '';
            const result = id
                ? await knowledgeRequest('update', { id, revision, title, content })
                : await knowledgeRequest('create', { title, filename, content });
            this.knowledgeWriting = false;
            if (result.error) {
                this.knowledgeWriteError = result.error;
                return;
            }
            this.resetKnowledgeDraft(result.entry);
            this.knowledgeNotice = 'knowledge.saved';
            await this.loadKnowledgeEntries();
        }
    }
};
