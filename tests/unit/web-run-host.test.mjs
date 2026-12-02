import assert from 'assert';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const fs = require('fs');

const cliPath = path.join(__dirname, '..', '..', 'cli.js');
// Startup contracts span the unchanged CLI wiring and the extracted lifecycle.
const cliContent = fs.readFileSync(cliPath, 'utf-8') + '\n' + fs.readFileSync(require.resolve('../../lib/web-server.js'), 'utf-8');
const skillsPath = path.join(__dirname, '..', '..', 'cli', 'skills.js');
const skillsContent = fs.readFileSync(skillsPath, 'utf-8');

function findMatchingBrace(source, startIndex) {
    let depth = 0;
    let quote = '';
    let escape = false;
    let inLineComment = false;
    let inBlockComment = false;
    let templateDepth = 0;

    for (let index = startIndex; index < source.length; index += 1) {
        const char = source[index];
        const next = source[index + 1];
        const prev = source[index - 1];

        if (inLineComment) {
            if (char === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (prev === '*' && char === '/') inBlockComment = false;
            continue;
        }
        if (quote) {
            if (escape) {
                escape = false;
                continue;
            }
            if (char === '\\') {
                escape = true;
                continue;
            }
            if (quote === '`') {
                if (char === '$' && next === '{') {
                    templateDepth += 1;
                    depth += 1;
                    index += 1;
                    continue;
                }
                if (char === '}' && templateDepth > 0) {
                    templateDepth -= 1;
                    depth -= 1;
                    continue;
                }
            }
            if (char === quote && templateDepth === 0) {
                quote = '';
            }
            continue;
        }

        if (char === '/' && next === '/') {
            inLineComment = true;
            index += 1;
            continue;
        }
        if (char === '/' && next === '*') {
            inBlockComment = true;
            index += 1;
            continue;
        }
        if (char === '\'' || char === '"' || char === '`') {
            quote = char;
            continue;
        }
        if (char === '{') {
            depth += 1;
            continue;
        }
        if (char === '}') {
            depth -= 1;
            if (depth === 0) {
                return index;
            }
        }
    }

    throw new Error('Matching brace not found');
}

function extractFunctionBySignature(source, signature, funcName) {
    const startIndex = source.indexOf(signature);
    if (startIndex === -1) {
        throw new Error(`Signature not found: ${signature}`);
    }
    const signatureBraceOffset = signature.lastIndexOf('{');
    const braceStart = signatureBraceOffset >= 0
        ? (startIndex + signatureBraceOffset)
        : source.indexOf('{', startIndex + signature.length);
    const endIndex = findMatchingBrace(source, braceStart);
    const block = source.slice(startIndex, endIndex + 1).trim();
    return `${block}\nreturn ${funcName};`;
}

function instantiateFunction(funcSource, funcName, bindings = {}) {
    // Existing route unit tests isolate the outer startup gate; HTTP tests cover it.
    if (funcName === 'createWebServer') bindings = {
        createWebServerLifecycle: require('../../lib/web-server.js').createWebServerLifecycle,
        createFileSharingRoutes: require('../../lib/file-sharing.js').createFileSharingRoutes,
        CONFIG_CHANGE_READERS: {},
        routingBridgeHandler: () => false,
        configChanges: { isBusy: () => false },
        ...bindings,
        createStartupAuth: token => ({ token: token || 'unit-startup-token', middleware: (_req, _res, next) => next() }) };

    const bindingNames = Object.keys(bindings);
    const bindingValues = Object.values(bindings);
    return Function(...bindingNames, `${funcSource}\nreturn ${funcName};`)(...bindingValues);
}

const defaultHostMatch = cliContent.match(/const\s+DEFAULT_WEB_HOST\s*=\s*['"]([^'"]+)['"]\s*;?/);
if (!defaultHostMatch) {
    throw new Error('DEFAULT_WEB_HOST not found');
}
const resolveWebHostSource = extractFunctionBySignature(
    cliContent,
    'function resolveWebHost(options = {}) {',
    'resolveWebHost'
);
const cmdStartSource = extractFunctionBySignature(
    cliContent,
    'async function cmdStart(options = {}) {',
    'cmdStart'
);
const resolveAvailableWebPortSource = extractFunctionBySignature(
    cliContent,
    'async function resolveAvailableWebPort(port, host, options = {}) {',
    'resolveAvailableWebPort'
);
const releaseRunPortIfNeededSource = extractFunctionBySignature(
    cliContent,
    'function releaseRunPortIfNeeded(port, host, deps = {}) {',
    'releaseRunPortIfNeeded'
);
const isProtectedWebSurfacePathSource = extractFunctionBySignature(
    cliContent,
    'function isProtectedWebSurfacePath(requestPath) {',
    'isProtectedWebSurfacePath'
);
const resolveWebHost = instantiateFunction(resolveWebHostSource, 'resolveWebHost', {
    DEFAULT_WEB_HOST: defaultHostMatch[1],
    process: { env: {} }
});
const isProtectedWebSurfacePath = instantiateFunction(
    isProtectedWebSurfacePathSource,
    'isProtectedWebSurfacePath'
);

const {
    createHttpAccessControlMiddleware,
    assertExternalTokenConfigured,
    parseAllowedIps
} = require('../../lib/http-access-control.js');
const readServerTokenSource = extractFunctionBySignature(
    cliContent,
    'function readServerToken() {',
    'readServerToken'
);
const assertWebAccessControlConfiguredSource = extractFunctionBySignature(
    cliContent,
    'function assertWebAccessControlConfigured(host) {',
    'assertWebAccessControlConfigured'
);
const createWebAccessControlMiddlewareSource = extractFunctionBySignature(
    cliContent,
    'function createWebAccessControlMiddleware(host) {',
    'createWebAccessControlMiddleware'
);

function createAccessControlBindings(env = {}) {
    const processMock = { env };
    const readServerToken = instantiateFunction(readServerTokenSource, 'readServerToken', {
        process: processMock
    });
    const assertWebAccessControlConfigured = instantiateFunction(
        assertWebAccessControlConfiguredSource,
        'assertWebAccessControlConfigured',
        {
            readServerToken,
            assertExternalTokenConfigured,
            parseAllowedIps,
            process: processMock
        }
    );
    const createWebAccessControlMiddleware = instantiateFunction(
        createWebAccessControlMiddlewareSource,
        'createWebAccessControlMiddleware',
        {
            assertWebAccessControlConfigured,
            createHttpAccessControlMiddleware,
            process: processMock
        }
    );
    return { readServerToken, assertWebAccessControlConfigured, createWebAccessControlMiddleware };
}

const defaultAccessControl = createAccessControlBindings();

test('resolveWebHost defaults to loopback host', () => {
    assert.strictEqual(resolveWebHost({}), '127.0.0.1');
    assert.strictEqual(resolveWebHost(), '127.0.0.1');
});

test('resolveWebHost still prefers CLI host over environment and default host', () => {
    const withEnv = instantiateFunction(resolveWebHostSource, 'resolveWebHost', {
        DEFAULT_WEB_HOST: defaultHostMatch[1],
        process: { env: { CODEXMATE_HOST: '192.168.1.10' } }
    });

    assert.strictEqual(withEnv({ host: '10.0.0.8' }), '10.0.0.8');
});

test('resolveWebHost still prefers environment host over default host', () => {
    const withEnv = instantiateFunction(resolveWebHostSource, 'resolveWebHost', {
        DEFAULT_WEB_HOST: defaultHostMatch[1],
        process: { env: { CODEXMATE_HOST: '192.168.1.10' } }
    });

    assert.strictEqual(withEnv({}), '192.168.1.10');
});

function createPortProbeNetMock(outcomes = {}) {
    const checkedPorts = [];
    return {
        checkedPorts,
        createServer() {
            const handlers = {};
            return {
                once(event, handler) {
                    handlers[event] = handler;
                    return this;
                },
                listen(port) {
                    checkedPorts.push(port);
                    const outcome = outcomes[port] || 'available';
                    setImmediate(() => {
                        if (outcome === 'available') {
                            if (handlers.listening) handlers.listening();
                            return;
                        }
                        if (handlers.error) {
                            handlers.error({ code: outcome, message: `${outcome} ${port}` });
                        }
                    });
                },
                close(callback) {
                    if (typeof callback === 'function') {
                        callback();
                    }
                }
            };
        }
    };
}

test('resolveAvailableWebPort auto-increments only for the implicit default port', async () => {
    const netMock = createPortProbeNetMock({
        3737: 'EADDRINUSE',
        3738: 'EACCES',
        3739: 'available'
    });
    const resolveAvailableWebPort = instantiateFunction(resolveAvailableWebPortSource, 'resolveAvailableWebPort', {
        net: netMock
    });

    const result = await resolveAvailableWebPort(3737, '127.0.0.1', { net: netMock });

    assert.strictEqual(result.port, 3739);
    assert.strictEqual(result.requestedPort, 3737);
    assert.strictEqual(result.changed, true);
    assert.deepStrictEqual(netMock.checkedPorts, [3737, 3738, 3739]);
    assert.deepStrictEqual(result.attempts, [
        { port: 3737, available: false, code: 'EADDRINUSE' },
        { port: 3738, available: false, code: 'EACCES' },
        { port: 3739, available: true, code: '' }
    ]);
});

test('resolveAvailableWebPort reports a bounded error when no candidate port is available', async () => {
    const netMock = createPortProbeNetMock({
        3737: 'EADDRINUSE',
        3738: 'EACCES',
        3739: 'EADDRINUSE'
    });
    const resolveAvailableWebPort = instantiateFunction(resolveAvailableWebPortSource, 'resolveAvailableWebPort', {
        net: netMock
    });

    const result = await resolveAvailableWebPort(3737, '127.0.0.1', {
        maxAttempts: 3,
        net: netMock
    });

    assert.strictEqual(result.port, 3737);
    assert.strictEqual(result.requestedPort, 3737);
    assert.strictEqual(result.changed, false);
    assert.strictEqual(result.error, 'no available port found from 3737 to 3739');
    assert.deepStrictEqual(netMock.checkedPorts, [3737, 3738, 3739]);
    assert.strictEqual(result.attempts.length, 3);
    assert.deepStrictEqual(result.attempts, [
        { port: 3737, available: false, code: 'EADDRINUSE' },
        { port: 3738, available: false, code: 'EACCES' },
        { port: 3739, available: false, code: 'EADDRINUSE' }
    ]);
});

test('resolveAvailableWebPort does not probe or increment explicit ports', async () => {
    const netMock = createPortProbeNetMock({
        8080: 'EADDRINUSE'
    });
    const resolveAvailableWebPort = instantiateFunction(resolveAvailableWebPortSource, 'resolveAvailableWebPort', {
        net: netMock
    });

    const result = await resolveAvailableWebPort(8080, '127.0.0.1', {
        explicitPort: true,
        net: netMock
    });

    assert.strictEqual(result.port, 8080);
    assert.strictEqual(result.explicitPort, true);
    assert.strictEqual(result.changed, false);
    assert.deepStrictEqual(result.attempts, []);
    assert.deepStrictEqual(netMock.checkedPorts, []);
});

test('web auto-open uses IPv6 loopback when binding to IPv6 any address', () => {
    assert.match(
        cliContent,
        /const openHost = host === '::'\s*\?\s*'::1'\s*:\s*\(host === '0\.0\.0\.0' \? DEFAULT_WEB_OPEN_HOST : host\);/
    );
});

test('releaseRunPortIfNeeded skips non-default ports', () => {
    const calls = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            return { status: 0, stdout: '', stderr: '' };
        },
        process: { platform: 'linux' },
        console: { log() {} }
    });

    const result = releaseRunPortIfNeeded(3999, '0.0.0.0');
    assert.deepStrictEqual(result, {
        attempted: false,
        released: false,
        pids: [],
        reason: 'non-default-port'
    });
    assert.deepStrictEqual(calls, []);
});

