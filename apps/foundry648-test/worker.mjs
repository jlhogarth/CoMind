import html from "./index.html";
import script from "./review.js.txt";
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== "/" && path !== "/review.js") return new Response("Missing",{status:404});
    const js=path==="/review.js";
    if (!env.SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) return new Response("Test unavailable",{status:503});
    const config="globalThis.COMIND_TEST_PUBLISHABLE_KEY="+JSON.stringify(env.SUPABASE_PUBLISHABLE_KEY)+";\n";
    return new Response(js ? config+script : html,{headers:{
      "Content-Type":js?"application/javascript; charset=utf-8":"text/html; charset=utf-8",
      "Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff",
      "Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src https://sbgfuanxiqepcoboxzcl.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    }});
  }
};