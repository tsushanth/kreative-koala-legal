# Deployed: kreative-koala-legal (Cloudflare Worker, kreativekoala.llc)

| Date | main SHA | Worker version | What went live | Checked |
|---|---|---|---|---|
| 2026-12-11 | 59880c3 | e5cb4529-76d2-46ef-9826-e3786c82b107 | ScanSwift Pro privacy policy and terms (apps/scanswift-pro/privacy, apps/scanswift-pro/terms), support address support@kreativekoala.llc. Deployed with `wrangler deploy` from a clean clone of main. | Both URLs return 200 on kreativekoala.llc and show the .llc address. The upload reported no changed asset files beyond the earlier deploy, so other pages already on main (ext/scribeai-youtube, InboxIQ and VibeBuild privacy text) were not newly published by this run. |

Deploy rule: deploy from a clean clone of main, then add a row here with the main SHA and the Worker version id.
