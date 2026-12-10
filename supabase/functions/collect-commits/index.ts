// Collects new commits from registered public GitHub repos and turns them into feed posts.
// Called every minute by pg_cron. Registered repos are checked every minute,
// Builder Day entries (added by discover-repos) every 2 minutes and without feed posts.
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const token = Deno.env.get("GITHUB_TOKEN");
// Without a token GitHub allows 60 requests an hour, so check one repo per run.
const BATCH = token ? 40 : 1;
const EVENT_START = "2026-12-10T10:00:00Z"; // 19:00 KST

type Project = {
  id: string;
  name: string;
  maker: string;
  repo_url: string;
  floors: number;
  last_commit_at: string | null;
  discovered: boolean;
};

async function collect(p: Project) {
  const m = p.repo_url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)\/?$/);
  const checked = { last_checked_at: new Date().toISOString() };
  if (!m) return void (await supabase.from("projects").update(checked).eq("id", p.id));

  const since = p.last_commit_at ?? EVENT_START;
  const res = await fetch(
    `https://api.github.com/repos/${m[1]}/${m[2]}/commits?per_page=30&since=${since}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "seoul-build-live",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!res.ok) {
    await supabase.from("projects").update(checked).eq("id", p.id);
    return { repo: p.repo_url, status: res.status };
  }
  const list = (await res.json()) as {
    sha: string;
    commit: { message: string; author: { name: string; date: string } };
  }[];

  const rows = list.map((c) => ({
    sha: c.sha,
    project_id: p.id,
    message: c.commit.message.split("\n")[0].slice(0, 200),
    author: (c.commit.author?.name ?? p.maker).slice(0, 24),
    committed_at: c.commit.author?.date ?? new Date().toISOString(),
  }));
  // Insert only commits we have not seen (sha + project is unique).
  const { data: added } = await supabase
    .from("commits")
    .upsert(rows, { onConflict: "project_id,sha", ignoreDuplicates: true })
    .select("sha, message, committed_at");
  const fresh = (added ?? []).sort((a, b) => a.committed_at.localeCompare(b.committed_at));

  if (fresh.length > 0 && !p.discovered) {
    // Post at most the 3 newest so a first sync does not flood the feed.
    const toPost = fresh.slice(-3);
    await supabase.from("posts").insert(
      toPost.map((c) => ({
        project_id: p.id,
        author: p.maker,
        body: (c.message || "커밋").slice(0, 280),
        kind: "commit",
        device_id: "github-collector",
      })),
    );
  }
  const latest = fresh.length ? fresh[fresh.length - 1].committed_at : p.last_commit_at;
  await supabase
    .from("projects")
    .update({ ...checked, floors: p.floors + fresh.length, last_commit_at: latest })
    .eq("id", p.id);
  return { repo: p.repo_url, added: fresh.length };
}

function due(discovered: boolean, minutes: number) {
  const before = new Date(Date.now() - minutes * 60_000 + 5_000).toISOString();
  return supabase
    .from("projects")
    .select("id, name, maker, repo_url, floors, last_commit_at, discovered")
    .not("repo_url", "is", null)
    .eq("hidden", false)
    .eq("discovered", discovered)
    .or(`last_checked_at.is.null,last_checked_at.lt.${before}`)
    .order("last_checked_at", { ascending: true, nullsFirst: true })
    .limit(BATCH);
}

Deno.serve(async () => {
  const [mine, found] = await Promise.all([due(false, 1), due(true, 2)]);
  const error = mine.error ?? found.error;
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const projects = [...(mine.data ?? []), ...(found.data ?? [])].slice(0, BATCH);

  const results = [];
  for (let i = 0; i < (projects ?? []).length; i += 10) {
    const chunk = (projects as Project[]).slice(i, i + 10);
    results.push(...(await Promise.all(chunk.map((p) => collect(p).catch((e) => ({ error: String(e) }))))));
  }
  return Response.json({ checked: results.length, results });
});