test('releaseRunPortIfNeeded clears default port only after lsof pids map to managed run processes', () => {
    const calls = [];
    const killed = [];
    const logs = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            if (command === 'lsof') {
                return { status: 0, stdout: '1234\n8888\n', stderr: '' };
            }
            if (command === 'ps') {
                return {
                    status: 0,
                    stdout: [
                        'UID        PID  PPID  C STIME TTY          TIME CMD',
                        'u0_a876   1234  1000  0  1970 ?        00:00:00 node /repo/cli.js run --no-browser',
                        'u0_a876   8888  1000  0  1970 ?        00:00:00 node /repo/other-server.js'
                    ].join('\n'),
                    stderr: ''
                };
            }
            throw new Error(`unexpected command: ${command}`);
        },
        process: {
            platform: 'linux',
            kill(pid, signal) {
                killed.push([pid, signal]);
            }
        },
        console: { log(message) { logs.push(message); } }
    });

    const result = releaseRunPortIfNeeded(3737, '0.0.0.0');
    assert.deepStrictEqual(calls, [
        ['lsof', ['-ti', 'tcp:3737']],
        ['ps', ['-ef']]
    ]);
    assert.deepStrictEqual(killed, [[1234, 'SIGKILL']]);
    assert.deepStrictEqual(result, {
        attempted: true,
        released: true,
        pids: [1234]
    });
    assert.deepStrictEqual(logs, ['~ 已释放端口 3737 占用']);
});

test('releaseRunPortIfNeeded falls back to non-destructive fuser pids when lsof is unavailable', () => {
    const calls = [];
    const killed = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            if (command === 'lsof') {
                return { error: { code: 'ENOENT' }, status: null, stdout: '', stderr: '' };
            }
            if (command === 'fuser') {
                return { status: 0, stdout: '', stderr: '2222 3333' };
            }
            if (command === 'ps') {
                return {
                    status: 0,
                    stdout: [
                        'UID        PID  PPID  C STIME TTY          TIME CMD',
                        'u0_a876   2222  1000  0  1970 ?        00:00:00 node /repo/cli.js run --no-browser',
                        'u0_a876   3333  1000  0  1970 ?        00:00:00 /usr/bin/codexmate run'
                    ].join('\n'),
                    stderr: ''
                };
            }
            throw new Error(`unexpected command: ${command}`);
        },
        process: {
            platform: 'linux',
            kill(pid, signal) {
                killed.push([pid, signal]);
            }
        },
        console: { log() {} }
    });

    const result = releaseRunPortIfNeeded(3737, '0.0.0.0');
    assert.deepStrictEqual(calls, [
        ['lsof', ['-ti', 'tcp:3737']],
        ['fuser', ['3737/tcp']],
        ['ps', ['-ef']]
    ]);
    assert.deepStrictEqual(killed, [
        [2222, 'SIGKILL'],
        [3333, 'SIGKILL']
    ]);
    assert.deepStrictEqual(result, {
        attempted: true,
        released: true,
        pids: [2222, 3333]
    });
});

test('releaseRunPortIfNeeded falls back to ps scan for managed run processes', () => {
    const calls = [];
    const killed = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            if (command === 'lsof') {
                return { status: 0, stdout: '9001\n9002\n', stderr: '' };
            }
            if (command === 'ps') {
                return {
                    status: 0,
                    stdout: [
                        'UID        PID  PPID  C STIME TTY          TIME CMD',
                        'u0_a876   9001  1000  0  1970 ?        00:00:00 node /repo/cli.js run --no-browser',
                        'u0_a876   9002  1000  0  1970 ?        00:00:00 /usr/bin/codexmate run',
                        'u0_a876   9100  1000  0  1970 ?        00:00:00 node /repo/cli.js config'
                    ].join('\n'),
                    stderr: ''
                };
            }
            throw new Error(`unexpected command: ${command}`);
        },
        process: {
            platform: 'linux',
            pid: 9002,
            kill(pid, signal) {
                killed.push([pid, signal]);
            }
        },
        console: { log() {} }
    });

    const result = releaseRunPortIfNeeded(3737, '0.0.0.0');
    assert.deepStrictEqual(calls, [
        ['lsof', ['-ti', 'tcp:3737']],
        ['ps', ['-ef']]
    ]);
    assert.deepStrictEqual(killed, [[9001, 'SIGKILL']]);
    assert.deepStrictEqual(result, {
        attempted: true,
        released: true,
        pids: [9001]
    });
});

test('releaseRunPortIfNeeded skips ps-based kill when no port-scoped owner pids can be identified', () => {
    const calls = [];
    const killed = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            if (command === 'lsof') {
                return { error: { code: 'ENOENT' }, status: null, stdout: '', stderr: '' };
            }
            if (command === 'fuser') {
                return { error: { code: 'ENOENT' }, status: null, stdout: '', stderr: '' };
            }
            if (command === 'ps') {
                throw new Error('ps should not run without port-scoped pid candidates');
            }
            throw new Error(`unexpected command: ${command}`);
        },
        process: {
            platform: 'linux',
            kill(pid, signal) {
                killed.push([pid, signal]);
            }
        },
        console: { log() {} }
    });

    const result = releaseRunPortIfNeeded(3737, '0.0.0.0');
    assert.deepStrictEqual(calls, [
        ['lsof', ['-ti', 'tcp:3737']],
        ['fuser', ['3737/tcp']]
    ]);
    assert.deepStrictEqual(killed, []);
    assert.deepStrictEqual(result, {
        attempted: true,
        released: false,
        pids: []
    });
});

test('releaseRunPortIfNeeded only taskkills Windows listeners that match host and managed command line', () => {
    const calls = [];
    const logs = [];
    const releaseRunPortIfNeeded = instantiateFunction(releaseRunPortIfNeededSource, 'releaseRunPortIfNeeded', {
        DEFAULT_WEB_PORT: 3737,
        spawnSync(command, args) {
            calls.push([command, args]);
            if (command === 'netstat') {
                return {
                    status: 0,
                    stdout: [
                        '  TCP    0.0.0.0:3737       0.0.0.0:0      LISTENING       1111',
                        '  TCP    127.0.0.1:3737     0.0.0.0:0      LISTENING       2222',
                        '  TCP    0.0.0.0:3737       0.0.0.0:0      LISTENING       3333'
                    ].join('\r\n'),
                    stderr: ''
                };
            }
            if (command === 'powershell') {
                if (String(args[2]).includes('1111')) {
                    return { status: 0, stdout: 'node C:\\repo\\cli.js run --no-browser\r\n', stderr: '' };
                }
                if (String(args[2]).includes('3333')) {
                    return { status: 0, stdout: 'node C:\\repo\\other-server.js\r\n', stderr: '' };
                }
                throw new Error(`unexpected powershell args: ${args.join(' ')}`);
            }
            if (command === 'taskkill') {
                return { status: 0, stdout: '', stderr: '' };
            }
            throw new Error(`unexpected command: ${command}`);
        },
        process: { platform: 'win32', pid: 9999 },
        console: { log(message) { logs.push(message); } }
    });

    const result = releaseRunPortIfNeeded(3737, '0.0.0.0');
    assert.deepStrictEqual(calls, [
        ['netstat', ['-ano', '-p', 'tcp']],
        ['powershell', ['-NoProfile', '-Command', '$p = Get-CimInstance Win32_Process -Filter "ProcessId = 1111"; if ($p) { $p.CommandLine }']],
        ['taskkill', ['/PID', '1111', '/F']],
        ['powershell', ['-NoProfile', '-Command', '$p = Get-CimInstance Win32_Process -Filter "ProcessId = 3333"; if ($p) { $p.CommandLine }']]
    ]);
    assert.deepStrictEqual(result, {
        attempted: true,
        released: true,
        pids: [1111]
    });
    assert.deepStrictEqual(logs, ['~ 已释放端口 3737 占用']);
});

test('cmdStart releases the resolved port before creating the web server', () => {
    const resolveIndex = cmdStartSource.indexOf('resolveWebPort(');
    const releaseIndex = cmdStartSource.indexOf('releaseRunPortIfNeeded(port, host)');
    const selectIndex = cmdStartSource.indexOf('resolveAvailableWebPort(port, host');
    const createIndex = cmdStartSource.indexOf('createWebServer(');

    assert(resolveIndex >= 0, 'cmdStart should resolve the web port');
    assert(releaseIndex >= 0, 'cmdStart should release the run port with host before startup');
    assert(selectIndex >= 0, 'cmdStart should select an available port before startup');
    assert(createIndex >= 0, 'cmdStart should create the web server');
    assert(resolveIndex < releaseIndex, 'cmdStart should resolve the port before releasing it');
    assert(releaseIndex < selectIndex, 'cmdStart should release the port before probing availability');
    assert(selectIndex < createIndex, 'cmdStart should select the port before creating the web server');
});

