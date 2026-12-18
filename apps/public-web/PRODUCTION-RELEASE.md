# WEB-001 corporate headquarters release

Joseph approved publication and exact root-domain routing on December 18, 2026. Corporate HTTPS: https://comindinc.com/. Keep Test preview separate at https://comind-web-001-preview.jlhogarth.workers.dev/.

Source: exact commit 69572f16b31a95085eccb5e12fc8992734909aa1 (PR #543). Public assets from apps/public-web/public plus six canonical brand CSS assets from brand at the same revision. Remove only the string " · Public Test preview" from the homepage footer for the public release. Do not upload _headers as an asset; the security wrapper applies its exact headers. No private data, credentials, database binding, public submission endpoint, or paid product introduced. The only binding is ASSETS.

Worker: comind-public-hq. Version cb2fbbe2-31aa-4771-8171-2ecf4a5b30ec at 100%, deployment ddcfdd98-4b8f-481d-832e-d2cc6a21dd8d; domain binding d646c31087ca9e3b112353bf123e1a060bfc3433. Zone root only, existing Console Worker route and Approvals custom domain unchanged, MX/TXT entries retained. Rollback: remove only exact new root custom-domain binding if approved or roll back the public Worker version, never delete mail records or protected host routes.

Browser verified https://comindinc.com/, all 14 directory links displayed, Choice Lab opened and Home returned to corporate root. Preview workflow https://github.com/jlhogarth/CoMind/actions/runs/50241443301 succeeded. Static validation, canonical CSS and local HTTP in https://github.com/jlhogarth/CoMind/actions/runs/50241449660 passed; browser dependency install failed and its automated viewport/keyboard tests were skipped. Shared repository CI remains failed. Do not mark complete mobile or all-route acceptance without checks. Public visitor collection remains disabled.

## Release worker source

```js
const security=[["Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"],["X-Content-Type-Options","nosniff"],["Referrer-Policy","strict-origin-when-cross-origin"],["X-Frame-Options","DENY"],["Permissions-Policy","camera=(), microphone=(), geolocation=()"]];export default {async fetch(request,env){if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405,headers:{Allow:"GET, HEAD",...Object.fromEntries(security)}});const r=await env.ASSETS.fetch(request);const h=new Headers(r.headers);for(const [k,v] of security)h.set(k,v);return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h});}};
```

Metadata: main_module worker.mjs; compatibility_date 2026-11-05; assets config html_handling auto-trailing-slash, not_found_handling 404-page, run_worker_first true; bindings [{type:assets,name:ASSETS}]. Reuse existing Cloudflare account and restore only after explicit release authorization. Do not attach Test secrets. Use approved upload session and content-addressed manifest; never record upload JWTs.

## Manifest (first 16 bytes SHA-256, hex; UTF-8 byte size)

```json
{
  "/choice-lab.js": {
    "hash": "721d66f59518d064cf7e94b234623619",
    "size": 2756
  },
  "/curiosity-draft.js": {
    "hash": "747675c527799b2c448194dde9505e26",
    "size": 9357
  },
  "/decision-clinic.js": {
    "hash": "29be2aeba67d91499e5d7c5a7d9ab37d",
    "size": 4125
  },
  "/hub.js": {
    "hash": "2a69014aca498d170d7d237cb7f64ddf",
    "size": 3025
  },
  "/index.html": {
    "hash": "bcc77e9c2740625ba72a11fdc0ba0e58",
    "size": 14358
  },
  "/reading/belief-update.html": {
    "hash": "fd5761917402afba4e256506f538a82c",
    "size": 4622
  },
  "/reading/choice-lab.html": {
    "hash": "cab73554ec207af654483f267bac4922",
    "size": 2929
  },
  "/reading/continuity-protocol.html": {
    "hash": "d7067009391fab0c0c4dc77a236fbc23",
    "size": 4904
  },
  "/reading/continuity.html": {
    "hash": "7c97e2b51206f5846b819d918e641c27",
    "size": 4050
  },
  "/reading/contribute-question.html": {
    "hash": "fac441747963a8b9c91b4010f4582c68",
    "size": 6680
  },
  "/reading/decision-clinic.html": {
    "hash": "f88e0213d0947557998ea7279c7376ae",
    "size": 12671
  },
  "/reading/governed-reasoning.html": {
    "hash": "004fd13eb667b3252838101b1fd30d02",
    "size": 3928
  },
  "/reading/index.html": {
    "hash": "9db99d1fd7536a4ef82a86e7a5b3173e",
    "size": 5491
  },
  "/reading/literature-map.html": {
    "hash": "22a45f5573b6ee9751c6421739abd7de",
    "size": 5207
  },
  "/reading/memory-prosthetic.html": {
    "hash": "cfcb64b32856221597da8b2e2febe8c0",
    "size": 6524
  },
  "/reading/reasoning-field-guide.html": {
    "hash": "595884abefee29c38c106d163fa6727e",
    "size": 9008
  },
  "/reading/reliable-autonomy.html": {
    "hash": "706038156209385926aee9c82bc273b4",
    "size": 3827
  },
  "/reading/research-agenda.html": {
    "hash": "51d9f2a6c7da2a1b1ca7c170b5f25758",
    "size": 5171
  },
  "/reading/start-here.html": {
    "hash": "0b97e5d14196295c52a8579ab5bbd3c0",
    "size": 4355
  },
  "/site.css": {
    "hash": "5205c21116172c16834be0decfaa9b9a",
    "size": 16802
  },
  "/brand/comind-brand.css": {
    "hash": "dcad59ac2c99f4daf1eea7510d6b3202",
    "size": 154
  },
  "/brand/tokens.css": {
    "hash": "4ba1e207155589216970fecb4c584e8f",
    "size": 4167
  },
  "/brand/layout.css": {
    "hash": "b1c4382c3e26c4826fef5d2be65f1a60",
    "size": 6419
  },
  "/brand/motion.css": {
    "hash": "5224d54c2073e8f4449e92bdb12a59a6",
    "size": 3644
  },
  "/brand/experience.css": {
    "hash": "6a52542860008d3af52c511a0a8fd191",
    "size": 13822
  },
  "/brand/mode-native.css": {
    "hash": "d51635970443f5e124ce999b6278db9e",
    "size": 3834
  }
}
```
