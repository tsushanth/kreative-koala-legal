// /uninstalled?p=<extension id or product key>&v=<version>: opened by Chrome after one of our extensions is removed
// (chrome.runtime.setUninstallURL). Posts to /api/feedback (src/feedback.mjs) only when the person presses Send.
(function () {
  'use strict';
  var NAMES = {
    plghflfobpneelpjmmomlpnmaeldiioa: 'Site Narrator', pfoeoaeneabfdhdiibejegemmfcdlgij: 'VoxKey',
    ocdeebjeffdjmfgmclnlphkhfdcdpdkf: 'SimplyApply', miljjdgnpjdhpphaiamjemkbmnfldeph: 'Dayanchor',
    agofopgagmemehdojkmbdfeidmpihaha: 'Hookshelf', enfpjldiffojfogjccodfahgcebjgfnm: 'Inbox Drawer',
    fdfjgfcekbdpdcokbjpfflbbopkgnabk: 'Onceshow', nlgjllhhcmkejpegdiocdekhdimbfehe: 'SurfSense',
    ipiaffdekmfoblckjodflbihaioiaklo: 'ScribeAI for YouTube', cpmpiefmdemmkdpcbkaleflgghbkalac: 'No Code Chrome Extension builder',
    mopeagkehpihcmcpdlkmmniofdiebllb: 'RiddleBot', lncjhmkmfegldahlpoonaiikpdkbilnk: 'NotifyPal',
    jnpnjhacafeofnnfckcldoopodnnbmck: 'GMail Buddy', mdamjldjbmeephpegkdpjpfmmeflmjbe: 'Doc Buddy',
    bjkjnfmcdmpjgfbmjbdenmoclbiegmoc: 'Sheet Buddy', dookfnnmbamolfmbpbmggnbddddpemnf: 'Smart Job Assistant',
    plncjkkpnlndknkpncaiimmlcpdcmoff: 'Smart Product Comparator', akeffdjmhbagmfcpdchmgbkhbiieagak: 'Site Buddy',
    fngihnfceggicjldpcjkaningfcpjlfh: 'Shop Buddy'
  };
  var q = new URLSearchParams(location.search);
  var pkg = (q.get('p') || '').trim().slice(0, 128);
  var version = (q.get('v') || '').replace(/[^0-9A-Za-z._+-]/g, '').slice(0, 64) || 'unknown';
  var lang = (navigator.language || 'en').slice(0, 35);
  if (!/^[A-Za-z]{2,8}([-_][A-Za-z0-9#]{1,8}){0,4}$/.test(lang)) lang = 'en';

  var form = document.getElementById('form');
  var text = document.getElementById('text');
  var left = document.getElementById('left');
  var send = document.getElementById('send');
  var status = document.getElementById('status');
  if (NAMES[pkg]) {
    document.getElementById('intro').textContent = 'Thanks for trying ' + NAMES[pkg] + '. What went wrong? Your answer helps us fix it.';
    document.title = NAMES[pkg] + ': sorry to see you go';
  }
  text.addEventListener('input', function () { left.textContent = String(2000 - Array.from(text.value).length); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var reasons = Array.prototype.map.call(form.querySelectorAll('input[name="reason"]:checked'), function (b) { return b.value; });
    var note = text.value.trim();
    if (!reasons.length && !note) { status.textContent = 'Pick a reason or type a note first.'; return; }
    if (!pkg) { status.textContent = 'This link is missing the extension name, so we cannot send it. You can email support@kreativekoala.llc instead.'; return; }
    send.disabled = true;
    status.textContent = 'Sending...';
    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ package: pkg, versionName: version, versionCode: 0, locale: lang, answer: 'uninstall',
        placement: 'uninstall', reasons: reasons, text: note || null })
    }).then(function (res) {
      if (res.status === 204) {
        form.innerHTML = '<p><strong>Thank you.</strong> We read every answer.</p>';
        return;
      }
      send.disabled = false;
      status.textContent = res.status === 429 ? 'Too many answers right now. Please try again in a minute.'
        : 'Sorry, that did not go through. You can email support@kreativekoala.llc instead.';
    }).catch(function () {
      send.disabled = false;
      status.textContent = 'No connection. Please try again.';
    });
  });
})();
