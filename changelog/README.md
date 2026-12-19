# Changelog feeds

One file per app: `changelog/<id>.json`, served at `https://kreativekoala.llc/changelog/<id>.json` (CORS `*`, 5-minute cache).
`<id>` is the Android applicationId (e.g. `com.listenai`), `web-<fly app>` for a web app, `ext-<slug>` for an extension.
Written once; everything else is generated from it:

- Android apps read it with the `:whatsnew` module (RatingKit-Android repo): "New in version X" with an Update button, "What's
  new" once after an update, one notification for `importance: high`.
- Web apps and extensions use `changelog/whatsnew.js` (banner / badge + panel).
- `node scripts/changelog.mjs play-notes <id> <vc> --out <fastlane metadata dir>` writes the Play "What's new" text.
- `node scripts/changelog.mjs email <id> [<vc>] [--html]` prints the update email copy (signed "The <App> team").

## Schema (v1)

```json
{
  "schema": 1,
  "app": "CalcMaster Pro",                 // display name, used in emails
  "package": "com.appfactory.calcmasterpro", // must equal the file name
  "platform": "android",                   // android | web | extension
  "minSupportedVersionCode": 0,            // installs below this get every newer release treated as high importance
  "releases": [                            // newest first
    {
      "versionCode": 11,                   // Android versionCode; web/extension: any increasing integer
      "versionName": "1.3.6",
      "date": "2026-12-18",
      "status": "live",                    // pending (written before upload, ignored by apps) | live (on production)
      "importance": "normal",              // normal | high (high: one system notification per version)
      "minSdk": 26,                        // optional: devices below it are not told about the update
      "notes": {
        "en": ["Search the tape to find past calculations."], // required, 1-6 bullets, <= 160 chars, for users
        "id": ["..."]                      // optional translations: pt-BR, then pt, then en is the fallback order
      },
      "email": { "subject": "optional", "intro": "optional" }
    }
  ]
}
```

## Release workflow

1. In the version-bump PR: `node scripts/changelog.mjs new <id> <vc> <versionName> "Bullet one" "Bullet two"` here
   (adds a `pending` entry), merge it.
2. Before the Play upload: `node scripts/changelog.mjs check <id> <vc>` must pass (exit 1 = no entry: do not upload).
   `play-notes` gives the Play release notes from the same entry.
3. When production is at 100%: `node scripts/changelog.mjs live <id> <vc>` and merge. Apps start offering the update within
   12 hours (their fetch interval).

Write for users: what they can now do, in plain words. No PR numbers, library names or internal terms (`validate` rejects
the common ones).
