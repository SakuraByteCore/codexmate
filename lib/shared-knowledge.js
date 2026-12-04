'use strict';

const { randomBytes } = require('crypto');
const { createLocalFeatureStore } = require('./local-feature-store');

const MAX_CONTENT_BYTES = 256 * 1024;
const MAX_TITLE_LENGTH = 160;
const MAX_FILENAME_LENGTH = 255;
const ID_PATTERN = /^[a-f0-9]{32}$/;
const TEXT_FILENAME = /\.(md|txt)$/i;
const UNSAFE_FILENAME = /[\\/\x00-\x1f\x7f]/;

function knowledgeError(status, errorCode) {
    return { status, payload: { error: errorCode, errorCode } };
}

function entryMetadata({ content, ...metadata }) {
    return metadata;
}

function readDraft(params) {
    const title = typeof params.title === 'string' ? params.title.trim() : '';
    const { content } = params;
    if (!title || title.length > MAX_TITLE_LENGTH || typeof content !== 'string') return null;
    return { title, content };
}

function createSharedKnowledge(filePath) {
    const store = createLocalFeatureStore(filePath, { version: 1, entries: [] });

    function dispatch(action, params) {
        const { value, revision } = store.read();
        if (action === 'knowledge-list') {
            if (params.query !== undefined && (typeof params.query !== 'string' || params.query.length > MAX_FILENAME_LENGTH)) {
                return knowledgeError(400, 'knowledge-invalid');
            }
            const query = (params.query || '').trim().toLowerCase();
            const entries = value.entries.filter(entry => [entry.title, entry.filename, entry.content]
                .some(field => field.toLowerCase().includes(query))).map(entryMetadata);
            return { status: 200, payload: { entries } };
        }

        const isNew = action === 'knowledge-create';
        const index = isNew ? -1 : value.entries.findIndex(entry => entry.id === params.id);
        const existing = value.entries[index];
        if (!isNew && (typeof params.id !== 'string' || !ID_PATTERN.test(params.id))) return knowledgeError(400, 'knowledge-invalid');
        if (!isNew && !existing) return knowledgeError(404, 'knowledge-not-found');
        if (action === 'knowledge-get') return { status: 200, payload: { entry: existing } };

        const draft = readDraft(params);
        if (!draft || (!isNew && (typeof params.revision !== 'string' || !ID_PATTERN.test(params.revision)))) {
            return knowledgeError(400, 'knowledge-invalid');
        }
        if (!isNew && existing.revision !== params.revision) return knowledgeError(409, 'knowledge-conflict');
        const filename = isNew ? (params.filename === undefined ? '' : params.filename) : existing.filename;
        if (typeof filename !== 'string' || filename.length > MAX_FILENAME_LENGTH ||
            (filename && (!TEXT_FILENAME.test(filename) || UNSAFE_FILENAME.test(filename)))) {
            return knowledgeError(400, 'knowledge-invalid');
        }
        if (Buffer.byteLength(draft.content, 'utf8') > MAX_CONTENT_BYTES) return knowledgeError(413, 'knowledge-entry-too-large');

        const entry = {
            ...draft, filename,
            id: isNew ? randomBytes(16).toString('hex') : existing.id,
            revision: randomBytes(16).toString('hex'),
            updatedAt: new Date().toISOString()
        };
        if (!isNew) value.entries.splice(index, 1);
        value.entries.unshift(entry);
        store.write(value, revision);
        return { status: isNew ? 201 : 200, payload: { entry } };
    }

    return (action, params = {}) => {
        if (!params || typeof params !== 'object' || Array.isArray(params)) return knowledgeError(400, 'knowledge-invalid');
        try {
            return dispatch(action, params);
        } catch (error) {
            if (error.message === 'feature-store-full') return knowledgeError(413, 'knowledge-store-full');
            if (error.message === 'feature-store-conflict') return knowledgeError(409, 'knowledge-conflict');
            return knowledgeError(500, 'knowledge-store-error');
        }
    };
}

module.exports = { createSharedKnowledge };
