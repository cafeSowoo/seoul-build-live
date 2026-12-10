"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { dicts, type Dict, type Lang } from "@/lib/i18n";
import { supabase, type Comment, type Post, type Project } from "@/lib/supabase";
import ProjectPanel from "./ProjectPanel";
import Skyline from "./Skyline";

const MOODS = ["🔥", "🐛", "🚀", "😵", "☕"];

const T = createContext<Dict>(dicts.en);
const useT = () => useContext(T);

type Me = { deviceId: string; name: string; projectId: string | null };

function timeAgo(iso: string, now: number, t: Dict) {
  if (!now) return "";
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return t.now;
  if (s < 60) return t.secAgo(s);
  const m = Math.floor(s / 60);
  if (m < 60) return t.minAgo(m);
  return t.hourAgo(Math.floor(m / 60));
}

const SHOT_BASE = "https://qucgbvekkyaxqrqzllyl.supabase.co/storage/v1/object/public/shots/";

// Downscale to at most 1600px wide and re-encode as WebP so screenshots stay well under 2 MB.
async function shrinkImage(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bmp.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/webp", 0.85),
  );
}

async function uploadShot(file: File): Promise<string> {
  const blob = await shrinkImage(file);
  const ext = blob.type === "image/gif" ? "gif" : blob.type === "image/webp" ? "webp" : "jpg";
  if (blob.size > 2 * 1024 * 1024) throw new Error("too big");
  const name = `${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("shots").upload(name, blob, { contentType: blob.type });
  if (error) throw error;
  return SHOT_BASE + name;
}

function loadMe(): Me {
  let deviceId = localStorage.getItem("sbl_device");
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem("sbl_device", deviceId);
  }
  return {
    deviceId,
    name: localStorage.getItem("sbl_name") ?? "",
    projectId: localStorage.getItem("sbl_project"),
  };
}

const PAGE_SIZE = 10;

export default function Feed() {
  const [me, setMe] = useState<Me | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  const t = dicts[lang];
  const [posts, setPosts] = useState<Post[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showJoin, setShowJoin] = useState(false);
  const [shot, setShot] = useState<File | null>(null);
  const [shotPreview, setShotPreview] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const freshIds = useRef<Set<string>>(new Set());
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  // project whose building lights up while its post or list row is hovered
  const [hoverProjectId, setHoverProjectId] = useState<string | null>(null);
  // The feed lists what people wrote (newest first), not collected commits.
  const feedPosts = useMemo(() => posts.filter((p) => p.kind !== "commit"), [posts]);
  const pages = Math.max(1, Math.ceil(feedPosts.length / PAGE_SIZE));
  const shownPage = Math.min(page, pages - 1);
  const pagePosts = feedPosts.slice(shownPage * PAGE_SIZE, shownPage * PAGE_SIZE + PAGE_SIZE);

  const refresh = useCallback(async () => {
    const [p, pr] = await Promise.all([
      supabase.from("posts").select("*").order("created_at", { ascending: false }).limit(300),
      supabase.from("projects").select("*").order("created_at", { ascending: false }).limit(300),
    ]);
    if (p.data) setPosts(p.data as Post[]);
    if (pr.data) setProjects(pr.data as Project[]);
  }, []);

  useEffect(() => {
    setMe(loadMe());
    setNow(Date.now());
    if (localStorage.getItem("sbl_lang") === "ko") setLang("ko");
    const shared = location.hash.match(/^#p=([\w-]+)$/);
    if (shared) setOpenProjectId(shared[1]);
    try {
      setLiked(new Set(JSON.parse(localStorage.getItem("sbl_liked") ?? "[]")));
    } catch {}
    refresh();

    const channel = supabase
      .channel("feed")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, (e) => {
        const row = e.new as Post;
        freshIds.current.add(row.id);
        setPosts((prev) => (prev.some((x) => x.id === row.id) ? prev : [row, ...prev].slice(0, 400)));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "posts" }, (e) => {
        const row = e.new as Post;
        setPosts((prev) => prev.map((x) => (x.id === row.id ? { ...x, ...row } : x)));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "projects" }, (e) => {
        const row = e.new as Project;
        setProjects((prev) => (prev.some((x) => x.id === row.id) ? prev : [row, ...prev]));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "projects" }, (e) => {
        const row = e.new as Project;
        setProjects((prev) => prev.map((x) => (x.id === row.id ? { ...x, ...row } : x)));
      })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));

    // Fallback: if Realtime is full or drops, the feed still updates.
    const poll = setInterval(refresh, 20000);
    const tick = setInterval(() => setNow(Date.now()), 10000);
    return () => {
      supabase.removeChannel(channel);
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refresh]);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  // A repo someone registered by hand replaces the building its Builder Day entry made.
  const shown = useMemo(() => {
    const norm = (u: string | null) => (u ?? "").toLowerCase().replace(/\/+$/, "");
    const claimed = new Set(projects.filter((p) => !p.discovered && p.repo_url).map((p) => norm(p.repo_url)));
    return projects.filter((p) => !p.discovered || !claimed.has(norm(p.repo_url)));
  }, [projects]);
  const ranked = useMemo(
    () => [...shown].sort((x, y) => Number(x.discovered) - Number(y.discovered) || y.floors - x.floors),
    [shown],
  );
  // The first-screen image from the Builder Day page; a hand-registered project borrows its entry's.
  const pictureById = useMemo(() => {
    const norm = (u: string | null) => (u ?? "").toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
    const byKey = new Map<string, string>();
    for (const p of projects) {
      if (!p.picture_url) continue;
      if (p.repo_url) byKey.set(norm(p.repo_url), p.picture_url);
      if (p.app_url) byKey.set(norm(p.app_url), p.picture_url);
    }
    const map = new Map<string, string>();
    for (const p of projects) {
      const pic = p.picture_url ?? byKey.get(norm(p.repo_url)) ?? byKey.get(norm(p.app_url));
      if (pic) map.set(p.id, pic);
    }
    return map;
  }, [projects]);
  const myProject = me?.projectId ? projectById.get(me.projectId) : undefined;
  const openProject = openProjectId ? projectById.get(openProjectId) : undefined;

  const showProject = useCallback((id: string | null) => {
    setOpenProjectId(id);
    history.replaceState(null, "", id ? `#p=${id}` : location.pathname + location.search);
  }, []);
  const closeProject = useCallback(() => showProject(null), [showProject]);

  const moodCounts = useMemo(() => {
    const cutoff = now - 15 * 60 * 1000;
    const counts = new Map<string, number>();
    for (const p of posts) {
      if (p.mood && new Date(p.created_at).getTime() > cutoff) {
        counts.set(p.mood, (counts.get(p.mood) ?? 0) + 1);
      }
    }
    return counts;
  }, [posts, now]);
  const totalLikes = useMemo(() => posts.reduce((a, p) => a + p.like_count, 0), [posts]);

  function chooseLang(next: Lang) {
    setLang(next);
    localStorage.setItem("sbl_lang", next);
  }

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  async function send(body: string, kind: "post" | "status", mood: string | null) {
    if (!me) return;
    if (!me.name) {
      setShowJoin(true);
      return;
    }
    setBusy(true);
    setError("");
    let image_url: string | null = null;
    if (kind === "post" && shot) {
      try {
        image_url = await uploadShot(shot);
      } catch {
        setBusy(false);
        return setError(t.uploadFailed);
      }
    }
    const { error } = await supabase.from("posts").insert({
      author: me.name,
      body,
      kind,
      mood,
      image_url,
      project_id: me.projectId,
      device_id: me.deviceId,
    });
    setBusy(false);
    if (error) setError(t.postFailed);
    else {
      setDraft("");
      if (image_url) pickShot(null);
      refresh();
    }
  }

  // A comment on any project: a post attached to that project, shown in the feed below.
  async function commentOn(projectId: string, body: string) {
    if (!me) return false;
    if (!me.name) {
      setShowJoin(true);
      return false;
    }
    const { error } = await supabase.from("posts").insert({
      author: me.name,
      body,
      kind: "post",
      mood: null,
      image_url: null,
      project_id: projectId,
      device_id: me.deviceId,
    });
    if (error) return false;
    setPage(0);
    refresh();
    return true;
  }

  function pickShot(file: File | null) {
    if (shotPreview) URL.revokeObjectURL(shotPreview);
    if (file && !file.type.startsWith("image/")) return setError(t.notImage);
    if (file && file.size > 15 * 1024 * 1024) return setError(t.tooBig);
    setError("");
    setShot(file);
    setShotPreview(file ? URL.createObjectURL(file) : "");
    if (fileInput.current) fileInput.current.value = "";
  }

  async function like(post: Post) {
    if (!me || liked.has(post.id)) return;
    const next = new Set(liked).add(post.id);
    setLiked(next);
    localStorage.setItem("sbl_liked", JSON.stringify([...next]));
    setPosts((prev) => prev.map((x) => (x.id === post.id ? { ...x, like_count: x.like_count + 1 } : x)));
    await supabase.from("likes").insert({ post_id: post.id, device_id: me.deviceId });
  }

  function openRandom() {
    const withApp = projects.filter((p) => p.app_url);
    if (withApp.length === 0) return;
    const pick = withApp[Math.floor(Math.random() * withApp.length)];
    window.open(pick.app_url!, "_blank", "noopener");
  }

  const aside = (
        <aside className="order-3 mt-6 space-y-3 lg:mt-0 lg:flex lg:min-h-0 lg:flex-col">
          <button
            onClick={openRandom}
            disabled={!projects.some((p) => p.app_url)}
            className="w-full rounded-xl border border-emerald-400/50 px-4 py-3 text-sm font-bold text-emerald-300 hover:bg-emerald-400/10 disabled:opacity-40"
          >
            {t.random}
          </button>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 lg:min-h-0 lg:overflow-y-auto">
            <h2 className="text-sm font-bold text-slate-300">{t.todaysProjects} {shown.length}</h2>
            <ul className="mt-3 space-y-3">
              {projects.length === 0 && <li className="text-sm text-slate-500">{t.noProjects}</li>}
              {ranked.map((p) => (
                <li
                  key={p.id}
                  className="text-sm"
                  onMouseEnter={() => setHoverProjectId(p.id)}
                  onMouseLeave={() => setHoverProjectId(null)}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <button
                      onClick={() => showProject(p.id)}
                      className="truncate text-left font-semibold text-slate-100 hover:text-emerald-300 hover:underline"
                    >
                      {p.discovered && (
                        <span title={t.discoveredHint} className="mr-1">
                          🗳️
                        </span>
                      )}
                      {p.name}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-slate-400">
                    <span>{p.maker}</span>
                    {p.app_url && (
                      <a href={p.app_url} target="_blank" rel="noopener noreferrer" className="text-emerald-300 hover:underline">
                        {t.openApp}
                      </a>
                    )}
                    {p.repo_url && (
                      <a href={p.repo_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        GitHub
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>
  );

  return (
    <T.Provider value={t}>
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 lg:max-w-7xl">
      <header className="relative pt-8 pb-5">
        <div className="absolute right-0 top-6 flex overflow-hidden rounded-full border border-white/15 text-xs font-bold">
          {(["en", "ko"] as const).map((l) => (
            <button
              key={l}
              onClick={() => chooseLang(l)}
              aria-pressed={lang === l}
              className={`px-3 py-1.5 ${lang === l ? "bg-emerald-400 text-slate-900" : "text-slate-300 hover:bg-white/10"}`}
            >
              {l === "en" ? "EN" : "한국어"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 pr-28 text-xs font-semibold tracking-widest text-emerald-400">
          <span className={`inline-block h-2 w-2 rounded-full ${live ? "bg-emerald-400 live-dot" : "bg-slate-500"}`} />
          {live ? "LIVE" : t.connecting} · SUPABASE BUILDER DAY SEOUL
        </div>
        <h1 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">
          Seoul Build <span className="text-emerald-400">Live</span>
        </h1>
        <p className="mt-2 text-lg text-slate-300">
          {t.tagline}
        </p>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <Stat label={t.projects} value={shown.length} />
          <Stat label={t.posts} value={posts.length} />
          <Stat label={t.cheers} value={totalLikes} />
          {MOODS.map((m) => (
            <span key={m} title={t.moods[m]} className="rounded-full bg-white/5 px-3 py-1.5 text-slate-300">
              {m} {moodCounts.get(m) ?? 0}
            </span>
          ))}
        </div>
      </header>

      {/* Phones: skyline, feed, project list stacked. Desktop: skyline + project list pinned on the left, feed on the right. */}
      <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="contents lg:sticky lg:top-4 lg:flex lg:max-h-[calc(100vh-2rem)] lg:flex-col">
          <Skyline projects={shown} t={t} onSelect={showProject} highlightId={hoverProjectId} className="order-1 lg:shrink-0" />
          {aside}
        </div>
        <main className="order-2 min-w-0">
          <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
            {me && !me.name ? (
              <button
                onClick={() => setShowJoin(true)}
                className="w-full rounded-xl bg-emerald-400 px-4 py-3 text-base font-bold text-slate-900 hover:bg-emerald-300"
              >
                {t.joinCta}
              </button>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between text-sm text-slate-400">
                  <span>
                    <b className="text-slate-100">{me?.name}</b>
                    {myProject ? ` · ${myProject.name}` : ""}
                  </span>
                  <button onClick={() => setShowJoin(true)} className="underline underline-offset-2 hover:text-slate-200">
                    {myProject ? t.editInfo : t.addProject}
                  </button>
                </div>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value.slice(0, 280))}
                  placeholder={t.placeholder}
                  rows={2}
                  onPaste={(e) => {
                    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
                    if (f) pickShot(f);
                  }}
                  className="w-full resize-none rounded-xl border border-white/10 bg-black/30 p-3 text-base outline-none placeholder:text-slate-500 focus:border-emerald-400"
                />
                {shotPreview && (
                  <div className="relative mt-2 inline-block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={shotPreview} alt="" className="max-h-40 rounded-lg border border-white/10" />
                    <button
                      onClick={() => pickShot(null)}
                      aria-label={t.removeShot}
                      className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-slate-800 text-xs text-slate-200 hover:bg-rose-500"
                    >
                      ✕
                    </button>
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {MOODS.map((m) => (
                    <button
                      key={m}
                      disabled={busy}
                      onClick={() => send(dicts.en.moods[m], "status", m)}
                      title={t.oneTap}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm hover:border-emerald-400 disabled:opacity-50"
                    >
                      {m} {t.moods[m]}
                    </button>
                  ))}
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => pickShot(e.target.files?.[0] ?? null)}
                  />
                  <button
                    disabled={busy}
                    onClick={() => fileInput.current?.click()}
                    title={t.addShotHint}
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm hover:border-emerald-400 disabled:opacity-50"
                  >
                    📷 {t.addShot}
                  </button>
                  <button
                    disabled={busy || (!draft.trim() && !shot)}
                    onClick={() => send(draft.trim() || "📷", "post", null)}
                    className="ml-auto rounded-full bg-emerald-400 px-5 py-2 text-sm font-bold text-slate-900 hover:bg-emerald-300 disabled:opacity-40"
                  >
                    {t.post}
                  </button>
                </div>
                {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
              </>
            )}
          </section>

          <ul className="mt-4 space-y-3">
            {feedPosts.length === 0 && (
              <li className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-slate-400">
                {t.empty}
              </li>
            )}
            {pagePosts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                project={p.project_id ? projectById.get(p.project_id) : undefined}
                picture={p.project_id ? pictureById.get(p.project_id) : undefined}
                now={now}
                liked={liked.has(p.id)}
                fresh={freshIds.current.has(p.id)}
                onLike={() => like(p)}
                me={me}
                onNeedName={() => setShowJoin(true)}
                onOpenProject={showProject}
                onHover={setHoverProjectId}
              />
            ))}
          </ul>
          {pages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <button
                onClick={() => setPage(shownPage - 1)}
                disabled={shownPage === 0}
                className="rounded-full border border-white/15 px-4 py-1.5 text-slate-200 disabled:opacity-30"
              >
                ← {t.newer}
              </button>
              <span className="tabular-nums text-slate-400">
                {shownPage + 1} / {pages}
              </span>
              <button
                onClick={() => setPage(shownPage + 1)}
                disabled={shownPage >= pages - 1}
                className="rounded-full border border-white/15 px-4 py-1.5 text-slate-200 disabled:opacity-30"
              >
                {t.older} →
              </button>
            </div>
          )}
        </main>

      </div>

      {openProject && (
        <ProjectPanel
          project={openProject}
          picture={pictureById.get(openProject.id)}
          livePosts={posts}
          now={now}
          t={t}
          onClose={closeProject}
          onComment={(body) => commentOn(openProject.id, body)}
        />
      )}

      {showJoin && me && (
        <JoinDialog
          me={me}
          project={myProject}
          onClose={() => setShowJoin(false)}
          onSaved={(next) => {
            setMe(next);
            setShowJoin(false);
            refresh();
          }}
        />
      )}
    </div>
    </T.Provider>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <span className="rounded-full bg-emerald-400/15 px-3 py-1.5 font-semibold text-emerald-300">
      {label} {value}
    </span>
  );
}

function PostCard({
  post,
  project,
  picture,
  now,
  liked,
  fresh,
  onLike,
  me,
  onNeedName,
  onOpenProject,
  onHover,
}: {
  post: Post;
  project?: Project;
  picture?: string;
  now: number;
  liked: boolean;
  fresh: boolean;
  onLike: () => void;
  me: Me | null;
  onNeedName: () => void;
  onOpenProject: (id: string) => void;
  onHover: (projectId: string | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState("");

  async function loadComments() {
    const { data } = await supabase
      .from("comments")
      .select("id, post_id, author, body, created_at")
      .eq("post_id", post.id)
      .order("created_at");
    if (data) setComments(data as Comment[]);
  }

  async function addComment() {
    if (!me) return;
    if (!me.name) return onNeedName();
    const body = text.trim();
    if (!body) return;
    setText("");
    await supabase.from("comments").insert({ post_id: post.id, author: me.name, body, device_id: me.deviceId });
    loadComments();
  }

  return (
    <li
      onMouseEnter={() => onHover(post.project_id ?? null)}
      onMouseLeave={() => onHover(null)}
      className={`rounded-2xl border border-white/10 bg-white/5 p-4 transition-colors hover:border-emerald-400/40 ${fresh ? "pop-in" : ""}`}
    >
      <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="shrink-0 font-bold text-slate-100">{post.kind === "deploy" ? "🤖 " : ""}{post.author}</span>
        {post.kind === "deploy" && (
          <span className="shrink-0 rounded bg-emerald-400/15 px-1.5 py-0.5 text-xs font-semibold text-emerald-300">{t.bot}</span>
        )}
        {project && (
          <button onClick={() => onOpenProject(project.id)} className="truncate text-emerald-300 hover:underline">
            {project.name}
          </button>
        )}
        <span className="ml-auto shrink-0 text-slate-500">{timeAgo(post.created_at, now, t)}</span>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-lg leading-snug">
        {post.mood ? `${post.mood} ` : ""}
        {post.kind === "join" ? "🎉 " : ""}
        {post.kind === "commit" ? <span className="mr-1 rounded bg-amber-300/15 px-1.5 py-0.5 text-sm text-amber-300">🧱 {t.commit}</span> : ""}
        {post.kind === "status" && post.mood && t.moods[post.mood]
          ? t.moods[post.mood]
          : post.kind === "join" && project
            ? t.joined(project.name)
            : post.kind === "deploy" && project
              ? `🚀 ${t.deployed(project.name)}`
              : post.body}
        {post.kind === "deploy" && project?.app_url && (
          <a
            href={project.app_url}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-2 text-sm font-semibold text-emerald-300 hover:underline"
          >
            {t.openApp} ↗
          </a>
        )}
      </p>
      {post.image_url?.startsWith(SHOT_BASE) && (
        <a href={post.image_url} target="_blank" rel="noopener noreferrer" className="mt-2 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={post.image_url}
            alt=""
            loading="lazy"
            className="max-h-96 w-auto max-w-full rounded-xl border border-white/10"
          />
        </a>
      )}
      </div>
      {picture && project && (
        <button
          onClick={() => onOpenProject(project.id)}
          title={project.name}
          className="w-24 shrink-0 overflow-hidden rounded-lg border border-white/10 hover:border-emerald-400 sm:w-36"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={picture} alt={project.name} loading="lazy" className="aspect-[16/10] w-full object-cover object-top" />
        </button>
      )}
      </div>
      <div className="mt-3 flex gap-2 text-sm">
        <button
          onClick={onLike}
          className={`rounded-full px-3 py-1.5 ${liked ? "bg-rose-400/20 text-rose-300" : "bg-white/5 text-slate-300 hover:bg-white/10"}`}
        >
          {liked ? "♥" : "♡"} {t.cheer} {post.like_count}
        </button>
        <button
          onClick={() => {
            setOpen(!open);
            if (!open) loadComments();
          }}
          className="rounded-full bg-white/5 px-3 py-1.5 text-slate-300 hover:bg-white/10"
        >
          💬 {t.comments} {Math.max(post.comment_count, comments.length)}
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
          {comments.map((c) => (
            <p key={c.id} className="text-sm">
              <b className="text-slate-200">{c.author}</b> <span className="text-slate-300">{c.body}</span>
            </p>
          ))}
          <div className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 200))}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && addComment()}
              placeholder={t.addComment}
              className="min-w-0 flex-1 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-emerald-400"
            />
            <button onClick={addComment} className="rounded-full bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20">
              {t.send}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function JoinDialog({
  me,
  project,
  onClose,
  onSaved,
}: {
  me: Me;
  project?: Project;
  onClose: () => void;
  onSaved: (me: Me) => void;
}) {
  const t = useT();
  const [name, setName] = useState(me.name);
  const [projectName, setProjectName] = useState("");
  const [appUrl, setAppUrl] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const nick = name.trim();
    if (!nick) return setError(t.errNick);
    const app = appUrl.trim();
    const repo = repoUrl.trim().replace(/\.git$/, "");
    if (app && !app.startsWith("https://")) return setError(t.errApp);
    if (repo && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo))
      return setError(t.errRepo);

    setBusy(true);
    let projectId = me.projectId;
    const pname = projectName.trim();
    if (pname) {
      const id = crypto.randomUUID();
      const { error } = await supabase.from("projects").insert({
        id,
        name: pname,
        maker: nick,
        app_url: app || null,
        repo_url: repo || null,
        device_id: me.deviceId,
      });
      if (error) {
        setBusy(false);
        return setError(t.errProject);
      }
      projectId = id;
      localStorage.setItem("sbl_project", id);
      await supabase.from("posts").insert({
        author: nick,
        body: dicts.en.joined(pname),
        kind: "join",
        project_id: id,
        device_id: me.deviceId,
      });
    }
    localStorage.setItem("sbl_name", nick);
    setBusy(false);
    onSaved({ ...me, name: nick, projectId });
  }

  const input =
    "mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-base outline-none focus:border-emerald-400";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#121933] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold">{t.joinTitle}</h2>
        <p className="mt-1 text-sm text-slate-400">{t.joinHint}</p>
        <label className="mt-4 block text-sm text-slate-300">
          {t.nickname}
          <input className={input} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {project && (
          <p className="mt-3 text-sm text-slate-400">
            {t.currentProject} <b className="text-slate-200">{project.name}</b> {t.replaceHint}
          </p>
        )}
        <label className="mt-3 block text-sm text-slate-300">
          {t.projectName}
          <input className={input} value={projectName} maxLength={40} onChange={(e) => setProjectName(e.target.value)} />
        </label>
        <label className="mt-3 block text-sm text-slate-300">
          {t.appUrl}
          <input className={input} value={appUrl} placeholder="https://" onChange={(e) => setAppUrl(e.target.value)} />
        </label>
        <label className="mt-3 block text-sm text-slate-300">
          {t.repoUrl}
          <input
            className={input}
            value={repoUrl}
            placeholder={t.repoPlaceholder}
            onChange={(e) => setRepoUrl(e.target.value)}
          />
        </label>
        {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-full px-4 py-2 text-sm text-slate-300 hover:bg-white/10">
            {t.close}
          </button>
          <button
            onClick={save}
            disabled={busy}
            className="rounded-full bg-emerald-400 px-5 py-2 text-sm font-bold text-slate-900 hover:bg-emerald-300 disabled:opacity-50"
          >
            {t.save}
          </button>
        </div>
      </div>
    </div>
  );
}
