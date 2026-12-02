'use strict';

const https = require('https');

const REPOSITORY = 'SakuraByteCore/codexmate';
const RELEASE_API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOAD_BASE = `https://github.com/${REPOSITORY}/releases/download/`;
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const METADATA_LIMIT = 1024 * 1024;
const PACKAGE_NAMES = {
    win32: { stem: 'codexmate-setup', extension: '.exe', defaultArch: 'x64' },
    darwin: { stem: 'Codex.Mate', extension: '.dmg', defaultArch: 'x64' },
    linux: { stem: 'codexmate', extension: '.AppImage', defaultArch: 'x64' }
};

function getDesktopUpdateTarget(env = process.env) {
    const match = /^(win32|darwin|linux)-(x64|arm64|ia32|armv7l)$/.exec(env.CODEXMATE_DESKTOP_PACKAGE || '');
    return match ? { platform: match[1], arch: match[2] } : null;
}

function selectDesktopAsset(release, { platform, arch }) {
    const policy = Object.prototype.hasOwnProperty.call(PACKAGE_NAMES, platform) ? PACKAGE_NAMES[platform] : null;
    if (!policy || !RELEASE_TAG.test(release?.tag_name) || !Array.isArray(release.assets)) return null;
    const tag = release.tag_name;
    const prefix = `${policy.stem}-${tag.slice(1)}`;
    const qualified = `${prefix}-${arch}${policy.extension}`;
    const defaultName = `${prefix}${policy.extension}`;
    // The release workflow builds unqualified Windows/Linux assets on x64 runners.
    // electron-builder's default macOS DMG name omits the suffix for x64.
    const matches = release.assets.filter(asset => {
        if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0) return false;
        if (asset.name !== qualified && !(arch === policy.defaultArch && asset.name === defaultName)) return false;
        return asset.browser_download_url === `${DOWNLOAD_BASE}${tag}/${asset.name}`;
    });
    if (matches.length !== 1) return null;
    const { name, size, browser_download_url: url } = matches[0];
    return { name, size, url };
}

function fetchDesktopRelease(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
        const req = https.get(RELEASE_API, { headers: { 'User-Agent': 'CodexMate', Accept: 'application/vnd.github+json' } }, (res) => {
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`GitHub Release API returned ${res.statusCode}`));
                return;
            }
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => {
                body += chunk;
                if (body.length > METADATA_LIMIT) req.destroy(new Error('GitHub Release metadata exceeds limit'));
            });
            res.on('error', reject);
            res.on('end', () => {
                try {
                    const release = JSON.parse(body);
                    if (!RELEASE_TAG.test(release?.tag_name) || release.draft || release.prerelease || !Array.isArray(release.assets)) {
                        throw new Error('Invalid GitHub Release metadata');
                    }
                    resolve(release);
                } catch (err) {
                    reject(err);
                }
            });
        });
        const deadline = setTimeout(() => req.destroy(new Error('GitHub Release check timed out')), timeoutMs);
        req.once('close', () => clearTimeout(deadline));
        req.on('error', reject);
    });
}

module.exports = { getDesktopUpdateTarget, fetchDesktopRelease, selectDesktopAsset };
