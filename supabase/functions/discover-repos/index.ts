// Finds public GitHub repos created during the event that mention Supabase and adds them
// to the skyline as "discovered" projects. Called every 5 minutes by pg_cron.
// Their commits are counted by collect-commits, but never posted to the feed.
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const token = Deno.env.get("GITHUB_TOKEN");
const EVENT_START = "2026-12-10T10:00:00Z"; // 19:00 KST
const QUERIES = [`supabase created:>=${EVENT_START}`, `builderday created:>=${EVENT_START}`];

type Repo = {
  html_url: string;
  name: string;
  owner: { login: string };
  homepage: string | null;
  fork: boolean;
  archived: boolean;
};

const norm = (u: string) => u.toLowerCase().replace(/\/+$/, "");

async function search(q: string): Promise<Repo[]> {
  const res = await fetch(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=100`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "seoul-build-live",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!res.ok) throw new Error(`search ${res.status}`);
  return ((await res.json()).items ?? []) as Repo[];
}

Deno.serve(async () => {
  const found = new Map<string, Repo>();
  for (const q of QUERIES) {
    for (const r of await search(q)) if (!r.fork && !r.archived) found.set(norm(r.html_url), r);
  }

  // Skip repos that are already on the skyline (registered by hand or found earlier).
  const { data: existing, error } = await supabase.from("projects").select("repo_url").not("repo_url", "is", null);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const known = new Set((existing ?? []).map((p) => norm(p.repo_url)));

  const rows = [...found.entries()]
    .filter(([key]) => !known.has(key) && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(key))
    .map(([, r]) => {
      const home = r.homepage?.trim() ?? "";
      return {
        name: r.name.slice(0, 40),
        maker: r.owner.login.slice(0, 24),
        repo_url: r.html_url,
        app_url: home.startsWith("https://") && home.length < 200 ? home : null,
        device_id: "github-discovery",
        discovered: true,
      };
    });

  if (rows.length) {
    const { error: insErr } = await supabase.from("projects").insert(rows);
    if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  }
  return Response.json({ searched: found.size, added: rows.length });
});
