// Multi-Tab & Multi-Account Session Manager
// Allows opening and working in multiple accounts simultaneously across separate browser tabs.
(function () {
    const TAB_EMAIL_KEY = 'cardbills_tab_email';
    const TAB_AUTH_KEY = 'cardbills_tab_auth';
    const TAB_HANDLED_PARAM_KEY = 'cardbills_tab_handled_param';
    const TAB_FORCE_AUTH_KEY = 'cardbills_tab_force_auth';

    const SAVED_ACCOUNTS_KEY = 'cardbills_saved_accounts';
    const LAST_ACTIVE_EMAIL_KEY = 'cardbills_last_active_email';
    const MIGRATED_KEY = 'cardbills_migrated_v2';
    const EXPLICIT_SIGNOUT_KEY = 'cardbills_explicit_signout';

    const DATA_KEYS = [
        'cardbills_customers',
        'cardbills_transactions',
        'cardbills_ledger_entries',
        'cardbills_portals',
        'cardbills_pdf_settings',
        'cardbills_expenses',
        'cardbills_extra_profit',
        'cardbills_udhar',
        'cardbills_app_pin',
        'cardbills_pin_enabled',
        'cardbills_pin_last_changed'
    ];

    const SYNC_FLAG_PREFIX = 'cardbills_firebase_synced_';

    // Native Storage methods (bypassing any localStorage overrides)
    const protoGet = Storage.prototype.getItem;
    const protoSet = Storage.prototype.setItem;
    const protoRemove = Storage.prototype.removeItem;

    function rawGet(key) {
        return protoGet.call(window.localStorage, key);
    }

    function rawSet(key, val) {
        return protoSet.call(window.localStorage, key, val);
    }

    function rawRemove(key) {
        return protoRemove.call(window.localStorage, key);
    }

    function encodeEmail(email) {
        return String(email || '').trim().toLowerCase().replace(/\./g, '_').replace(/@/g, '_at_');
    }

    function getScopedPrefix(email) {
        return 'cardbills_u_' + encodeEmail(email) + '::';
    }

    function isScopedKey(key) {
        if (!key) return false;
        if (DATA_KEYS.includes(key)) return true;
        if (key.startsWith(SYNC_FLAG_PREFIX)) return true;
        return false;
    }

    function getSavedAccounts() {
        try {
            const raw = rawGet(SAVED_ACCOUNTS_KEY);
            const list = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(list)) return [];
            return list
                .filter(item => item && typeof item.email === 'string' && item.email.trim())
                .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));
        } catch (e) {
            return [];
        }
    }

    function saveAccountsList(list) {
        try {
            rawSet(SAVED_ACCOUNTS_KEY, JSON.stringify(list));
        } catch (e) { }
    }

    function addSavedAccount(email) {
        const clean = String(email || '').trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        const list = getSavedAccounts().filter(a => a.email.toLowerCase() !== lower);
        list.unshift({ email: clean, lastUsed: Date.now() });
        saveAccountsList(list);
        rawSet(LAST_ACTIVE_EMAIL_KEY, clean);
    }

    function removeSavedAccount(email) {
        const lower = String(email || '').trim().toLowerCase();
        const list = getSavedAccounts().filter(a => a.email.toLowerCase() !== lower);
        saveAccountsList(list);
        const last = rawGet(LAST_ACTIVE_EMAIL_KEY);
        if (last && last.toLowerCase() === lower) {
            if (list.length > 0) {
                rawSet(LAST_ACTIVE_EMAIL_KEY, list[0].email);
            } else {
                rawRemove(LAST_ACTIVE_EMAIL_KEY);
            }
        }
    }

    function clearAccountCache(email) {
        if (!email) return;
        const prefix = getScopedPrefix(email);
        DATA_KEYS.forEach(k => {
            rawRemove(prefix + k);
            rawRemove(prefix + SYNC_FLAG_PREFIX + k);
        });
    }

    function migrateLegacyStorage() {
        if (rawGet(MIGRATED_KEY) === 'true') return;

        const legacyAuth = rawGet('cardbills_auth_user') === 'true';
        const legacyEmail = rawGet('cardbills_logged_in_user_email');

        if (legacyAuth && legacyEmail) {
            addSavedAccount(legacyEmail);
            const prefix = getScopedPrefix(legacyEmail);
            DATA_KEYS.forEach(k => {
                const legacyVal = rawGet(k);
                if (legacyVal !== null && rawGet(prefix + k) === null) {
                    rawSet(prefix + k, legacyVal);
                }
                const legacySyncVal = rawGet(SYNC_FLAG_PREFIX + k);
                if (legacySyncVal !== null && rawGet(prefix + SYNC_FLAG_PREFIX + k) === null) {
                    rawSet(prefix + SYNC_FLAG_PREFIX + k, legacySyncVal);
                }
                rawRemove(k);
                rawRemove(SYNC_FLAG_PREFIX + k);
            });
        }

        rawRemove('cardbills_auth_user');
        rawRemove('cardbills_logged_in_user_email');
        rawSet(MIGRATED_KEY, 'true');
    }

    function cleanUrlSearch() {
        try {
            if (window.location.search) {
                const cleanUrl = window.location.pathname + window.location.hash;
                window.history.replaceState(null, '', cleanUrl);
            }
        } catch (e) { }
    }

    function resolveInitialTabSession() {
        let params;
        try {
            params = new URLSearchParams(window.location.search);
        } catch (e) {
            params = null;
        }

        const paramAuth = params ? params.get('auth') : null;
        const paramAccount = params ? params.get('account') : null;
        const handledParam = sessionStorage.getItem(TAB_HANDLED_PARAM_KEY);
        const forceAuth = sessionStorage.getItem(TAB_FORCE_AUTH_KEY) === 'true';
        const savedAccounts = getSavedAccounts();

        // 1. Explicitly asked to open a new ID / switch screen / signed out in this tab
        if (paramAuth === 'new') {
            cleanUrlSearch();
            if (handledParam !== ('auth=new_' + (params ? params.get('_t') || '' : ''))) {
                sessionStorage.removeItem(TAB_EMAIL_KEY);
                sessionStorage.removeItem(TAB_AUTH_KEY);
                sessionStorage.setItem(TAB_HANDLED_PARAM_KEY, 'auth=new_' + (params ? params.get('_t') || '' : ''));
                sessionStorage.setItem(TAB_FORCE_AUTH_KEY, 'true');
                return;
            }
        }

        // 2. Explicitly opened a specific saved account via ?account=email
        if (paramAccount && handledParam !== ('account=' + paramAccount)) {
            sessionStorage.setItem(TAB_HANDLED_PARAM_KEY, 'account=' + paramAccount);
            sessionStorage.removeItem(TAB_FORCE_AUTH_KEY);
            cleanUrlSearch();
            const matched = savedAccounts.find(a => a.email.toLowerCase() === paramAccount.trim().toLowerCase());
            if (matched) {
                sessionStorage.setItem(TAB_EMAIL_KEY, matched.email);
                sessionStorage.setItem(TAB_AUTH_KEY, 'true');
                addSavedAccount(matched.email);
                return;
            } else {
                sessionStorage.removeItem(TAB_EMAIL_KEY);
                sessionStorage.removeItem(TAB_AUTH_KEY);
                window.__prefillAuthEmail = paramAccount.trim();
                return;
            }
        }

        // If user signed out or switched to auth screen in this tab, stay on Sign In screen
        if (forceAuth) {
            sessionStorage.removeItem(TAB_EMAIL_KEY);
            sessionStorage.removeItem(TAB_AUTH_KEY);
            return;
        }

        // 3. Existing tab session (e.g. refresh or duplicated tab)
        const existingEmail = sessionStorage.getItem(TAB_EMAIL_KEY);
        const existingAuth = sessionStorage.getItem(TAB_AUTH_KEY) === 'true';
        if (existingAuth && existingEmail) {
            return;
        }

        // If user explicitly signed out on this browser (e.g. Phone PWA), do not auto-login
        if (rawGet(EXPLICIT_SIGNOUT_KEY) === 'true') {
            return;
        }

        // 4. Fresh tab with no sessionStorage and no URL param:
        // If only 1 account is saved, auto-attach for seamless single-account reopen.
        // If 2+ accounts are saved, leave unauthenticated so user can pick which ID this tab should open.
        if (savedAccounts.length === 1) {
            sessionStorage.setItem(TAB_EMAIL_KEY, savedAccounts[0].email);
            sessionStorage.setItem(TAB_AUTH_KEY, 'true');
        }
    }

    // Run migration & initial resolution immediately
    migrateLegacyStorage();
    resolveInitialTabSession();

    function getActiveEmail() {
        const auth = sessionStorage.getItem(TAB_AUTH_KEY) === 'true';
        const email = sessionStorage.getItem(TAB_EMAIL_KEY);
        return (auth && email) ? email : null;
    }

    function isTabAuthenticated() {
        return !!getActiveEmail();
    }

    function setTabAccount(email) {
        const clean = String(email || '').trim();
        if (!clean) return;
        rawRemove(EXPLICIT_SIGNOUT_KEY);
        sessionStorage.removeItem(TAB_FORCE_AUTH_KEY);
        sessionStorage.setItem(TAB_EMAIL_KEY, clean);
        sessionStorage.setItem(TAB_AUTH_KEY, 'true');
        addSavedAccount(clean);
    }

    function loginTab(email) {
        setTabAccount(email);
    }

    function navigateWithAccount(email) {
        const baseUrl = window.location.href.split('?')[0].split('#')[0];
        if (window.location.protocol === 'content:') {
            window.location.reload();
            return;
        }
        window.location.replace(baseUrl + '?account=' + encodeURIComponent(email) + '&_t=' + Date.now());
    }

    function switchToAccount(email) {
        const clean = String(email || '').trim();
        if (!clean) return;
        setTabAccount(clean);
        navigateWithAccount(clean);
    }

    function showAuthScreenInPlace() {
        if (typeof window.stopFirebaseSync === 'function') window.stopFirebaseSync();
        if (typeof window.clearAutoLockTimer === 'function') window.clearAutoLockTimer();
        if (typeof window.closeMobileSidebar === 'function') window.closeMobileSidebar();
        if (typeof window.closeAccountSwitcherModal === 'function') window.closeAccountSwitcherModal();

        document.title = 'Maniya Enterprise';

        const lockScrn = document.getElementById('pinLockScreen');
        const authScrn = document.getElementById('authScreen');
        if (lockScrn) lockScrn.style.display = 'none';

        const emailEl = document.getElementById('authEmail');
        const passEl = document.getElementById('authPassword');
        const errEl = document.getElementById('authErrorMsg');
        const submitBtn = document.getElementById('authSubmitBtn');
        if (emailEl) emailEl.value = '';
        if (passEl) passEl.value = '';
        if (errEl) errEl.style.display = 'none';
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Sign In';
        }

        if (typeof window.renderSavedAccountsInAuthScreen === 'function') {
            window.renderSavedAccountsInAuthScreen();
        }

        // Guard saved account cards briefly against mobile ghost-clicks after tapping Sign Out / Switch ID
        const savedSec = document.getElementById('savedAccountsSection');
        if (savedSec) {
            savedSec.style.pointerEvents = 'none';
            setTimeout(() => {
                savedSec.style.pointerEvents = 'auto';
            }, 400);
        }

        if (authScrn) {
            authScrn.style.opacity = '1';
            authScrn.style.display = 'flex';
        }
    }

    function switchTabToAuthScreen() {
        rawSet(EXPLICIT_SIGNOUT_KEY, 'true');
        sessionStorage.removeItem(TAB_EMAIL_KEY);
        sessionStorage.removeItem(TAB_AUTH_KEY);
        sessionStorage.removeItem(TAB_HANDLED_PARAM_KEY);
        sessionStorage.setItem(TAB_FORCE_AUTH_KEY, 'true');
        showAuthScreenInPlace();
    }

    function openNewAccountTab(targetEmail) {
        const baseUrl = window.location.href.split('?')[0].split('#')[0];
        const url = targetEmail
            ? (baseUrl + '?account=' + encodeURIComponent(targetEmail) + '&_t=' + Date.now())
            : (baseUrl + '?auth=new&_t=' + Date.now());
        window.open(url, '_blank');
    }

    function signOutCurrentAccount() {
        const currentEmail = getActiveEmail();
        if (currentEmail) {
            clearAccountCache(currentEmail);
            removeSavedAccount(currentEmail);
        }
        rawSet(EXPLICIT_SIGNOUT_KEY, 'true');
        sessionStorage.removeItem(TAB_EMAIL_KEY);
        sessionStorage.removeItem(TAB_AUTH_KEY);
        sessionStorage.removeItem(TAB_HANDLED_PARAM_KEY);
        sessionStorage.setItem(TAB_FORCE_AUTH_KEY, 'true');
        showAuthScreenInPlace();
    }

    // Patch localStorage methods so all existing app scripts read/write scoped to THIS tab's active account
    window.localStorage.getItem = function (key) {
        if (key === 'cardbills_auth_user') {
            return isTabAuthenticated() ? 'true' : null;
        }
        if (key === 'cardbills_logged_in_user_email') {
            return getActiveEmail();
        }
        if (isScopedKey(key)) {
            const email = getActiveEmail();
            if (!email) return null;
            return rawGet(getScopedPrefix(email) + key);
        }
        return rawGet(key);
    };

    window.localStorage.setItem = function (key, value) {
        if (key === 'cardbills_auth_user') {
            if (value === 'true') {
                sessionStorage.setItem(TAB_AUTH_KEY, 'true');
            } else {
                sessionStorage.removeItem(TAB_AUTH_KEY);
            }
            return;
        }
        if (key === 'cardbills_logged_in_user_email') {
            setTabAccount(value);
            return;
        }
        if (isScopedKey(key)) {
            const email = getActiveEmail();
            if (!email) return;
            rawSet(getScopedPrefix(email) + key, String(value));
            return;
        }
        rawSet(key, String(value));
    };

    window.localStorage.removeItem = function (key) {
        if (key === 'cardbills_auth_user') {
            sessionStorage.removeItem(TAB_AUTH_KEY);
            return;
        }
        if (key === 'cardbills_logged_in_user_email') {
            sessionStorage.removeItem(TAB_EMAIL_KEY);
            return;
        }
        if (isScopedKey(key)) {
            const email = getActiveEmail();
            if (!email) return;
            rawRemove(getScopedPrefix(email) + key);
            return;
        }
        rawRemove(key);
    };

    // Update browser tab title so users can easily distinguish accounts across tabs
    const activeEmail = getActiveEmail();
    if (activeEmail) {
        document.title = 'Maniya Enterprise (' + activeEmail + ')';
    }

    window.CardSession = {
        encodeEmail,
        getScopedPrefix,
        getActiveEmail,
        isTabAuthenticated,
        getSavedAccounts,
        addSavedAccount,
        removeSavedAccount,
        clearAccountCache,
        loginTab,
        navigateWithAccount,
        switchToAccount,
        switchTabToAuthScreen,
        openNewAccountTab,
        signOutCurrentAccount,
        rawGet,
        rawSet,
        rawRemove
    };
})();
