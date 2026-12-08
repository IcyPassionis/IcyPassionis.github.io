// Minimal EN/TR i18n. No build step, works on GitHub Pages and from file://.
//
// Dictionaries are plain scripts (scripts/i18n/en.js, tr.js) that fill window.I18N.<lang>.
// Mark text in HTML with data-i18n="key" (swaps textContent) and attributes with
// data-i18n-attr="alt:key;aria-label:key2". English stays in the HTML as the default text.
// Missing or empty keys fall back to English.
//
// Public API (window.i18n): t(key, vars), getLang(), setLang(lang), apply().
// After every language change the document gets an "i18n:change" event
// so scripts that build text dynamically can redraw.

(function () {
    'use strict';

    var STORAGE_KEY = 'portfolio-lang';
    var SUPPORTED = ['en', 'tr'];
    var LOCALES = { en: 'en-GB', tr: 'tr-TR' };
    var dicts = window.I18N || {};

    function readStored() {
        try {
            var stored = localStorage.getItem(STORAGE_KEY);
            return SUPPORTED.indexOf(stored) !== -1 ? stored : null;
        } catch (e) {
            return null;
        }
    }

    function store(lang) {
        try {
            localStorage.setItem(STORAGE_KEY, lang);
        } catch (e) { /* private mode / blocked storage: just don't remember */ }
    }

    function detect() {
        var fromUrl = /[?&]lang=(en|tr)\b/.exec(window.location.search);
        if (fromUrl) {
            store(fromUrl[1]);
            return fromUrl[1];
        }
        var stored = readStored();
        if (stored) return stored;
        var nav = (navigator.language || '').toLowerCase();
        return nav.indexOf('tr') === 0 ? 'tr' : 'en';
    }

    var lang = detect();

    function lookup(key) {
        var value = dicts[lang] && dicts[lang][key];
        if (!value) value = dicts.en && dicts.en[key];
        return value || '';
    }

    function t(key, vars) {
        var text = lookup(key) || key;
        if (vars) {
            text = text.replace(/\{(\w+)\}/g, function (match, name) {
                return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match;
            });
        }
        return text;
    }

    function apply() {
        document.documentElement.lang = lang;

        document.querySelectorAll('[data-i18n]').forEach(function (el) {
            var text = lookup(el.getAttribute('data-i18n'));
            if (text) el.textContent = text;
        });

        document.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
            el.getAttribute('data-i18n-attr').split(';').forEach(function (pair) {
                var cut = pair.indexOf(':');
                if (cut === -1) return;
                var text = lookup(pair.slice(cut + 1).trim());
                if (text) el.setAttribute(pair.slice(0, cut).trim(), text);
            });
        });

        var current = document.getElementById('navbar_language-current');
        if (current) current.textContent = lang.toUpperCase();
        document.querySelectorAll('.navbar-language-option').forEach(function (option) {
            option.classList.toggle('active', option.dataset.language === lang);
        });
    }

    function setLang(next) {
        if (SUPPORTED.indexOf(next) === -1) return;
        lang = next;
        store(lang);
        apply();
        document.dispatchEvent(new CustomEvent('i18n:change', { detail: { lang: lang } }));
    }

    window.i18n = {
        t: t,
        apply: apply,
        setLang: setLang,
        getLang: function () { return lang; },
        locale: function () { return LOCALES[lang]; }
    };

    // English is already in the HTML, so only touch the page when another language is needed.
    if (lang === 'en') {
        document.documentElement.lang = 'en';
    } else {
        apply();
    }
})();
