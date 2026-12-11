const SETTINGS_TABS = ['general', 'data'];

export function createSessionTrashMethods(options = {}) {
    const {
        api,
        sessionTrashListLimit = 500,
        sessionTrashPageSize = 200
    } = options;

    return {
        buildSessionTrashItemFromSession(session, result = {}) {
            const deletedAt = typeof result.deletedAt === 'string' && result.deletedAt
                ? result.deletedAt
                : new Date().toISOString();
            const source = session && (session.source === 'claude' || session.source === 'gemini' || session.source === 'codebuddy' || session.source === 'pi')
                ? session.source
                : 'codex';
            return {
                trashId: typeof result.trashId === 'string' ? result.trashId : '',
                source,
                sourceLabel: session && typeof session.sourceLabel === 'string' && session.sourceLabel
                    ? session.sourceLabel
                    : (source === 'claude' ? 'Claude Code' : (source === 'gemini' ? 'Gemini CLI' : (source === 'pi' ? 'Pi' : (source === 'codebuddy' ? 'CodeBuddy Code' : 'Codex')))),
                sessionId: session && typeof session.sessionId === 'string' ? session.sessionId : '',
                title: session && typeof session.title === 'string' && session.title
                    ? session.title
                    : (session && typeof session.sessionId === 'string' ? session.sessionId : ''),
                cwd: session && typeof session.cwd === 'string' ? session.cwd : '',
                createdAt: session && typeof session.createdAt === 'string' ? session.createdAt : '',
                updatedAt: session && typeof session.updatedAt === 'string' ? session.updatedAt : '',
                deletedAt,
                messageCount: Number.isFinite(Number(result && result.messageCount))
                    ? Math.max(0, Math.floor(Number(result.messageCount)))
                    : (Number.isFinite(Number(session && session.messageCount))
                        ? Math.max(0, Math.floor(Number(session.messageCount)))
                        : 0),
                originalFilePath: session && typeof session.filePath === 'string' ? session.filePath : '',
                provider: session && typeof session.provider === 'string' ? session.provider : source,
                keywords: Array.isArray(session && session.keywords) ? session.keywords : [],
                capabilities: session && typeof session.capabilities === 'object' && session.capabilities
                    ? session.capabilities
                    : {},
                claudeIndexPath: '',
                claudeIndexEntry: null,
                trashFilePath: ''
            };
        },

        prependSessionTrashItem(item, options = {}) {
            if (!item || !item.trashId) {
                return;
            }
            const existing = Array.isArray(this.sessionTrashItems) ? this.sessionTrashItems : [];
            const filtered = existing.filter((entry) => this.getSessionTrashActionKey(entry) !== item.trashId);
            const nextItems = [item, ...filtered].slice(0, sessionTrashListLimit);
            const previousTotalCount = Number(this.sessionTrashTotalCount);
            const normalizedPreviousTotal = Number.isFinite(previousTotalCount) && previousTotalCount >= 0
                ? Math.max(existing.length, Math.floor(previousTotalCount))
                : existing.length;
            this.sessionTrashItems = nextItems;
            const previousVisibleCount = Number(this.sessionTrashVisibleCount);
            const normalizedPreviousVisibleCount = Number.isFinite(previousVisibleCount) && previousVisibleCount > 0
                ? Math.floor(previousVisibleCount)
                : sessionTrashPageSize;
            const wasFullyExpanded = normalizedPreviousVisibleCount >= existing.length
                || normalizedPreviousVisibleCount >= normalizedPreviousTotal;
            if (wasFullyExpanded) {
                this.sessionTrashVisibleCount = Math.min(
                    normalizedPreviousVisibleCount + 1,
                    nextItems.length || (normalizedPreviousVisibleCount + 1)
                );
            }
            const fallbackTotalCount = filtered.length === existing.length
                ? normalizedPreviousTotal + 1
                : normalizedPreviousTotal;
            this.sessionTrashTotalCount = this.normalizeSessionTrashTotalCount(
                options && options.totalCount !== undefined
                    ? options.totalCount
                    : fallbackTotalCount,
                nextItems
            );
        },

        normalizeSessionTrashTotalCount(totalCount, fallbackItems = this.sessionTrashItems) {
            const fallbackCount = Array.isArray(fallbackItems) ? fallbackItems.length : 0;
            const numericTotal = Number(totalCount);
            if (!Number.isFinite(numericTotal) || numericTotal < 0) {
                return fallbackCount;
            }
            return Math.floor(numericTotal);
        },

        getSessionTrashViewState() {
            const trashEnabled = this.sessionTrashEnabled !== false;
            // 回收站已关闭：即便残留旧列表也只展示已禁用态，不展示陈旧内容
            if (!trashEnabled) {
                return 'disabled';
            }
            if (this.sessionTrashLoading && !this.sessionTrashLoadedOnce) {
                return 'loading';
            }
            const totalCount = Number(this.sessionTrashCount);
            const normalizedTotalCount = Number.isFinite(totalCount) && totalCount >= 0
                ? Math.floor(totalCount)
                : 0;
            const hasVisibleItems = Array.isArray(this.sessionTrashItems) && this.sessionTrashItems.length > 0;
            if (this.sessionTrashLastLoadFailed && (!this.sessionTrashLoadedOnce || !hasVisibleItems)) {
                return 'retry';
            }
            if (!this.sessionTrashLoadedOnce) {
                return normalizedTotalCount > 0 ? 'retry' : 'empty';
            }
            if (normalizedTotalCount === 0) {
                return 'empty';
            }
            return hasVisibleItems ? 'list' : 'retry';
        },

        issueSessionTrashCountRequestToken() {
            const currentToken = Number(this.sessionTrashCountRequestToken);
            const nextToken = Number.isFinite(currentToken) && currentToken >= 0
                ? Math.floor(currentToken) + 1
                : 1;
            this.sessionTrashCountRequestToken = nextToken;
            return nextToken;
        },

        issueSessionTrashListRequestToken() {
            const currentToken = Number(this.sessionTrashListRequestToken);
            const nextToken = Number.isFinite(currentToken) && currentToken >= 0
                ? Math.floor(currentToken) + 1
                : 1;
            this.sessionTrashListRequestToken = nextToken;
            return nextToken;
        },

        invalidateSessionTrashRequests() {
            this.issueSessionTrashCountRequestToken();
            return this.issueSessionTrashListRequestToken();
        },

        isLatestSessionTrashCountRequestToken(token) {
            return Number(token) === Number(this.sessionTrashCountRequestToken);
        },

        isLatestSessionTrashListRequestToken(token) {
            return Number(token) === Number(this.sessionTrashListRequestToken);
        },

        resetSessionTrashVisibleCount() {
            const totalItems = Array.isArray(this.sessionTrashItems) ? this.sessionTrashItems.length : 0;
            this.sessionTrashVisibleCount = Math.min(totalItems, sessionTrashPageSize) || sessionTrashPageSize;
        },

        loadMoreSessionTrashItems() {
            const totalItems = Array.isArray(this.sessionTrashItems) ? this.sessionTrashItems.length : 0;
            const visibleCount = Number(this.sessionTrashVisibleCount);
            const safeVisibleCount = Number.isFinite(visibleCount) && visibleCount > 0
                ? Math.floor(visibleCount)
                : sessionTrashPageSize;
            this.sessionTrashVisibleCount = Math.min(totalItems, safeVisibleCount + sessionTrashPageSize);
        },

        clearActiveSessionState() {
            this.activeSession = null;
            this.activeSessionMessages = [];
            this.resetSessionDetailPagination();
            this.resetSessionPreviewMessageRender();
            this.activeSessionDetailError = '';
            this.activeSessionDetailClipped = false;
            this.cancelSessionTimelineSync();
            this.sessionTimelineActiveKey = '';
            this.clearSessionTimelineRefs();
        },

        async removeSessionFromCurrentList(session) {
            const sessionKey = this.getSessionExportKey(session);
            if (!sessionKey) {
                return;
            }
            const currentList = Array.isArray(this.sessionsList) ? [...this.sessionsList] : [];
            const removedIndex = currentList.findIndex((item) => this.getSessionExportKey(item) === sessionKey);
            if (removedIndex < 0) {
                return;
            }
            const activeKey = this.activeSession ? this.getSessionExportKey(this.activeSession) : '';
            const renderedList = Array.isArray(this.sortedSessionsList) ? this.sortedSessionsList : [];
            const renderedIndex = renderedList.findIndex((item) => this.getSessionExportKey(item) === sessionKey);
            let nextActiveKey = '';
            if (activeKey === sessionKey && renderedIndex >= 0) {
                const fallbackSession = renderedList[renderedIndex - 1] || renderedList[renderedIndex + 1] || null;
                nextActiveKey = fallbackSession ? this.getSessionExportKey(fallbackSession) : '';
            }
            currentList.splice(removedIndex, 1);
            this.sessionsList = currentList;
            this.syncSessionPathOptionsForSource(
                this.sessionFilterSource,
                this.extractPathOptionsFromSessions(currentList),
                false
            );
            if (activeKey !== sessionKey) {
                return;
            }
            if (currentList.length === 0) {
                this.clearActiveSessionState();
                return;
            }
            const nextSession = currentList.find((item) => this.getSessionExportKey(item) === nextActiveKey)
                || currentList[Math.min(removedIndex, currentList.length - 1)];
            if (!nextSession) {
                this.clearActiveSessionState();
                return;
            }
            await this.selectSession(nextSession);
        },

        normalizeSettingsTab(tab) {
            // Old About preferences now select the shared maintenance workspace.
            if (tab === 'about') return 'data';
            return SETTINGS_TABS.includes(tab) ? tab : 'general';
        },

        async onSettingsTabClick(tab) {
            await this.switchSettingsTab(tab);
        },

        async onSettingsTabKeydown(event, tab) {
            if (!event) {
                return;
            }
            const tabs = SETTINGS_TABS;
            const currentTab = this.normalizeSettingsTab(tab || this.settingsTab);
            const currentIndex = Math.max(0, tabs.indexOf(currentTab));
            let nextIndex = currentIndex;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                nextIndex = (currentIndex + 1) % tabs.length;
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
            } else if (event.key === 'Home') {
                nextIndex = 0;
            } else if (event.key === 'End') {
                nextIndex = tabs.length - 1;
            } else {
                return;
            }
            event.preventDefault();
            const nextTab = tabs[nextIndex];
            await this.switchSettingsTab(nextTab);
            const target = typeof document !== 'undefined'
                ? document.getElementById(`settings-tab-${nextTab}`)
                : null;
            if (target && typeof target.focus === 'function') {
                target.focus();
            }
        },

        async switchSettingsTab(tab, options = {}) {
            const nextTab = this.normalizeSettingsTab(tab);
            this.settingsTab = nextTab;
            if (typeof this.saveNavState === 'function') {
                this.saveNavState();
            }
            if (nextTab !== 'data') {
                return;
            }
        },

        async loadSessionTrashCount(options = {}) {
            if (this.sessionTrashCountLoading) {
                this.sessionTrashCountPendingOptions = {
                    ...(this.sessionTrashCountPendingOptions || {}),
                    ...(options || {})
                };
                return;
            }
            const requestToken = this.issueSessionTrashCountRequestToken();
            this.sessionTrashCountLoading = true;
            try {
                const res = await api('list-session-trash', { countOnly: true });
                if (!this.isLatestSessionTrashCountRequestToken(requestToken)) {
                    return;
                }
                if (res.error) {
                    if (options.silent !== true) {
                        this.showMessage(res.error, 'error');
                    }
                    return;
                }
                this.sessionTrashTotalCount = this.normalizeSessionTrashTotalCount(
                    res.totalCount,
                    this.sessionTrashItems
                );
                this.sessionTrashCountLoadedOnce = true;
            } catch (e) {
                if (this.isLatestSessionTrashCountRequestToken(requestToken) && options.silent !== true) {
                    this.showMessage(this.t('settings.trash.loadCountFail'), 'error');
                }
            } finally {
                this.sessionTrashCountLoading = false;
                const pendingOptions = this.sessionTrashCountPendingOptions;
                this.sessionTrashCountPendingOptions = null;
                if (pendingOptions) {
                    await this.loadSessionTrashCount(pendingOptions);
                }
            }
        },

        normalizeSessionTrashRetentionDays(value) {
            const numeric = Number(value);
            if (!Number.isFinite(numeric) || numeric < 1) {
                return 30;
            }
            return Math.min(365, Math.max(1, Math.floor(numeric)));
        },

        setSessionTrashRetentionDays(days) {
            const normalized = this.normalizeSessionTrashRetentionDays(days);
            this.sessionTrashRetentionDays = normalized;
            if (typeof this.persistWebUiPreferences === 'function') {
                this.persistWebUiPreferences({ sessionTrashRetentionDays: normalized });
            }
        },

        getSessionTrashActionKey(item) {
            return item && typeof item.trashId === 'string' ? item.trashId : '';
        },

        isSessionTrashActionBusy(item) {
            const key = typeof item === 'string' ? item : this.getSessionTrashActionKey(item);
            return !!(key && (this.sessionTrashRestoring[key] || this.sessionTrashPurging[key]));
        },

        async loadSessionTrash(options = {}) {
            if (this.sessionTrashLoading) {
                this.sessionTrashPendingOptions = {
                    ...(this.sessionTrashPendingOptions || {}),
                    ...(options || {})
                };
                return;
            }
            const requestToken = this.issueSessionTrashListRequestToken();
            this.sessionTrashLoading = true;
            this.sessionTrashLastLoadFailed = false;
            let loadSucceeded = false;
            try {
                const res = await api('list-session-trash', {
                    limit: sessionTrashListLimit,
                    forceRefresh: !!options.forceRefresh,
                    retentionDays: this.sessionTrashRetentionDays
                });
                if (!this.isLatestSessionTrashListRequestToken(requestToken)) {
                    return;
                }
                if (res.error) {
                    this.sessionTrashLastLoadFailed = true;
                    this.showMessage(res.error, 'error');
                    return;
                }
                const nextItems = Array.isArray(res.items) ? res.items : [];
                this.sessionTrashItems = nextItems;
                this.resetSessionTrashVisibleCount();
                this.sessionTrashTotalCount = this.normalizeSessionTrashTotalCount(res.totalCount, nextItems);
                this.sessionTrashCountLoadedOnce = true;
                this.sessionTrashLastLoadFailed = false;
                loadSucceeded = true;
            } catch (e) {
                if (this.isLatestSessionTrashListRequestToken(requestToken)) {
                    this.sessionTrashLastLoadFailed = true;
                    this.showMessage(this.t('settings.trash.loadFail'), 'error');
                }
            } finally {
                this.sessionTrashLoading = false;
                if (loadSucceeded) {
                    this.sessionTrashLoadedOnce = true;
                }
                const pendingOptions = this.sessionTrashPendingOptions;
                this.sessionTrashPendingOptions = null;
                if (pendingOptions) {
                    await this.loadSessionTrash(pendingOptions);
                }
            }
        },

        async restoreSessionTrash(item) {
            const key = this.getSessionTrashActionKey(item);
            if (!key || this.isSessionTrashActionBusy(key) || this.sessionTrashClearing) {
                return;
            }
            this.sessionTrashRestoring[key] = true;
            try {
                const res = await api('restore-session-trash', { trashId: key });
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }
                this.showMessage(this.t('settings.trash.restored'), 'success');
                if (typeof this.invalidateSessionsUsageData === 'function') {
                    this.invalidateSessionsUsageData({ preserveList: true });
                }
                this.invalidateSessionTrashRequests();
                await this.loadSessionTrash({ forceRefresh: true });
                if (this.sessionsLoadedOnce) {
                    await this.loadSessions();
                }
            } catch (e) {
                this.showMessage(this.t('settings.trash.restoreFail'), 'error');
            } finally {
                this.sessionTrashRestoring[key] = false;
            }
        },

        async purgeSessionTrash(item) {
            const key = this.getSessionTrashActionKey(item);
            if (!key || this.isSessionTrashActionBusy(key) || this.sessionTrashClearing) {
                return;
            }
            const confirmed = await this.requestConfirmDialog({
                title: this.t('settings.trash.purgeConfirmTitle'),
                message: this.t('settings.trash.purgeConfirmMessage'),
                confirmText: this.t('settings.trash.purge'),
                cancelText: this.t('confirm.cancel'),
                danger: true
            });
            if (!confirmed) {
                return;
            }
            this.sessionTrashPurging[key] = true;
            try {
                const res = await api('purge-session-trash', { trashId: key });
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }
                this.showMessage(this.t('settings.trash.purged'), 'success');
                this.invalidateSessionTrashRequests();
                await this.loadSessionTrash({ forceRefresh: true });
            } catch (e) {
                this.showMessage(this.t('settings.trash.purgeFail'), 'error');
            } finally {
                this.sessionTrashPurging[key] = false;
            }
        },

        async clearSessionTrash() {
            const normalizedCount = Number(this.sessionTrashCount);
            if (this.sessionTrashClearing || !Number.isFinite(normalizedCount) || normalizedCount <= 0) {
                return;
            }
            const confirmed = await this.requestConfirmDialog({
                title: this.t('settings.trash.clearConfirmTitle'),
                message: this.t('settings.trash.clearConfirmMessage'),
                confirmText: this.t('settings.trash.clearConfirmButton'),
                cancelText: this.t('confirm.cancel'),
                danger: true
            });
            if (!confirmed) {
                return;
            }
            this.sessionTrashClearing = true;
            try {
                const res = await api('purge-session-trash', { all: true });
                if (res.error) {
                    this.showMessage(res.error, 'error');
                    return;
                }
                this.showMessage(this.t('settings.trash.cleared'), 'success');
                this.invalidateSessionTrashRequests();
                await this.loadSessionTrash({ forceRefresh: true });
            } catch (e) {
                this.showMessage(this.t('settings.trash.clearFail'), 'error');
            } finally {
                this.sessionTrashClearing = false;
            }
        }
    };
}
