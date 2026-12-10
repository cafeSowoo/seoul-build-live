// Seoul submissions on the official Builder Day page (slug + repo + demo URL),
// so a project panel can link straight to its vote page.
const SOURCE = "https://supabase.com/builderday/city/seoul";

export type Submission = { slug: string; name: string; url: string; repo: string };

export async function GET() {
  try {
    const res = await fetch(SOURCE, {
      headers: { "user-agent": "Mozilla/5.0 (seoul-build-live)" },
      cache: "no-store",
    });
    const html = (await res.text()).replace(/\\"/g, '"');
    const re =
      /"slug":"([^"]+)","name":"((?:[^"\\]|\\.)*)","pitch":"(?:[^"\\]|\\.)*","url":"([^"]*)","repo":"([^"]*)"/g;
    const bySlug = new Map<string, Submission>();
    for (const m of html.matchAll(re)) {
      bySlug.set(m[1], { slug: m[1], name: m[2], url: m[3], repo: m[4] });
    }
    return Response.json(
      { submissions: [...bySlug.values()] },
      { headers: { "cache-control": "public, s-maxage=60, stale-while-revalidate=300" } },
    );
  } catch {
    return Response.json({ submissions: [] }, { status: 502 });
  }
}
