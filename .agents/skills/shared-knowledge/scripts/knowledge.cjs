#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { TextDecoder } = require('util');

const FILE_LIMIT = 256 * 1024;
const REQUEST_TIMEOUT = 15000;
const SUPPORTED_FILE = /\.(md|txt)$/i;
const USAGE = 'usage: knowledge.cjs --url ORIGIN list [QUERY] | get ID | upload FILE [TITLE] | update ID REVISION FILE TITLE';
const KNOWN_ERRORS = new Set(['knowledge-invalid', 'knowledge-not-found', 'knowledge-conflict',
    'knowledge-entry-too-large', 'knowledge-store-full', 'knowledge-store-error']);

function readTextFile(filePath) {
    if (!SUPPORTED_FILE.test(filePath)) throw new Error('knowledge-invalid-file');
    const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    try {
        const stat = fs.fstatSync(descriptor);
        if (!stat.isFile()) throw new Error('knowledge-invalid-file');
        if (stat.size > FILE_LIMIT) throw new Error('knowledge-entry-too-large');
        const buffer = Buffer.alloc(FILE_LIMIT + 1);
        let size = 0;
        while (size < buffer.length) {
            const count = fs.readSync(descriptor, buffer, size, buffer.length - size, null);
            if (!count) break;
            size += count;
        }
        if (size > FILE_LIMIT) throw new Error('knowledge-entry-too-large');
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
    } finally {
        fs.closeSync(descriptor);
    }
}

function getParameters(command, args) {
    if (command === 'list' && args.length < 2) return { query: args[0] || '' };
    if (command === 'get' && args.length === 1) return { id: args[0] };
    if (command === 'upload' && (args.length === 1 || args.length === 2)) {
        const filename = path.basename(args[0]);
        const defaultTitle = (filename.replace(SUPPORTED_FILE, '').trim() || filename).slice(0, 160);
        return { filename, title: args[1] === undefined ? defaultTitle : args[1], content: readTextFile(args[0]) };
    }
    if (command === 'update' && args.length === 4) {
        return { id: args[0], revision: args[1], title: args[3], content: readTextFile(args[2]) };
    }
    throw new Error(USAGE);
}

function callKnowledge(origin, action, params) {
    const token = (process.env.CODEXMATE_HTTP_TOKEN || '').trim();
    const body = JSON.stringify({ action, params });
    const transport = origin.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
        const request = transport.request(new URL('/api', origin), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
        }, response => {
            const status = response.statusCode;
            response.setEncoding('utf8');
            let json = '';
            response.on('data', chunk => {
                json += chunk;
                if (json.length > 8 * 1024 * 1024) request.destroy(new Error('knowledge-invalid-response'));
            });
            response.on('error', reject);
            response.on('end', () => {
                if (status === 401 || status === 403) return reject(new Error('knowledge-unauthorized'));
                if (status === 429) return reject(new Error('knowledge-rate-limited'));
                try {
                    const payload = JSON.parse(json);
                    if (status >= 200 && status < 300) return resolve(payload);
                    reject(new Error(KNOWN_ERRORS.has(payload.errorCode) ? payload.errorCode : 'knowledge-request-failed'));
                } catch (_) {
                    reject(new Error('knowledge-invalid-response'));
                }
            });
        });
        const timer = setTimeout(() => request.destroy(new Error('knowledge-timeout')), REQUEST_TIMEOUT);
        request.on('close', () => clearTimeout(timer));
        request.on('error', reject);
        request.end(body);
    });
}

async function main([flag, value, command, ...args]) {
    if (flag !== '--url' || !value) throw new Error(USAGE);
    const origin = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local)) ||
        origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
        throw new Error('knowledge-invalid-origin');
    }
    const params = getParameters(command, args);
    const action = command === 'upload' ? 'knowledge-create' : `knowledge-${command}`;
    const payload = await callKnowledge(origin, action, params);
    process.stdout.write(`${JSON.stringify(payload)}\n`);
}

main(process.argv.slice(2)).catch(error => {
    const message = error.message;
    process.stderr.write(`${message === USAGE || /^knowledge-[a-z-]+$/.test(message) ? message : 'knowledge-request-failed'}\n`);
    process.exitCode = 1;
});