const getCodexSkillsDirSource = extractFunctionBySignature(
    skillsContent,
    'function getCodexSkillsDir() {',
    'getCodexSkillsDir'
);
const getClaudeSkillsDirSource = extractFunctionBySignature(
    skillsContent,
    'function getClaudeSkillsDir() {',
    'getClaudeSkillsDir'
);

test('getCodexSkillsDir honors CODEX_HOME before legacy defaults', () => {
    let received = null;
    const getCodexSkillsDir = instantiateFunction(getCodexSkillsDirSource, 'getCodexSkillsDir', {
        path,
        os: { homedir: () => '/home/demo' },
        process: { env: { CODEX_HOME: '/tmp/custom-codex-home' } },
        resolveExistingDir: (candidates, fallback) => {
            received = { candidates, fallback };
            return fallback;
        },
        CODEX_SKILLS_DIR: '/home/demo/.codex/skills'
    });

    assert.strictEqual(getCodexSkillsDir(), '/tmp/custom-codex-home/skills');
    assert.deepStrictEqual(received, {
        candidates: ['/tmp/custom-codex-home/skills'],
        fallback: '/tmp/custom-codex-home/skills'
    });
});

test('getClaudeSkillsDir honors CLAUDE_CONFIG_DIR before legacy defaults', () => {
    let received = null;
    const getClaudeSkillsDir = instantiateFunction(getClaudeSkillsDirSource, 'getClaudeSkillsDir', {
        path,
        os: { homedir: () => '/home/demo' },
        process: { env: { CLAUDE_CONFIG_DIR: '/tmp/custom-claude-home' } },
        resolveExistingDir: (candidates, fallback) => {
            received = { candidates, fallback };
            return fallback;
        },
        CLAUDE_SKILLS_DIR: '/home/demo/.claude/skills'
    });

    assert.strictEqual(getClaudeSkillsDir(), '/tmp/custom-claude-home/skills');
    assert.deepStrictEqual(received, {
        candidates: ['/tmp/custom-claude-home/skills'],
        fallback: '/tmp/custom-claude-home/skills'
    });
});

test('getCodexSkillsDir resolves concrete skills directories instead of parent config dirs', () => {
    let received = null;
    const getCodexSkillsDir = instantiateFunction(getCodexSkillsDirSource, 'getCodexSkillsDir', {
        path,
        os: { homedir: () => '/home/demo' },
        process: { env: { XDG_CONFIG_HOME: '/tmp/xdg-home' } },
        resolveExistingDir: (candidates, fallback) => {
            received = { candidates, fallback };
            return '/resolved/codex-skills';
        },
        CODEX_SKILLS_DIR: '/home/demo/.codex/skills'
    });

    assert.strictEqual(getCodexSkillsDir(), '/resolved/codex-skills');
    assert.deepStrictEqual(received, {
        candidates: ['/tmp/xdg-home/codex/skills'],
        fallback: '/tmp/xdg-home/codex/skills'
    });
});

test('getClaudeSkillsDir resolves concrete skills directories instead of parent config dirs', () => {
    let received = null;
    const getClaudeSkillsDir = instantiateFunction(getClaudeSkillsDirSource, 'getClaudeSkillsDir', {
        path,
        os: { homedir: () => '/home/demo' },
        process: { env: { XDG_CONFIG_HOME: '/tmp/xdg-home' } },
        resolveExistingDir: (candidates, fallback) => {
            received = { candidates, fallback };
            return '/resolved/claude-skills';
        },
        CLAUDE_SKILLS_DIR: '/home/demo/.claude/skills'
    });

    assert.strictEqual(getClaudeSkillsDir(), '/resolved/claude-skills');
    assert.deepStrictEqual(received, {
        candidates: ['/tmp/xdg-home/claude/skills'],
        fallback: '/tmp/xdg-home/claude/skills'
    });
});

test('skills target tables use env-aware skills dir resolvers', () => {
    assert.match(skillsContent, /dir:\s*getCodexSkillsDir\(\)/);
    assert.match(skillsContent, /dir:\s*getClaudeSkillsDir\(\)/);
    assert.match(skillsContent, /Object\.freeze\(\{\s*app:\s*'agents',\s*label:\s*'Agents',\s*dir:\s*AGENTS_SKILLS_DIR\s*\}\)/s);
});

const SKILL_TARGETS = [
    { app: 'codex', label: 'Codex', dir: '/tmp/codex-skills' },
    { app: 'claude', label: 'Claude', dir: '/tmp/claude-skills' }
];
const normalizeSkillTargetAppSource = extractFunctionBySignature(
    skillsContent,
    'function normalizeSkillTargetApp(app) {',
    'normalizeSkillTargetApp'
);
const normalizeSkillTargetApp = instantiateFunction(normalizeSkillTargetAppSource, 'normalizeSkillTargetApp', {
    SKILL_TARGETS
});
const getSkillTargetByAppSource = extractFunctionBySignature(
    skillsContent,
    'function getSkillTargetByApp(app) {',
    'getSkillTargetByApp'
);
const getSkillTargetByApp = instantiateFunction(getSkillTargetByAppSource, 'getSkillTargetByApp', {
    SKILL_TARGETS,
    normalizeSkillTargetApp
});
const resolveSkillTargetSource = extractFunctionBySignature(
    skillsContent,
    'function resolveSkillTarget(params = {}, defaultApp = \'codex\') {',
    'resolveSkillTarget'
);
const resolveSkillTarget = instantiateFunction(resolveSkillTargetSource, 'resolveSkillTarget', {
    SKILL_TARGETS,
    getSkillTargetByApp,
    Object
});
const resolveSkillTargetAppFromRequestSource = extractFunctionBySignature(
    cliContent,
    'function resolveSkillTargetAppFromRequest(req, fallbackApp = \'codex\') {',
    'resolveSkillTargetAppFromRequest'
);
const resolveSkillTargetAppFromRequest = instantiateFunction(
    resolveSkillTargetAppFromRequestSource,
    'resolveSkillTargetAppFromRequest',
    {
        URL,
        resolveSkillTarget
    }
);
const resolveCopyTargetRootSource = extractFunctionBySignature(
    cliContent,
    'function resolveCopyTargetRoot(targetDir) {',
    'resolveCopyTargetRoot'
);
const importSkillsSource = extractFunctionBySignature(
    skillsContent,
    'function importSkills(params = {}) {',
    'importSkills'
);
const importSkillsFromZipFileSource = extractFunctionBySignature(
    skillsContent,
    'async function importSkillsFromZipFile(zipPath, options = {}) {',
    'importSkillsFromZipFile'
);
const scanUnmanagedSkillsSource = extractFunctionBySignature(
    skillsContent,
    'function scanUnmanagedSkills(params = {}) {',
    'scanUnmanagedSkills'
);
const importSkillsFromZipSource = extractFunctionBySignature(
    skillsContent,
    'async function importSkillsFromZip(payload = {}) {',
    'importSkillsFromZip'
);
const handleImportSkillsZipUploadSource = extractFunctionBySignature(
    cliContent,
    'async function handleImportSkillsZipUpload(req, res, options = {}) {',
    'handleImportSkillsZipUpload'
);
const extractRequestTokenSource = extractFunctionBySignature(
    cliContent,
    'function extractRequestToken(req) {',
    'extractRequestToken'
);
const extractRequestToken = instantiateFunction(extractRequestTokenSource, 'extractRequestToken', { Buffer });
const assertRequestAuthorizedSource = extractFunctionBySignature(
    cliContent,
    'function assertRequestAuthorized(req, res) {',
    'assertRequestAuthorized'
);
const createWebServerSource = extractFunctionBySignature(
    cliContent,
    'function createWebServer({ htmlPath, assetsDir, webDir, host, port, openBrowser }) {',
    'createWebServer'
);

function createMockResponse() {
    return {
        headersSent: false,
        statusCode: null,
        headers: null,
        body: '',
        destroyedWith: null,
        writeHead(statusCode, headers) {
            this.statusCode = statusCode;
            this.headers = headers;
            this.headersSent = true;
        },
        end(body = '') {
            this.body = body;
            this.ended = true;
        },
        destroy(error) {
            this.destroyedWith = error;
        }
    };
}

function createWebServerHarness({
    htmlReader = () => '<!doctype html>',
    dynamicAssets = new Map(),
    authorizeRequest = () => ({ ok: true }),
    env = {},
    host = '127.0.0.1',
    bridgeHandler = null
} = {}) {
    let requestHandler = null;
    const errors = [];
    const accessControl = createAccessControlBindings(env);
    const server = {
        listening: false,
        on() {},
        once() {},
        listen() {},
        close(callback) {
            this.listening = false;
            if (typeof callback === 'function') {
                callback();
            }
        }
    };
    const createWebServer = instantiateFunction(createWebServerSource, 'createWebServer', {
        http: {
            createServer(handler) {
                requestHandler = handler;
                return server;
            }
        },
        path,
        __dirname: '/repo',
        readBundledWebUiHtml: htmlReader,
        PUBLIC_WEB_UI_DYNAMIC_ASSETS: dynamicAssets,
        PUBLIC_WEB_UI_STATIC_ASSETS: new Set(),
        isPathInside() {
            return true;
        },
        fs: {
            existsSync() {
                return false;
            },
            statSync() {
                return {
                    isFile() {
                        return false;
                    }
                };
            },
            createReadStream() {
                throw new Error('unexpected static asset read');
            }
        },
        formatHostForUrl(value) {
            return value;
        },
        DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        isAnyAddressHost() {
            return false;
        },
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        assertRequestAuthorized: authorizeRequest,
        writeJsonResponse: mockWriteJsonResponse,
        isProtectedWebSurfacePath: mockIsProtectedWebSurfacePath,
        process: { env },
        readServerToken: accessControl.readServerToken,
        createWebAccessControlMiddleware: accessControl.createWebAccessControlMiddleware,
        localBridgeHandler: bridgeHandler,
        openaiBridgeHandler: null,
        exec() {},
        console: {
            log() {},
            warn() {},
            error(...args) {
                errors.push(args);
            }
        },
        getApiToolConfigWriteTarget() {
            return '';
        },
        isToolConfigWriteAllowed() {
            return false;
        },
        readToolConfigPermissions() {
            return { codex: false, claude: false };
        },
        startWinTray() {}
    });

    createWebServer({
        htmlPath: '/repo/web-ui/index.html',
        assetsDir: '/repo/res',
        webDir: '/repo/web-ui',
        host,
        port: 3737,
        openBrowser: false
    });

    return { requestHandler, errors };
}

