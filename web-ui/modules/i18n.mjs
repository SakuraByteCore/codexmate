import { DICT } from './i18n.dict.mjs';

const LANGUAGE_META = Object.freeze([
    Object.freeze({ code: 'zh', nativeName: '中文', englishName: 'Chinese', htmlLang: 'zh-CN', dir: 'ltr' }),
    Object.freeze({ code: 'zh-tw', nativeName: '繁體中文', englishName: 'Chinese-TW', htmlLang: 'zh-TW', dir: 'ltr' }),
    Object.freeze({ code: 'en', nativeName: 'English', englishName: 'English', htmlLang: 'en', dir: 'ltr' }),
    Object.freeze({ code: 'ja', nativeName: '日本語', englishName: 'Japanese', htmlLang: 'ja', dir: 'ltr' }),
    Object.freeze({ code: 'vi', nativeName: 'Tiếng Việt', englishName: 'Vietnamese', htmlLang: 'vi', dir: 'ltr' })
]);

function getAvailableLanguages() {
    return LANGUAGE_META.filter((item) => item && item.code && DICT[item.code]);
}

function getDefaultLanguageMeta() {
    const available = getAvailableLanguages();
    return available[0] || LANGUAGE_META[0];
}

function getLanguageMeta(code) {
    const normalized = typeof code === 'string' ? code.trim().toLowerCase() : '';
    return getAvailableLanguages().find((item) => item.code === normalized) || getDefaultLanguageMeta();
}

function normalizeLang(value) {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
    const available = getAvailableLanguages();
    const fallback = available[0] && available[0].code ? available[0].code : 'zh';
    return available.some((item) => item.code === normalized) ? normalized : fallback;
}

function applyDocumentLanguage(next) {
    try {
        if (typeof document === 'undefined' || !document.documentElement) return;
        const meta = getLanguageMeta(next);
        document.documentElement.lang = meta.htmlLang || meta.code || 'zh-CN';
        document.documentElement.dir = meta.dir || 'ltr';
    } catch (_) {}
}

function interpolate(template, params) {
    if (!params || typeof params !== 'object') return template;
    return String(template).replace(/\{(\w+)\}/g, (_, key) => {
        const value = params[key];
        return value === undefined || value === null ? '' : String(value);
    });
}

export function createI18nMethods() {
    return {
        normalizeLang,
        initI18n() {
            const next = normalizeLang(this.lang);
            this.lang = next;
            applyDocumentLanguage(next);
        },
        languageOptions() {
            return getAvailableLanguages();
        },
        paren(text) {
            const value = String(text);
            const lang = normalizeLang(this.lang);
            return (lang === 'zh' || lang === 'zh-tw' || lang === 'ja')
                ? `（${value}）`
                : ` (${value})`;
        },
        currentLanguageLabel() {
            return getLanguageMeta(this.lang).nativeName || '中文';
        },
        toggleLanguageMenu() {
            this.languageMenuOpen = !this.languageMenuOpen;
        },
        closeLanguageMenu(restoreFocus = false) {
            this.languageMenuOpen = false;
            if (restoreFocus) this.$refs?.sideLanguageTrigger?.focus();
        },
        selectLanguage(nextLang) {
            this.setLang(nextLang);
            this.closeLanguageMenu(true);
        },
        handleLanguageMenuFocusOut(event) {
            const currentTarget = event && event.currentTarget;
            const relatedTarget = event && event.relatedTarget;
            if (currentTarget && relatedTarget && currentTarget.contains(relatedTarget)) return;
            this.languageMenuOpen = false;
        },
        openLanguageSettings() {
            if (typeof this.switchMainTab === 'function') {
                this.switchMainTab('settings');
            } else {
                this.mainTab = 'settings';
                if (typeof this.saveNavState === 'function') {
                    this.saveNavState();
                }
            }
            this.settingsTab = 'general';
            this.$nextTick(() => {
                const target = typeof document !== 'undefined'
                    ? document.getElementById('settings-language')
                    : null;
                if (target && typeof target.scrollIntoView === 'function') {
                    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
                }
                const select = typeof document !== 'undefined'
                    ? document.getElementById('settings-language-select')
                    : null;
                if (select && typeof select.focus === 'function') {
                    select.focus();
                }
            });
        },
        setLang(nextLang, options = {}) {
            const next = normalizeLang(nextLang);
            this.lang = next;
            applyDocumentLanguage(next);
            if (!(options && options.persist === false) && typeof this.persistWebUiPreferences === 'function') {
                this.persistWebUiPreferences({ language: next });
            }
        },
        t(key, params = null) {
            const lang = normalizeLang(this.lang);
            const table = DICT[lang] || DICT.zh;
            const fallbackZh = DICT.zh;
            const fallbackEn = DICT.en;
            const raw = (table && table[key]) || (fallbackZh && fallbackZh[key]) || (fallbackEn && fallbackEn[key]) || key;
            return interpolate(raw, params);
        }
    };
}
