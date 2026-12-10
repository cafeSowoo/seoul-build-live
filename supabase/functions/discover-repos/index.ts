// Mirrors the official Seoul entries from the Builder Day page onto the skyline as
// "discovered" projects. Called every minute by pg_cron.
// Source: the JSON the Seoul city page itself loads, so only Seoul submissions appear.
// An entry that is deleted from the page is hidden here (never deleted).
// Their commits are counted by collect-commits, but never posted to the feed.
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const SNAPSHOT = "https://supabase.com/builderday/api/city/seoul/snapshot";
const REPO_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

type Entry = { name?: string; by?: string; url?: string; repo?: string; picture?: string };

// Lower-cased repo URL without ".git" or a trailing slash, used as the match key.
const key = (u?: string | null) =>
  (u ?? "").trim().toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
const clip = (s: string | undefined, n: number, fallback: string) =>
  Array.from((s ?? "").trim()).slice(0, n).join("") || fallback;
const appUrl = (u?: string) => {
  const s = (u ?? "").trim();
  return s.startsWith("https://") && s.length < 200 ? s : null;
};
// The first-screen image the Builder Day page captured at submission.
const pictureUrl = (u?: string) => {
  const s = (u ?? "").trim();
  return s.startsWith("https://") && s.length < 400 ? s : null;
};

Deno.serve(async () => {
  const res = await fetch(SNAPSHOT, {
    headers: { Accept: "application/json", "User-Agent": "seoul-build-live" },
  });
  if (!res.ok) return Response.json({ error: `snapshot ${res.status}` }, { status: 502 });
  const entries = (await res.json())?.entries;
  // Never hide everything because of a bad response.
  if (!Array.isArray(entries)) return Response.json({ error: "no entries in snapshot" }, { status: 502 });

  const submitted = new Map<string, Entry>();
  for (const e of entries as Entry[]) {
    const repo = (e.repo ?? "").trim().replace(/\.git$/, "").replace(/\/+$/, "");
    if (REPO_RE.test(repo)) submitted.set(key(repo), { ...e, repo });
  }

  const { data: existing, error } = await supabase
    .from("projects")
    .select("id, repo_url, discovered, hidden")
    .not("repo_url", "is", null);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let shown = 0, hidden = 0;
  const known = new Set<string>();
  for (const p of existing ?? []) {
    const k = key(p.repo_url);
    known.add(k);
    if (!p.discovered) continue; // projects registered by hand are left alone
    const e = submitted.get(k);
    if (e) {
      const { error: upErr } = await supabase
        .from("projects")
        .update({ name: clip(e.name, 40, "untitled"), maker: clip(e.by, 24, "?"), app_url: appUrl(e.url), picture_url: pictureUrl(e.picture), hidden: false })
        .eq("id", p.id);
      if (!upErr && p.hidden) shown++;
    } else if (!p.hidden) {
      // Found earlier by GitHub search, or withdrawn from the Builder Day page.
      const { error: hideErr } = await supabase.from("projects").update({ hidden: true }).eq("id", p.id);
      if (!hideErr) hidden++;
    }
  }

  const rows = [...submitted.entries()]
    .filter(([k]) => !known.has(k))
    .map(([, e]) => ({
      name: clip(e.name, 40, "untitled"),
      maker: clip(e.by, 24, "?"),
      repo_url: e.repo!,
      app_url: appUrl(e.url),
      picture_url: pictureUrl(e.picture),
      device_id: "builderday-seoul",
      discovered: true,
    }));
  if (rows.length) {
    const { error: insErr } = await supabase.from("projects").insert(rows);
    if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  }
  return Response.json({ entries: entries.length, added: rows.length, shown, hidden });
});