function assertInternalServerErrorResponse(response) {
    assert.strictEqual(response.statusCode, 500);
    assert.deepStrictEqual(response.headers, {
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:",
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY'
    });
    assert.strictEqual(response.body, 'Internal Server Error');
    assert.strictEqual(response.destroyedWith, null);
}

function assertNotFoundResponse(response) {
    assert.strictEqual(response.statusCode, 404);
    assert.deepStrictEqual(response.headers, {
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:",
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY'
    });
    assert.strictEqual(response.body, 'Not Found');
    assert.strictEqual(response.destroyedWith, null);
}

function mockIsLoopbackRemoteAddress(value) {
    return value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
}

function mockWriteJsonResponse(res, statusCode, payload, headers = {}) {
    const body = JSON.stringify(payload || {}, null, 2);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        ...headers
    });
    res.end(body);
}

function mockIsProtectedWebSurfacePath(requestPath) {
    return requestPath === '/'
        || requestPath === '/session'
        || requestPath === '/web-ui/index.html'
        || requestPath.startsWith('/web-ui/')
        || requestPath.startsWith('/res/');
}

function mockAssertRequestAuthorized() {
    return { ok: true };
}

test('extractRequestToken accepts bearer, custom header, and browser-friendly basic auth', () => {
    assert.strictEqual(extractRequestToken({ headers: { authorization: 'Bearer web-token' } }), 'web-token');
    assert.strictEqual(extractRequestToken({ headers: { 'x-codexmate-token': ' header-token ' } }), 'header-token');
    assert.strictEqual(extractRequestToken({ headers: { authorization: `Basic ${Buffer.from(':basic-token').toString('base64')}` } }), 'basic-token');
    assert.strictEqual(extractRequestToken({ headers: { authorization: `Basic ${Buffer.from('codexmate:basic-token').toString('base64')}` } }), 'basic-token');
});

test('assertRequestAuthorized returns a basic auth challenge for unauthorized remote clients', () => {
    const assertRequestAuthorized = instantiateFunction(assertRequestAuthorizedSource, 'assertRequestAuthorized', {
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        readServerToken() {
            return 'expected-token';
        },
        extractRequestToken,
        safeTimingEqual(actual, expected) {
            return actual === expected;
        },
        writeJsonResponse: mockWriteJsonResponse
    });
    const response = createMockResponse();

    const result = assertRequestAuthorized({
        headers: {},
        socket: { remoteAddress: '192.0.2.10' }
    }, response);

    assert.deepStrictEqual(result, { ok: false, mode: 'unauthorized' });
    assert.strictEqual(response.statusCode, 401);
    assert.strictEqual(response.headers['WWW-Authenticate'], 'Basic realm="codexmate"');
    assert.strictEqual(response.body, '{\n  "error": "Unauthorized"\n}');
});

test('isProtectedWebSurfacePath protects standalone session links', () => {
    assert.strictEqual(isProtectedWebSurfacePath('/session'), true);
    assert.strictEqual(isProtectedWebSurfacePath('/session/extra'), false);
});

test('resolveSkillTarget still falls back to default target when target is omitted', () => {
    assert.deepStrictEqual(resolveSkillTarget({}), SKILL_TARGETS[0]);
    assert.deepStrictEqual(resolveSkillTarget({ items: [] }), SKILL_TARGETS[0]);
});

test('createWebServer returns 404 for removed /web-ui route', () => {
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            throw new Error('bundled html failed');
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/web-ui' }, response);

    assertNotFoundResponse(response);
    assert.deepStrictEqual(errors, []);
});

test('createWebServer preserves the legacy 404 contract for /web-ui/', () => {
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            throw new Error('bundled html failed');
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/web-ui/' }, response);

    assertNotFoundResponse(response);
    assert.deepStrictEqual(errors, []);
});

