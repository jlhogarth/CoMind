import postgres from "npm:postgres@3.4.7";
import {handle} from "./handler.ts";
import {authenticate} from "./identity.ts";

const origin = "https://sbgfuanxiqepcoboxzcl.supabase.co";
const endpoint = origin + "/functions/v1/agcol004-forge-test";
const db = postgres(Deno.env.get("SUPABASE_DB_URL")!, {prepare:false, max:1, connect_timeout:5});
Deno.serve(async req => {
  return handle(req, db, () => authenticate(req,endpoint), Deno.env.get("SUPABASE_URL") === origin);
});
