// Thin wrapper around the static assets: HTTP -> HTTPS, security headers, /account-deletion alias,
// the signed one-click /unsubscribe route (src/unsubscribe.mjs; docs/unsubscribe/README.md) and the anonymous
// once-a-day extension usage count /v1/ext-ping (src/extping.mjs; docs/ext-ping/README.md), and CORS on /changelog/*
// (changelog/README.md), and the in-app feedback endpoint /api/feedback (src/feedback.mjs; docs/feedback/README.md).
// scheduled: the daily cron in wrangler.toml [triggers] deletes app_feedback rows older than 24 months (src/feedback-purge.mjs).
import { handleUnsubscribe, isUnsubscribePath } from './src/unsubscribe.mjs';
import { handleExtPing, isExtPingPath } from './src/extping.mjs';
import { handleFeedback, isFeedbackPath } from './src/feedback.mjs';
import { purgeOldFeedback } from './src/feedback-purge.mjs';

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' https://cloudflareinsights.com",
  "form-action 'self' https://formsubmit.co",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // One host for search: www.kreativekoala.llc served every page as a copy with no canonical.
    if (url.hostname === 'www.kreativekoala.llc') {
      url.hostname = 'kreativekoala.llc';
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/account-deletion' || url.pathname === '/account-deletion/') {
      url.pathname = '/delete-account';
      return Response.redirect(url.toString(), 301);
    }
    if (isUnsubscribePath(url.pathname)) {
      return handleUnsubscribe(request, env);
    }
    if (isExtPingPath(url.pathname)) {
      return handleExtPing(request, env);
    }
    if (isFeedbackPath(url.pathname)) {
      return handleFeedback(request, env);
    }
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    headers.set('Strict-Transport-Security', 'max-age=31536000');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (url.pathname.startsWith('/changelog/')) {
      // Changelog feeds are read by web apps and extensions on other origins; short cache so a new entry shows within minutes.
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cache-Control', 'public, max-age=300');
    }
    if ((headers.get('Content-Type') || '').startsWith('text/html')) {
      headers.set('Content-Security-Policy', CSP);
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },

  // Cron Triggers (wrangler.toml [triggers]). One cron today: "17 9 * * *" = the app_feedback retention purge.
  // A failed purge throws so the run shows as an error in the dashboard's Cron events; tomorrow's run retries.
  async scheduled(controller, env, ctx) {
    const result = await purgeOldFeedback(env);
    if (!result.ok) throw new Error('feedback-purge failed');
  },
};