test('createWebServer redirects bundled index URL to the canonical root URL', () => {
    const { requestHandler, errors } = createWebServerHarness();
    const response = createMockResponse();

    requestHandler({ url: '/web-ui/index.html?tab=sessions' }, response);

    assert.strictEqual(response.statusCode, 302);
    assert.deepStrictEqual(response.headers, {
        'Cache-Control': 'no-store, max-age=0',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:",
        'Content-Type': 'text/plain; charset=utf-8',
        'Location': '/?tab=sessions',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY'
    });
    assert.strictEqual(response.body, 'Found');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer serves the SPA shell for standalone session links', () => {
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            return '<!doctype html><title>standalone session</title>';
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/session?source=codex&sessionId=session-1' }, response);

    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.body, '<!doctype html><title>standalone session</title>');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer requires auth before serving standalone session links to remote clients', () => {
    const calls = [];
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            throw new Error('html should not be read before auth');
        },
        authorizeRequest(req, res) {
            calls.push(req.url);
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end('{"error":"Unauthorized"}');
            return { ok: false, mode: 'unauthorized' };
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/session?source=codex&sessionId=session-1', socket: { remoteAddress: '192.0.2.10' } }, response);

    assert.strictEqual(response.statusCode, 401);
    assert.deepStrictEqual(calls, ['/session?source=codex&sessionId=session-1']);
    assert.strictEqual(response.body, '{"error":"Unauthorized"}');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer requires auth before serving root page to remote clients', () => {
    const calls = [];
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            throw new Error('html should not be read before auth');
        },
        authorizeRequest(req, res) {
            calls.push(req.url);
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end('{"error":"Unauthorized"}');
            return { ok: false, mode: 'unauthorized' };
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/', socket: { remoteAddress: '192.0.2.10' } }, response);

    assert.strictEqual(response.statusCode, 401);
    assert.deepStrictEqual(calls, ['/']);
    assert.strictEqual(response.body, '{"error":"Unauthorized"}');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer requires auth before serving web-ui assets to remote clients', () => {
    const calls = [];
    const { requestHandler, errors } = createWebServerHarness({
        authorizeRequest(req, res) {
            calls.push(req.url);
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end('{"error":"Unauthorized"}');
            return { ok: false, mode: 'unauthorized' };
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/web-ui/app.js', socket: { remoteAddress: '192.0.2.10' } }, response);

    assert.strictEqual(response.statusCode, 401);
    assert.deepStrictEqual(calls, ['/web-ui/app.js']);
    assert.strictEqual(response.body, '{"error":"Unauthorized"}');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer serves root page to authorized remote clients', () => {
    const calls = [];
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            return '<!doctype html><title>authorized remote</title>';
        },
        authorizeRequest(req) {
            calls.push(req.url);
            return { ok: true, mode: 'token' };
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/', socket: { remoteAddress: '192.0.2.10' } }, response);

    assert.strictEqual(response.statusCode, 200);
    assert.deepStrictEqual(calls, ['/']);
    assert.strictEqual(response.body, '<!doctype html><title>authorized remote</title>');
    assert.deepStrictEqual(errors, []);
});

test('createWebServer keeps loopback root page access unchanged', () => {
    let authCalled = false;
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            return '<!doctype html><title>codexmate</title>';
        },
        authorizeRequest() {
            authCalled = true;
            return { ok: false };
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/', socket: { remoteAddress: '127.0.0.1' } }, response);

    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.body, '<!doctype html><title>codexmate</title>');
    assert.strictEqual(authCalled, false);
    assert.deepStrictEqual(errors, []);
});

test('createWebServer returns 500 when fallback bundled html generation throws', () => {
    const { requestHandler, errors } = createWebServerHarness({
        htmlReader() {
            throw new Error('fallback html failed');
        }
    });
    const response = createMockResponse();

    requestHandler({ url: '/' }, response);

    assertInternalServerErrorResponse(response);
    assert.deepStrictEqual(errors, [
        ['! Web UI 资源读取失败 [/]:', 'fallback html failed']
    ]);
});

test('createWebServer prints port override guidance for EACCES listen errors', () => {
    let errorHandler = null;
    let exitCode = null;
    const errors = [];
    const createWebServer = instantiateFunction(createWebServerSource, 'createWebServer', {
        http: {
            createServer() {
                return {
                    listening: false,
                    on() {},
                    once(event, handler) {
                        if (event === 'error') {
                            errorHandler = handler;
                        }
                    },
                    listen() {},
                    close(callback) {
                        if (typeof callback === 'function') {
                            callback();
                        }
                    }
                };
            }
        },
        path,
        __dirname: '/repo',
        readBundledWebUiHtml() {
            return '<!doctype html>';
        },
        PUBLIC_WEB_UI_DYNAMIC_ASSETS: new Map(),
        PUBLIC_WEB_UI_STATIC_ASSETS: new Set(),
        isPathInside() {
            return true;
        },
        fs: {
            existsSync() {
                return false;
            },
            statSync() {
                return {
                    isFile() {
                        return false;
                    }
                };
            },
            createReadStream() {
                throw new Error('unexpected static asset read');
            }
        },
        formatHostForUrl(value) {
            return value;
        },
        DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        isAnyAddressHost() {
            return false;
        },
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        assertRequestAuthorized: mockAssertRequestAuthorized,
        writeJsonResponse: mockWriteJsonResponse,
        isProtectedWebSurfacePath: mockIsProtectedWebSurfacePath,
        readServerToken: defaultAccessControl.readServerToken,
        createWebAccessControlMiddleware: defaultAccessControl.createWebAccessControlMiddleware,
        process: {
            env: {},
            platform: 'linux',
            exit(code) {
                exitCode = code;
            }
        },
        exec() {},
        console: {
            log() {},
            warn() {},
            error(...args) {
                errors.push(args);
            }
        },
        setTimeout,
        Buffer,
        startWinTray() {}
    });

    createWebServer({
        htmlPath: '/repo/web-ui/index.html',
        assetsDir: '/repo/res',
        webDir: '/repo/web-ui',
        host: '127.0.0.1',
        port: 3737,
        openBrowser: false
    });

    assert.strictEqual(typeof errorHandler, 'function');
    errorHandler({ code: 'EACCES', message: 'listen EACCES: permission denied 127.0.0.1:3737' });

    assert.strictEqual(exitCode, 1);
    assert.deepStrictEqual(errors, [
        ['! 启动失败: 没有权限监听 127.0.0.1:3737。'],
        ['  请检查系统/安全软件限制，或更换端口后重试。'],
        ['  临时换端口（macOS/Linux）: CODEXMATE_PORT=8080 codexmate run'],
        ['  临时换端口（Windows PowerShell）: $env:CODEXMATE_PORT=8080; codexmate run'],
        ['  临时换端口（Windows CMD）: set CODEXMATE_PORT=8080 && codexmate run']
    ]);
});

test('createWebServer waits for api readiness probe before auto-opening the browser', () => {
    let listenCallback = null;
    const tokenAccessControl = createAccessControlBindings({ CODEXMATE_HTTP_TOKEN: 'secret-token' });
    let probeRequest = null;
    let assetRequest = null;
    let probeEndHandler = null;
    let assetEndHandler = null;
    let probePayload = '';
    const spawnCalls = [];
    const createWebServer = instantiateFunction(createWebServerSource, 'createWebServer', {
        getUnattendedWorkflowRunner() { return { recover() {} }; },
        http: {
            createServer() {
                return {
                    listening: false,
                    on() {},
                    once() {},
                    listen(_port, _host, callback) {
                        this.listening = true;
                        listenCallback = callback;
                    },
                    close(callback) {
                        this.listening = false;
                        if (typeof callback === 'function') {
                            callback();
                        }
                    }
                };
            },
            request(options, callback) {
                if (options && options.method === 'POST') {
                    probeRequest = { options, callback };
                } else {
                    assetRequest = { options, callback };
                }
                return {
                    on() {},
                    setTimeout() {},
                    destroy() {},
                    end(payload) {
                        probePayload = payload;
                    }
                };
            }
        },
        path,
        __dirname: '/repo',
        readBundledWebUiHtml() {
            return '<!doctype html>';
        },
        PUBLIC_WEB_UI_DYNAMIC_ASSETS: new Map(),
        PUBLIC_WEB_UI_STATIC_ASSETS: new Set(),
        isPathInside() {
            return true;
        },
        fs: {
            existsSync() {
                return false;
            },
            statSync() {
                return {
                    isFile() {
                        return false;
                    }
                };
            },
            createReadStream() {
                throw new Error('unexpected static asset read');
            }
        },
        formatHostForUrl(value) {
            return value;
        },
        DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        isAnyAddressHost() {
            return false;
        },
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        assertRequestAuthorized: mockAssertRequestAuthorized,
        writeJsonResponse: mockWriteJsonResponse,
        isProtectedWebSurfacePath: mockIsProtectedWebSurfacePath,
        readServerToken: tokenAccessControl.readServerToken,
        createWebAccessControlMiddleware: tokenAccessControl.createWebAccessControlMiddleware,
        process: { env: {}, platform: 'win32' },
        spawn(command, args, options) {
            spawnCalls.push({ command, args, options, unrefCalled: false });
            return {
                on() {},
                unref() {
                    spawnCalls[spawnCalls.length - 1].unrefCalled = true;
                }
            };
        },
        console: {
            log() {},
            warn() {},
            error() {}
        },
        setTimeout() {
            throw new Error('unexpected retry');
        },
        Buffer,
        startWinTray() {}
    });

    createWebServer({
        htmlPath: '/repo/web-ui/index.html',
        assetsDir: '/repo/res',
        webDir: '/repo/web-ui',
        host: '127.0.0.1',
        port: 3737,
        openBrowser: true
    });

    listenCallback();
    assert.deepStrictEqual(spawnCalls, []);
    assert.ok(probeRequest, 'should probe the local api before auto-open');
    assert.strictEqual(probeRequest.options.hostname, '127.0.0.1');
    assert.strictEqual(probeRequest.options.port, 3737);
    assert.strictEqual(probeRequest.options.path, '/api');
    assert.strictEqual(probeRequest.options.method, 'POST');
    assert.strictEqual(probeRequest.options.headers.Authorization, 'Bearer secret-token');
    assert.deepStrictEqual(JSON.parse(probePayload), { action: 'health-check', params: {} });

    probeRequest.callback({
        statusCode: 200,
        resume() {},
        on(event, handler) {
            if (event === 'end') {
                probeEndHandler = handler;
            }
        }
    });
    assert.deepStrictEqual(spawnCalls, []);

    probeEndHandler();
    assert.ok(assetRequest, 'should probe the web ui assets before auto-open');
    assert.strictEqual(assetRequest.options.hostname, '127.0.0.1');
    assert.strictEqual(assetRequest.options.port, 3737);
    assert.strictEqual(assetRequest.options.path, '/web-ui/app.js');
    assert.strictEqual(assetRequest.options.method, 'GET');
    assert.strictEqual(assetRequest.options.headers.Authorization, 'Bearer secret-token');

    assetRequest.callback({
        statusCode: 200,
        resume() {},
        on(event, handler) {
            if (event === 'end') {
                assetEndHandler = handler;
            }
        }
    });
    assert.deepStrictEqual(spawnCalls, []);

    assetEndHandler();
    assert.deepStrictEqual(spawnCalls, [{
        command: 'cmd',
        args: ['/c', 'start', '', 'http://127.0.0.1:3737/?token=secret-token'],
        options: {
            stdio: 'ignore',
            detached: true,
            windowsHide: true
        },
        unrefCalled: true
    }]);
});

test('createWebServer health-check does not consume init notice before the first status poll', async () => {
    let requestHandler = null;
    let consumed = 0;
    const createWebServer = instantiateFunction(createWebServerSource, 'createWebServer', {
        http: {
            createServer(handler) {
                requestHandler = handler;
                return {
                    listening: false,
                    on() {},
                    once() {},
                    listen() {},
                    close(callback) {
                        if (typeof callback === 'function') {
                            callback();
                        }
                    }
                };
            }
        },
        path,
        __dirname: '/repo',
        readBundledWebUiHtml() {
            return '<!doctype html>';
        },
        PUBLIC_WEB_UI_DYNAMIC_ASSETS: new Map(),
        PUBLIC_WEB_UI_STATIC_ASSETS: new Set(),
        isPathInside() {
            return true;
        },
        fs: {
            existsSync() {
                return false;
            },
            statSync() {
                return {
                    isFile() {
                        return false;
                    }
                };
            },
            createReadStream() {
                throw new Error('unexpected static asset read');
            }
        },
        formatHostForUrl(value) {
            return value;
        },
        DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        isAnyAddressHost() {
            return false;
        },
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        assertRequestAuthorized: mockAssertRequestAuthorized,
        writeJsonResponse: mockWriteJsonResponse,
        isProtectedWebSurfacePath: mockIsProtectedWebSurfacePath,
        readServerToken: defaultAccessControl.readServerToken,
        createWebAccessControlMiddleware: defaultAccessControl.createWebAccessControlMiddleware,
        process: { env: {}, platform: 'linux' },
        exec() {},
        console: {
            log() {},
            warn() {},
            error() {}
        },
        setTimeout,
        Buffer,
        MAX_API_BODY_SIZE: 1024 * 1024,
        handleImportSkillsZipUpload() {
            throw new Error('unexpected import route');
        },
        readConfigOrVirtualDefault() {
            return {
                config: {},
                isVirtual: false,
                errorType: '',
                reason: ''
            };
        },
        hasConfigLoadError() {
            return false;
        },
        readPositiveIntegerConfigValue() {
            return 0;
        },
        readCurrentModels() {
            return {};
        },
        consumeInitNotice() {
            consumed += 1;
            return 'startup notice';
        },
        getApiToolConfigWriteTarget() {
            return '';
        },
        isToolConfigWriteAllowed() {
            return false;
        },
        readToolConfigPermissions() {
            return { codex: false, claude: false };
        },
        startWinTray() {}
    });

    createWebServer({
        htmlPath: '/repo/web-ui/index.html',
        assetsDir: '/repo/res',
        webDir: '/repo/web-ui',
        host: '127.0.0.1',
        port: 3737,
        openBrowser: false
    });

    async function postApi(body) {
        const listeners = {};
        const req = {
            url: '/api',
            on(event, handler) {
                listeners[event] = handler;
            }
        };
        const res = {
            statusCode: null,
            headers: null,
            body: '',
            writeHead(statusCode, headers) {
                this.statusCode = statusCode;
                this.headers = headers;
            },
            end(bodyText = '') {
                this.body = bodyText;
            }
        };
        requestHandler(req, res);
        listeners.data(Buffer.from(JSON.stringify(body), 'utf-8'));
        await listeners.end();
        res.payload = JSON.parse(res.body || '{}');
        return res;
    }

    const probeResponse = await postApi({ action: 'health-check', params: {} });
    assert.strictEqual(probeResponse.statusCode, 200);
    assert.deepStrictEqual(probeResponse.payload, { ok: true });
    assert.strictEqual(consumed, 0);

    const statusResponse = await postApi({ action: 'status', params: {} });
    assert.strictEqual(statusResponse.statusCode, 200);
    assert.strictEqual(statusResponse.payload.initNotice, 'startup notice');
    assert.strictEqual(consumed, 1);
});

test('createWebServer retries readiness probe failures before auto-opening the browser', () => {
    let listenCallback = null;
    const requestOutcomes = [];
    const timers = [];
    const spawnCalls = [];
    const createWebServer = instantiateFunction(createWebServerSource, 'createWebServer', {
        getUnattendedWorkflowRunner() { return { recover() {} }; },
        http: {
            createServer() {
                return {
                    listening: false,
                    on() {},
                    once() {},
                    listen(_port, _host, callback) {
                        this.listening = true;
                        listenCallback = callback;
                    },
                    close(callback) {
                        this.listening = false;
                        if (typeof callback === 'function') {
                            callback();
                        }
                    }
                };
            },
            request(_options, callback) {
                const outcome = requestOutcomes.shift();
                const handlers = {};
                return {
                    on(event, handler) {
                        handlers[event] = handler;
                    },
                    setTimeout() {},
                    destroy() {},
                    end() {
                        if (outcome === 'error') {
                            handlers.error(new Error('connection refused'));
                            return;
                        }
                        let endHandler = null;
                        callback({
                            statusCode: outcome,
                            resume() {},
                            on(event, handler) {
                                if (event === 'end') {
                                    endHandler = handler;
                                }
                            }
                        });
                        endHandler();
                    }
                };
            }
        },
        path,
        __dirname: '/repo',
        readBundledWebUiHtml() {
            return '<!doctype html>';
        },
        PUBLIC_WEB_UI_DYNAMIC_ASSETS: new Map(),
        PUBLIC_WEB_UI_STATIC_ASSETS: new Set(),
        isPathInside() {
            return true;
        },
        fs: {
            existsSync() {
                return false;
            },
            statSync() {
                return {
                    isFile() {
                        return false;
                    }
                };
            },
            createReadStream() {
                throw new Error('unexpected static asset read');
            }
        },
        formatHostForUrl(value) {
            return value;
        },
        DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        isAnyAddressHost() {
            return false;
        },
        isLoopbackRemoteAddress: mockIsLoopbackRemoteAddress,
        assertRequestAuthorized: mockAssertRequestAuthorized,
        writeJsonResponse: mockWriteJsonResponse,
        isProtectedWebSurfacePath: mockIsProtectedWebSurfacePath,
        readServerToken: defaultAccessControl.readServerToken,
        createWebAccessControlMiddleware: defaultAccessControl.createWebAccessControlMiddleware,
        process: { env: {}, platform: 'linux' },
        spawn(command, args, options) {
            spawnCalls.push({ command, args, options, unrefCalled: false });
            return {
                on() {},
                unref() {
                    spawnCalls[spawnCalls.length - 1].unrefCalled = true;
                }
            };
        },
        console: {
            log() {},
            warn() {},
            error() {}
        },
        setTimeout(callback, ms) {
            timers.push({ callback, ms });
            return timers.length;
        },
        Buffer,
        startWinTray() {}
    });

    // first api probe fails, second api probe succeeds, asset probe succeeds
    requestOutcomes.push('error', 200, 200);
    createWebServer({
        htmlPath: '/repo/web-ui/index.html',
        assetsDir: '/repo/res',
        webDir: '/repo/web-ui',
        host: '127.0.0.1',
        port: 3737,
        openBrowser: true
    });

    listenCallback();
    assert.deepStrictEqual(spawnCalls, []);
    assert.strictEqual(timers.length, 1);
    assert.strictEqual(timers[0].ms, 200);

    timers[0].callback();
    assert.deepStrictEqual(spawnCalls, [{
        command: 'xdg-open',
        args: ['http://127.0.0.1:3737/?token=unit-startup-token'],
        options: {
            stdio: 'ignore',
            detached: true,
            windowsHide: true
        },
        unrefCalled: true
    }]);
});

test('resolveSkillTarget rejects explicit unsupported targets instead of falling back', () => {
    assert.strictEqual(resolveSkillTarget({ targetApp: 'claud' }), null);
    assert.strictEqual(resolveSkillTarget({ targetApp: 'claud', target: 'claude' }), null);
    assert.strictEqual(resolveSkillTarget({ target: 'unknown' }, 'codex'), null);
    assert.strictEqual(resolveSkillTarget({ targetApp: '' }, 'codex'), null);
    assert.strictEqual(resolveSkillTarget({ target: '' }, 'codex'), null);
});

test('resolveSkillTarget keeps targetApp precedence over target', () => {
    assert.deepStrictEqual(
        resolveSkillTarget({ targetApp: 'claude', target: 'codex' }, 'codex'),
        SKILL_TARGETS[1]
    );
    assert.deepStrictEqual(
        resolveSkillTarget({ targetApp: 'codex', target: 'claude' }, 'claude'),
        SKILL_TARGETS[0]
    );
});

test('scanUnmanagedSkills skips entries when the resolved target path is already occupied', () => {
    const scanUnmanagedSkills = instantiateFunction(scanUnmanagedSkillsSource, 'scanUnmanagedSkills', {
        resolveSkillTarget() {
            return { app: 'codex', label: 'Codex', dir: '/tmp/codex-skills' };
        },
        resolveCopyTargetRoot() {
            return '/tmp/codex-skills';
        },
        listSkills() {
            return {
                targetApp: 'codex',
                targetLabel: 'Codex',
                root: '/tmp/codex-skills',
                exists: true,
                items: []
            };
        },
        SKILL_IMPORT_SOURCES: [
            { app: 'codex', label: 'Codex', dir: '/tmp/codex-skills' },
            { app: 'claude', label: 'Claude', dir: '/tmp/claude-skills' }
        ],
        listSkillEntriesByRoot() {
            return [
                { name: 'alpha', path: '/tmp/claude-skills/alpha', sourceType: 'directory' },
                { name: 'beta', path: '/tmp/claude-skills/beta', sourceType: 'directory' }
            ];
        },
        readCodexSkillMetadata(skillPath) {
            return {
                displayName: path.basename(skillPath),
                description: '',
                hasSkillFile: true
            };
        },
        path,
        fs: {
            existsSync(targetPath) {
                return targetPath === '/tmp/codex-skills/alpha';
            }
        }
    });

    const result = scanUnmanagedSkills({ targetApp: 'codex' });

    assert.deepStrictEqual(result.items, [{
        key: 'claude:beta',
        name: 'beta',
        displayName: 'beta',
        description: '',
        sourceApp: 'claude',
        sourceLabel: 'Claude',
        sourcePath: '/tmp/claude-skills/beta',
        sourceType: 'directory',
        hasSkillFile: true
    }]);
});

test('resolveSkillTargetAppFromRequest rejects explicit unsupported query target', () => {
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip?targetApp=claud' }, 'codex'),
        null
    );
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip?target=' }, 'codex'),
        null
    );
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip?target=claude' }, 'codex'),
        'claude'
    );
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip' }, 'claude'),
        'claude'
    );
});

