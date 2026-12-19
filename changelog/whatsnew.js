/*! KreativeKoala What's new, v1 (2026-12-19). No dependencies, no tracking, no cookies.
 * Feeds: https://kreativekoala.llc/changelog/<id>.json (schema in kreative-koala-legal/changelog/README.md).
 *
 * Web app (a dismissible banner, once per release; a first-time visitor sees nothing):
 *   <script src="https://kreativekoala.llc/changelog/whatsnew.js" defer></script>
 *   <script>addEventListener('DOMContentLoaded', () => KKWhatsNew.banner({ feed: 'https://kreativekoala.llc/changelog/web-audexa-web.json' }))</script>
 *   (or vendor this file and call KKWhatsNew.banner from your bundle; the feed is served with CORS *)
 *
 * Chrome/Edge/Firefox extension (no network, no new permission: notes are bundled at build time):
 *   service worker:  chrome.runtime.onInstalled.addListener((d) => KKWhatsNew.ext.onInstalled(d, chrome));
 *   popup/side panel: KKWhatsNew.ext.panel(document.getElementById('whats-new'), RELEASES, chrome);
 *   where RELEASES is the feed's "releases" array copied into the package (scripts/changelog.mjs can print it).
 */
(function (root) {
  'use strict';

  function pickNotes(notes, lang) {
    if (!notes) return [];
    var keys = Object.keys(notes);
    if (!keys.length) return [];
    var tag = String(lang || 'en');
    if (notes[tag]) return notes[tag];
    var lower = {};
    keys.forEach(function (k) { lower[k.toLowerCase()] = notes[k]; });
    var l = tag.toLowerCase();
    if (lower[l]) return lower[l];
    var base = l.split('-')[0];
    if (lower[base]) return lower[base];
    for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase().split('-')[0] === base) return notes[keys[i]];
    return lower.en || notes[keys[0]];
  }

  function newestLive(releases) {
    var live = (releases || []).filter(function (r) { return r && r.status !== 'pending' && r.versionCode > 0; });
    live.sort(function (a, b) { return b.versionCode - a.versionCode; });
    return live;
  }

  /** Pure: which releases to show given the last code this browser saw (0 = never). */
  function unseen(releases, lastSeen) {
    var live = newestLive(releases);
    if (!live.length) return { show: [], record: lastSeen };
    var newest = live[0].versionCode;
    if (!lastSeen) return { show: [], record: newest }; // first visit: remember, show nothing
    return { show: live.filter(function (r) { return r.versionCode > lastSeen; }).slice(0, 3), record: newest };
  }

  function bulletsFor(releases, lang, max) {
    var out = [];
    releases.forEach(function (r) { pickNotes(r.notes, lang).forEach(function (b) { if (out.length < (max || 6)) out.push(b); }); });
    return out;
  }

  var STRINGS = { en: { title: "What's new", close: 'Close' } };
  function t(lang, key, opts) { return (opts && opts[key]) || (STRINGS[(lang || 'en').split('-')[0]] || STRINGS.en)[key] || STRINGS.en[key]; }

  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderBanner(releases, lang, opts, onClose) {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var box = el('div', 'position:fixed;left:12px;right:12px;' + (opts.position === 'top' ? 'top' : 'bottom') + ':12px;z-index:2147483000;' +
      'max-width:560px;margin:0 auto;padding:14px 44px 12px 16px;border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.18);' +
      'font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;' +
      (dark ? 'background:#2b2d31;color:#e8eaed;' : 'background:#fff;color:#1f1f1f;'));
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.className = 'kk-whatsnew';
    box.appendChild(el('strong', 'display:block;font-size:15px;margin-bottom:4px', t(lang, 'title', opts) + (releases[0].versionName ? ' \u00b7 ' + releases[0].versionName : '')));
    var ul = el('ul', 'margin:0;padding-left:18px');
    bulletsFor(releases, lang, 6).forEach(function (b) { ul.appendChild(el('li', '', b)); });
    box.appendChild(ul);
    var x = el('button', 'position:absolute;top:6px;right:6px;width:36px;height:36px;border:0;background:none;color:inherit;font-size:18px;cursor:pointer', '\u2715');
    x.setAttribute('aria-label', t(lang, 'close', opts));
    x.onclick = function () { box.remove(); onClose(); };
    box.appendChild(x);
    document.body.appendChild(box);
    return box;
  }

  /**
   * Web banner. opts: { feed (URL, required), lang (default navigator.language), position: 'bottom'|'top',
   * title, close (label overrides), onShow(release), timeoutMs (default 4000) }. Never throws; resolves to true if shown.
   */
  function banner(opts) {
    opts = opts || {};
    var key = 'kkwn:' + opts.feed;
    var lang = opts.lang || (navigator.language || 'en');
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl && setTimeout(function () { ctl.abort(); }, opts.timeoutMs || 4000);
    return fetch(opts.feed, { signal: ctl && ctl.signal, credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (feed) {
        if (!feed) return false;
        var last = 0;
        try { last = Number(localStorage.getItem(key)) || 0; } catch (e) { return false; }
        var d = unseen(feed.releases, last);
        var store = function () { try { localStorage.setItem(key, String(d.record)); } catch (e) { /* private mode */ } };
        if (!d.show.length) { if (d.record !== last) store(); return false; }
        renderBanner(d.show, lang, opts, store);
        if (opts.onShow) try { opts.onShow(d.show[0]); } catch (e) { /* host bug */ }
        return true;
      })
      .catch(function () { return false; })
      .then(function (v) { if (timer) clearTimeout(timer); return v; });
  }

  var ext = {
    /** Service worker: on an update, badge "NEW" and remember the version. Fresh installs get nothing. */
    onInstalled: function (details, api) {
      api = api || root.chrome;
      if (!details || details.reason !== 'update' || !api) return;
      var v = api.runtime.getManifest().version;
      if (details.previousVersion === v) return;
      try {
        api.storage.local.set({ kkwnPending: v });
        (api.action || api.browserAction).setBadgeText({ text: 'NEW' });
      } catch (e) { /* no badge API: the panel still works */ }
    },
    /**
     * Popup/side panel: if an update is pending, render the notes of releases newer than the previous version into [container]
     * (bundled RELEASES, versionName compared as dotted numbers), then clear the badge. Resolves to true if shown.
     */
    panel: function (container, releases, api, opts) {
      api = api || root.chrome;
      opts = opts || {};
      return new Promise(function (resolve) {
        api.storage.local.get('kkwnPending', function (o) {
          var v = o && o.kkwnPending;
          if (!v || !container) return resolve(false);
          var rel = newestLive(releases).filter(function (r) { return cmp(r.versionName, v) <= 0; }).slice(0, 1);
          if (!rel.length) return resolve(false);
          var lang = opts.lang || (api.i18n && api.i18n.getUILanguage()) || 'en';
          container.textContent = '';
          container.appendChild(el('strong', '', t(lang, 'title', opts) + ' \u00b7 ' + rel[0].versionName));
          var ul = el('ul', 'margin:4px 0 0;padding-left:18px');
          bulletsFor(rel, lang, 6).forEach(function (b) { ul.appendChild(el('li', '', b)); });
          container.appendChild(ul);
          container.hidden = false;
          try {
            api.storage.local.remove('kkwnPending');
            (api.action || api.browserAction).setBadgeText({ text: '' });
          } catch (e) { /* ignore */ }
          resolve(true);
        });
      });
    },
  };

  function cmp(a, b) {
    var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (x[i] || 0) - (y[i] || 0);
      if (d) return d < 0 ? -1 : 1;
    }
    return 0;
  }

  var api = { banner: banner, ext: ext, pickNotes: pickNotes, unseen: unseen, compareVersions: cmp };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KKWhatsNew = api;
})(typeof self !== 'undefined' ? self : this);