test('resolveSkillTargetAppFromRequest keeps targetApp precedence over target', () => {
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip?target=claude&targetApp=codex' }, 'claude'),
        'codex'
    );
    assert.strictEqual(
        resolveSkillTargetAppFromRequest({ url: '/api/import-skills-zip?target=claude&targetApp=claud' }, 'codex'),
        null
    );
});

test('resolveCopyTargetRoot resolves through the nearest existing parent path', () => {
    const resolveCopyTargetRoot = instantiateFunction(resolveCopyTargetRootSource, 'resolveCopyTargetRoot', {
        path,
        fs: {
            existsSync(targetPath) {
                return targetPath === '/link-target' || targetPath === '/';
            }
        },
        normalizePathForCompare(targetPath) {
            return targetPath === '/link-target' ? '/real/source' : targetPath;
        }
    });

    assert.strictEqual(resolveCopyTargetRoot('/link-target/nested/skills'), '/real/source/nested/skills');
});

test('handleImportSkillsZipUpload keeps forced target app on the codex-only route', async () => {
    let resolverCalls = 0;
    let importedOptions = null;
    const handleImportSkillsZipUpload = instantiateFunction(
        handleImportSkillsZipUploadSource,
        'handleImportSkillsZipUpload',
        {
            normalizeSkillTargetApp(app) {
                const value = typeof app === 'string' ? app.trim().toLowerCase() : '';
                return value === 'codex' || value === 'claude' ? value : '';
            },
            resolveSkillTargetAppFromRequest() {
                resolverCalls += 1;
                return 'claude';
            },
            resolveUploadFileNameFromRequest() {
                return 'codex-skills.zip';
            },
            writeUploadZipStream: async () => ({ zipPath: '/tmp/codex.zip', tempDir: '/tmp/codex-upload' }),
            importSkillsFromZipFile: async (_zipPath, options) => {
                importedOptions = options;
                return { imported: [] };
            },
            writeJsonResponse(res, statusCode, payload) {
                res.statusCode = statusCode;
                res.payload = payload;
            },
            MAX_SKILLS_ZIP_UPLOAD_SIZE: 20 * 1024 * 1024
        }
    );

    const res = {};
    await handleImportSkillsZipUpload({
        method: 'POST',
        url: '/api/import-codex-skills-zip?targetApp=claude',
        headers: {}
    }, res, { targetApp: 'codex' });

    assert.strictEqual(resolverCalls, 0);
    assert(importedOptions, 'importSkillsFromZipFile should receive options');
    assert.strictEqual(importedOptions.targetApp, 'codex');
    assert.strictEqual(res.statusCode, 200);
});

test('handleImportSkillsZipUpload drains request body before method errors', async () => {
    let resumeCalls = 0;
    const handleImportSkillsZipUpload = instantiateFunction(
        handleImportSkillsZipUploadSource,
        'handleImportSkillsZipUpload',
        {
            normalizeSkillTargetApp() {
                return '';
            },
            resolveSkillTargetAppFromRequest() {
                return 'codex';
            },
            resolveUploadFileNameFromRequest() {
                throw new Error('resolveUploadFileNameFromRequest should not run');
            },
            writeUploadZipStream: async () => {
                throw new Error('writeUploadZipStream should not run');
            },
            importSkillsFromZipFile: async () => {
                throw new Error('importSkillsFromZipFile should not run');
            },
            writeJsonResponse(res, statusCode, payload) {
                res.statusCode = statusCode;
                res.payload = payload;
            },
            MAX_SKILLS_ZIP_UPLOAD_SIZE: 20 * 1024 * 1024
        }
    );

    const req = {
        method: 'GET',
        url: '/api/import-skills-zip',
        headers: {},
        resume() {
            resumeCalls += 1;
        }
    };
    const res = {};
    await handleImportSkillsZipUpload(req, res);

    assert.strictEqual(resumeCalls, 1);
    assert.strictEqual(res.statusCode, 405);
    assert.deepStrictEqual(res.payload, { error: 'Method Not Allowed' });
});

test('handleImportSkillsZipUpload drains request body before unsupported target errors', async () => {
    let resumeCalls = 0;
    const handleImportSkillsZipUpload = instantiateFunction(
        handleImportSkillsZipUploadSource,
        'handleImportSkillsZipUpload',
        {
            normalizeSkillTargetApp() {
                return '';
            },
            resolveSkillTargetAppFromRequest() {
                return null;
            },
            resolveUploadFileNameFromRequest() {
                throw new Error('resolveUploadFileNameFromRequest should not run');
            },
            writeUploadZipStream: async () => {
                throw new Error('writeUploadZipStream should not run');
            },
            importSkillsFromZipFile: async () => {
                throw new Error('importSkillsFromZipFile should not run');
            },
            writeJsonResponse(res, statusCode, payload) {
                res.statusCode = statusCode;
                res.payload = payload;
            },
            MAX_SKILLS_ZIP_UPLOAD_SIZE: 20 * 1024 * 1024
        }
    );

    const req = {
        method: 'POST',
        url: '/api/import-skills-zip?target=',
        headers: {},
        resume() {
            resumeCalls += 1;
        }
    };
    const res = {};
    await handleImportSkillsZipUpload(req, res);

    assert.strictEqual(resumeCalls, 1);
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(res.payload, { error: '目标宿主不支持' });
});

test('handleImportSkillsZipUpload derives fallback zip name from the resolved target app', async () => {
    let fallbackName = '';
    let importedOptions = null;
    const handleImportSkillsZipUpload = instantiateFunction(
        handleImportSkillsZipUploadSource,
        'handleImportSkillsZipUpload',
        {
            normalizeSkillTargetApp(app) {
                const value = typeof app === 'string' ? app.trim().toLowerCase() : '';
                return value === 'codex' || value === 'claude' ? value : '';
            },
            resolveSkillTargetAppFromRequest() {
                return 'claude';
            },
            resolveUploadFileNameFromRequest(_req, nextFallbackName) {
                fallbackName = nextFallbackName;
                return nextFallbackName;
            },
            writeUploadZipStream: async () => ({ zipPath: '/tmp/claude.zip', tempDir: '/tmp/claude-upload' }),
            importSkillsFromZipFile: async (_zipPath, options) => {
                importedOptions = options;
                return { imported: [] };
            },
            writeJsonResponse(res, statusCode, payload) {
                res.statusCode = statusCode;
                res.payload = payload;
            },
            MAX_SKILLS_ZIP_UPLOAD_SIZE: 20 * 1024 * 1024
        }
    );

    const res = {};
    await handleImportSkillsZipUpload({
        method: 'POST',
        url: '/api/import-skills-zip?targetApp=claude',
        headers: {}
    }, res);

    assert.strictEqual(fallbackName, 'claude-skills.zip');
    assert(importedOptions, 'importSkillsFromZipFile should receive options');
    assert.strictEqual(importedOptions.targetApp, 'claude');
    assert.strictEqual(importedOptions.fallbackName, 'claude-skills.zip');
    assert.strictEqual(res.statusCode, 200);
});

test('importSkills rejects target roots nested inside the source skill before ensuring the destination root', () => {
    let copyCalls = 0;
    const ensureDirCalls = [];
    let resolvedTargetDir = '';
    const importSkills = instantiateFunction(importSkillsSource, 'importSkills', {
        resolveSkillTarget() {
            return { app: 'codex', label: 'Codex', dir: '/tmp/source/nested' };
        },
        resolveCopyTargetRoot(targetDir) {
            resolvedTargetDir = targetDir;
            return '/tmp/source/nested';
        },
        normalizeCodexSkillName(name) {
            return { name: String(name || '') };
        },
        getSkillImportSourceByApp() {
            return { app: 'claude', label: 'Claude', dir: '/tmp' };
        },
        ensureDir(dir) {
            ensureDirCalls.push(dir);
        },
        path,
        fs: {
            existsSync(targetPath) {
                return targetPath === '/tmp/source';
            },
            lstatSync() {
                return {
                    isDirectory: () => true,
                    isSymbolicLink: () => false
                };
            },
            statSync() {
                return {
                    isDirectory: () => true
                };
            }
        },
        copyDirRecursive() {
            copyCalls += 1;
        },
        removeDirectoryRecursive() {},
        isPathInside(targetPath, rootPath) {
            return targetPath === '/tmp/source/nested' && rootPath === '/tmp/source';
        }
    });

    const result = importSkills({
        targetApp: 'codex',
        items: [{ name: 'source', sourceApp: 'claude' }]
    });

    assert.strictEqual(copyCalls, 0);
    assert.strictEqual(resolvedTargetDir, '/tmp/source/nested');
    assert.deepStrictEqual(ensureDirCalls, []);
    assert.deepStrictEqual(result.imported, []);
    assert.strictEqual(result.failed.length, 1);
    assert.strictEqual(result.failed[0].error, '目标路径不能位于来源 skill 目录内');
});

test('importSkillsFromZipFile rejects target roots nested inside extracted skills before ensuring the destination root', async () => {
    let copyCalls = 0;
    const ensureDirCalls = [];
    const cleanupCalls = [];
    let resolvedTargetDir = '';
    const importSkillsFromZipFile = instantiateFunction(importSkillsFromZipFileSource, 'importSkillsFromZipFile', {
        resolveSkillTarget() {
            return { app: 'codex', label: 'Codex', dir: '/tmp/upload/extract/source/nested' };
        },
        resolveCopyTargetRoot(targetDir) {
            resolvedTargetDir = targetDir;
            return '/tmp/upload/extract/source/nested';
        },
        path,
        fs: {
            realpathSync(targetPath) {
                return targetPath;
            },
            statSync() {
                return {
                    isDirectory: () => true
                };
            },
            existsSync() {
                return false;
            },
            rmSync(targetPath, options) {
                cleanupCalls.push({ targetPath, options });
            }
        },
        inspectZipArchiveLimits: async () => {},
        extractUploadZip: async () => {},
        collectSkillDirectoriesFromRoot() {
            return {
                results: ['/tmp/upload/extract/source'],
                truncated: false
            };
        },
        resolveSkillNameFromImportedDirectory() {
            return { name: 'source' };
        },
        ensureDir(dir) {
            ensureDirCalls.push(dir);
        },
        copyDirRecursive() {
            copyCalls += 1;
        },
        removeDirectoryRecursive() {},
        isPathInside(targetPath, rootPath) {
            return targetPath === '/tmp/upload/extract/source/nested' && rootPath === '/tmp/upload/extract/source';
        },
        MAX_SKILLS_ZIP_ENTRY_COUNT: 100,
        MAX_SKILLS_ZIP_UNCOMPRESSED_BYTES: 1024
    });

    const result = await importSkillsFromZipFile('/tmp/upload/archive.zip', {
        tempDir: '/tmp/upload',
        targetApp: 'codex'
    });

    assert.strictEqual(copyCalls, 0);
    assert.strictEqual(resolvedTargetDir, '/tmp/upload/extract/source/nested');
    assert.deepStrictEqual(ensureDirCalls, []);
    assert.deepStrictEqual(result.imported, []);
    assert.strictEqual(result.failed.length, 1);
    assert.strictEqual(result.failed[0].error, '目标路径不能位于来源 skill 目录内');
    assert.deepStrictEqual(cleanupCalls, [{
        targetPath: '/tmp/upload',
        options: { recursive: true, force: true }
    }]);
});

test('importSkillsFromZipFile still cleans tempDir when target app is unsupported', async () => {
    const cleanupCalls = [];
    const importSkillsFromZipFile = instantiateFunction(importSkillsFromZipFileSource, 'importSkillsFromZipFile', {
        resolveSkillTarget() {
            return null;
        },
        resolveCopyTargetRoot(targetDir) {
            return targetDir;
        },
        path,
        fs: {
            existsSync() {
                return false;
            },
            rmSync(targetPath, options) {
                cleanupCalls.push({ targetPath, options });
            }
        },
        inspectZipArchiveLimits: async () => {
            throw new Error('inspectZipArchiveLimits should not run');
        },
        extractUploadZip: async () => {
            throw new Error('extractUploadZip should not run');
        },
        collectSkillDirectoriesFromRoot() {
            return { results: [], truncated: false };
        },
        resolveSkillNameFromImportedDirectory() {
            return { name: 'demo' };
        },
        ensureDir() {},
        copyDirRecursive() {},
        removeDirectoryRecursive() {},
        isPathInside() {
            return false;
        },
        MAX_SKILLS_ZIP_ENTRY_COUNT: 100,
        MAX_SKILLS_ZIP_UNCOMPRESSED_BYTES: 1024
    });

    const result = await importSkillsFromZipFile('/tmp/upload/archive.zip', {
        tempDir: '/tmp/upload',
        targetApp: 'invalid'
    });

    assert.deepStrictEqual(result, { error: '目标宿主不支持' });
    assert.deepStrictEqual(cleanupCalls, [{
        targetPath: '/tmp/upload',
        options: { recursive: true, force: true }
    }]);
});

test('importSkillsFromZip reuses a target-specific fallback zip name for base64 imports', async () => {
    let uploadArgs = null;
    let importedOptions = null;
    const importSkillsFromZip = instantiateFunction(importSkillsFromZipSource, 'importSkillsFromZip', {
        resolveSkillTarget,
        writeUploadZip(fileBase64, prefix, fileName) {
            uploadArgs = { fileBase64, prefix, fileName };
            return { zipPath: '/tmp/claude.zip', tempDir: '/tmp/claude-upload' };
        },
        importSkillsFromZipFile: async (_zipPath, options) => {
            importedOptions = options;
            return { imported: [] };
        }
    });

    const result = await importSkillsFromZip({
        fileBase64: 'QUJD',
        target: 'claude'
    });

    assert.deepStrictEqual(uploadArgs, {
        fileBase64: 'QUJD',
        prefix: 'codex-skills-import',
        fileName: 'claude-skills.zip'
    });
    assert.deepStrictEqual(importedOptions, {
        tempDir: '/tmp/claude-upload',
        fallbackName: 'claude-skills.zip',
        target: 'claude'
    });
    assert.deepStrictEqual(result, { imported: [] });
});

test('importSkillsFromZip keeps the raw explicit target for downstream validation', async () => {
    let uploadArgs = null;
    let importedOptions = null;
    const importSkillsFromZip = instantiateFunction(importSkillsFromZipSource, 'importSkillsFromZip', {
        resolveSkillTarget,
        writeUploadZip(fileBase64, prefix, fileName) {
            uploadArgs = { fileBase64, prefix, fileName };
            return { zipPath: '/tmp/upload.zip', tempDir: '/tmp/upload-dir' };
        },
        importSkillsFromZipFile: async (_zipPath, options) => {
            importedOptions = options;
            return { error: '目标宿主不支持' };
        }
    });

    const result = await importSkillsFromZip({
        fileBase64: 'QUJD',
        target: 'claud'
    });

    assert.deepStrictEqual(uploadArgs, {
        fileBase64: 'QUJD',
        prefix: 'codex-skills-import',
        fileName: 'codex-skills.zip'
    });
    assert.deepStrictEqual(importedOptions, {
        tempDir: '/tmp/upload-dir',
        fallbackName: 'codex-skills.zip',
        target: 'claud'
    });
    assert.deepStrictEqual(result, { error: '目标宿主不支持' });
});

test('importSkillsFromZip keeps targetApp precedence over target', async () => {
    let uploadArgs = null;
    let importedOptions = null;
    const importSkillsFromZip = instantiateFunction(importSkillsFromZipSource, 'importSkillsFromZip', {
        resolveSkillTarget,
        writeUploadZip(fileBase64, prefix, fileName) {
            uploadArgs = { fileBase64, prefix, fileName };
            return { zipPath: '/tmp/claude.zip', tempDir: '/tmp/claude-upload' };
        },
        importSkillsFromZipFile: async (_zipPath, options) => {
            importedOptions = options;
            return { imported: [] };
        }
    });

    const result = await importSkillsFromZip({
        fileBase64: 'QUJD',
        targetApp: 'claude',
        target: 'codex'
    });

    assert.deepStrictEqual(uploadArgs, {
        fileBase64: 'QUJD',
        prefix: 'codex-skills-import',
        fileName: 'claude-skills.zip'
    });
    assert.deepStrictEqual(importedOptions, {
        tempDir: '/tmp/claude-upload',
        fallbackName: 'claude-skills.zip',
        targetApp: 'claude',
        target: 'codex'
    });
    assert.deepStrictEqual(result, { imported: [] });
});

test('importSkillsFromZip preserves conflicting explicit target keys for downstream rejection', async () => {
    let uploadArgs = null;
    let importedOptions = null;
    const importSkillsFromZip = instantiateFunction(importSkillsFromZipSource, 'importSkillsFromZip', {
        resolveSkillTarget,
        writeUploadZip(fileBase64, prefix, fileName) {
            uploadArgs = { fileBase64, prefix, fileName };
            return { zipPath: '/tmp/upload.zip', tempDir: '/tmp/upload-dir' };
        },
        importSkillsFromZipFile: async (_zipPath, options) => {
            importedOptions = options;
            return { error: '目标宿主不支持' };
        }
    });

    const result = await importSkillsFromZip({
        fileBase64: 'QUJD',
        targetApp: 'claud',
        target: 'claude'
    });

    assert.deepStrictEqual(uploadArgs, {
        fileBase64: 'QUJD',
        prefix: 'codex-skills-import',
        fileName: 'codex-skills.zip'
    });
    assert.deepStrictEqual(importedOptions, {
        tempDir: '/tmp/upload-dir',
        fallbackName: 'codex-skills.zip',
        targetApp: 'claud',
        target: 'claude'
    });
    assert.deepStrictEqual(result, { error: '目标宿主不支持' });
});

test('codex-only zip upload route pins target app before request fallback resolution', () => {
    assert.match(
        cliContent,
        /const forcedTargetApp = normalizeSkillTargetApp\(options && options\.targetApp \? options\.targetApp : ''\);/
    );
    assert.match(
        cliContent,
        /const targetApp = forcedTargetApp \|\| resolveSkillTargetAppFromRequest\(req, 'codex'\);/
    );
});

test('createWebServer rejects remote bridge requests without a Bearer token', () => {
    let bridgeCalls = 0;
    const { requestHandler, errors } = createWebServerHarness({
        env: { CODEXMATE_HTTP_TOKEN: 'secret-token' },
        bridgeHandler() {
            bridgeCalls += 1;
            return true;
        }
    });
    const response = createMockResponse();

    requestHandler({
        url: '/bridge/local/v1',
        headers: {},
        socket: { remoteAddress: '192.168.1.20' }
    }, response);

    assert.strictEqual(response.statusCode, 401);
    assert.strictEqual(response.headers['WWW-Authenticate'], 'Bearer realm="codexmate"');
    assert.deepStrictEqual(JSON.parse(response.body), { error: 'Unauthorized' });
    assert.strictEqual(bridgeCalls, 0);
    assert.deepStrictEqual(errors, []);
});

test('createWebServer rejects remote bridge requests with a wrong Bearer token', () => {
    let bridgeCalls = 0;
    const { requestHandler } = createWebServerHarness({
        env: { CODEXMATE_HTTP_TOKEN: 'secret-token' },
        bridgeHandler() {
            bridgeCalls += 1;
            return true;
        }
    });
    const response = createMockResponse();

    requestHandler({
        url: '/bridge/local/v1',
        headers: { authorization: 'Bearer wrong-token' },
        socket: { remoteAddress: '192.168.1.20' }
    }, response);

    assert.strictEqual(response.statusCode, 401);
    assert.strictEqual(response.headers['WWW-Authenticate'], 'Bearer realm="codexmate"');
    assert.deepStrictEqual(JSON.parse(response.body), { error: 'Unauthorized' });
    assert.strictEqual(bridgeCalls, 0);
});

test('createWebServer forwards remote bridge requests carrying a valid Bearer token', () => {
    let bridgeCalls = 0;
    const { requestHandler } = createWebServerHarness({
        env: { CODEXMATE_HTTP_TOKEN: 'secret-token' },
        bridgeHandler(req, res) {
            bridgeCalls += 1;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return true;
        }
    });
    const response = createMockResponse();

    requestHandler({
        url: '/bridge/local/v1',
        headers: { authorization: 'Bearer secret-token' },
        socket: { remoteAddress: '192.168.1.20' }
    }, response);

    assert.strictEqual(bridgeCalls, 1);
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.body, '{"ok":true}');
});

test('createWebServer rejects peers outside the configured IP allowlist', () => {
    let bridgeCalls = 0;
    const { requestHandler } = createWebServerHarness({
        env: { CODEXMATE_ALLOWED_IPS: '192.168.1.0/24' },
        bridgeHandler() {
            bridgeCalls += 1;
            return true;
        }
    });
    const response = createMockResponse();

    requestHandler({
        url: '/bridge/local/v1',
        headers: {},
        socket: { remoteAddress: '10.0.0.5' }
    }, response);

    assert.strictEqual(response.statusCode, 403);
    assert.deepStrictEqual(JSON.parse(response.body), { error: 'Forbidden' });
    assert.strictEqual(bridgeCalls, 0);
});

test('createWebServer refuses to start a non-loopback listener without a token', () => {
    assert.throws(
        () => createWebServerHarness({ host: '0.0.0.0' }),
        /CODEXMATE_HTTP_TOKEN/
    );
});

test('createWebServer rejects an invalid CODEXMATE_ALLOWED_IPS value', () => {
    assert.throws(
        () => createWebServerHarness({ env: { CODEXMATE_ALLOWED_IPS: '10.0.0.0/99' } }),
        /CODEXMATE_ALLOWED_IPS/
    );
});

test('cmdStart validates the access control configuration before releasing the run port', () => {
    const guardIndex = cmdStartSource.indexOf('assertWebAccessControlConfigured(host)');
    const releaseIndex = cmdStartSource.indexOf('releaseRunPortIfNeeded(port, host)');

    assert(guardIndex >= 0, 'cmdStart should validate the access control configuration');
    assert(releaseIndex >= 0, 'cmdStart should release the run port');
    assert(guardIndex < releaseIndex, 'cmdStart should validate access control before releasing the port');
});

test('only the generic Skills ZIP route opts into backup restore', async () => {
    const calls = [];
    const result = { success: true, imported: [{ name: 'notes' }], skipped: [], failed: [] };
    const handleUpload = instantiateFunction(handleImportSkillsZipUploadSource, 'handleImportSkillsZipUpload', {
        normalizeSkillTargetApp: app => app,
        resolveSkillTargetAppFromRequest: req => new URL(req.url, 'http://localhost').searchParams.get('targetApp'),
        resolveUploadFileNameFromRequest: (_req, fallback) => fallback,
        writeUploadZipStream: async (_req, prefix, fileName, limit) => {
            assert.strictEqual(prefix, 'codex-skills-import');
            assert.strictEqual(limit, 20 * 1024 * 1024);
            return { zipPath: `/tmp/${fileName}`, tempDir: '/tmp/upload' };
        },
        importSkillsFromZipFile: async (zipPath, options) => {
            calls.push({ zipPath, options });
            return result;
        },
        writeJsonResponse: (res, status, body) => Object.assign(res, { status, body }),
        MAX_SKILLS_ZIP_UPLOAD_SIZE: 20 * 1024 * 1024
    });
    for (const [url, forced, app, restoreBackup] of [
        ['/api/import-skills-zip?targetApp=pi&mode=backup', {}, 'pi', true],
        ['/api/import-skills-zip?targetApp=claude', {}, 'claude', false],
        ['/api/import-codex-skills-zip?targetApp=claude&mode=backup', { targetApp: 'codex' }, 'codex', false],
    ]) {
        const res = {};
        await handleUpload({ method: 'POST', url }, res, forced);
        assert.deepStrictEqual(res, { status: 200, body: result });
        assert.deepStrictEqual(calls.pop(), {
            zipPath: `/tmp/${app}-skills.zip`,
            options: { tempDir: '/tmp/upload', fallbackName: `${app}-skills.zip`, targetApp: app,
                ...(restoreBackup ? { restoreBackup } : {}) }
        });
    }
});
