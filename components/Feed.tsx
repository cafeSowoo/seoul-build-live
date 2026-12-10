"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, type Comment, type Post, type Project } from "@/lib/supabase";

const MOODS = [
  { emoji: "🔥", text: "순조로워요" },
  { emoji: "🐛", text: "버그 잡는 중" },
  { emoji: "🚀", text: "방금 배포했어요" },
  { emoji: "😵", text: "멘붕이에요" },
  { emoji: "☕", text: "잠깐 쉬는 중" },
];

type Me = { deviceId: string; name: string; projectId: string | null };

function timeAgo(iso: string, now: number) {
  if (!now) return "";
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return "방금";
  if (s < 60) return `${s}초 전`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  return `${Math.floor(m / 60)}시간 전`;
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

export default function Feed() {
  const [me, setMe] = useState<Me | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showJoin, setShowJoin] = useState(false);
  const freshIds = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    const [p, pr] = await Promise.all([
      supabase.from("posts").select("*").order("created_at", { ascending: false }).limit(80),
      supabase.from("projects").select("*").order("created_at", { ascending: false }).limit(300),
    ]);
    if (p.data) setPosts(p.data as Post[]);
    if (pr.data) setProjects(pr.data as Project[]);
  }, []);

  useEffect(() => {
    setMe(loadMe());
    setNow(Date.now());
    try {
      setLiked(new Set(JSON.parse(localStorage.getItem("sbl_liked") ?? "[]")));
    } catch {}
    refresh();

    const channel = supabase
      .channel("feed")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, (e) => {
        const row = e.new as Post;
        freshIds.current.add(row.id);
        setPosts((prev) => (prev.some((x) => x.id === row.id) ? prev : [row, ...prev].slice(0, 120)));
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
  const ranked = useMemo(() => [...projects].sort((x, y) => y.floors - x.floors), [projects]);
  const myProject = me?.projectId ? projectById.get(me.projectId) : undefined;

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

  async function send(body: string, kind: "post" | "status", mood: string | null) {
    if (!me) return;
    if (!me.name) {
      setShowJoin(true);
      return;
    }
    setBusy(true);
    setError("");
    const { error } = await supabase.from("posts").insert({
      author: me.name,
      body,
      kind,
      mood,
      project_id: me.projectId,
      device_id: me.deviceId,
    });
    setBusy(false);
    if (error) setError("올리지 못했어요. 다시 시도해 주세요.");
    else {
      setDraft("");
      refresh();
    }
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

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24">
      <header className="pt-8 pb-5">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-widest text-emerald-400">
          <span className={`inline-block h-2 w-2 rounded-full ${live ? "bg-emerald-400 live-dot" : "bg-slate-500"}`} />
          {live ? "LIVE" : "연결 중"} · SUPABASE BUILDER DAY SEOUL
        </div>
        <h1 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">
          Seoul Build <span className="text-emerald-400">Live</span>
        </h1>
        <p className="mt-2 text-lg text-slate-300">
          지금 이 방에서 만들어지는 것들의 타임라인. 뭘 만드는지 올리고, 서로 응원해요.
        </p>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <Stat label="프로젝트" value={projects.length} />
          <Stat label="글" value={posts.length} />
          <Stat label="응원" value={totalLikes} />
          {MOODS.map((m) => (
            <span key={m.emoji} className="rounded-full bg-white/5 px-3 py-1.5 text-slate-300">
              {m.emoji} {moodCounts.get(m.emoji) ?? 0}
            </span>
          ))}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <main>
          <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
            {me && !me.name ? (
              <button
                onClick={() => setShowJoin(true)}
                className="w-full rounded-xl bg-emerald-400 px-4 py-3 text-base font-bold text-slate-900 hover:bg-emerald-300"
              >
                닉네임 정하고 참여하기
              </button>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between text-sm text-slate-400">
                  <span>
                    <b className="text-slate-100">{me?.name}</b>
                    {myProject ? ` · ${myProject.name}` : ""}
                  </span>
                  <button onClick={() => setShowJoin(true)} className="underline underline-offset-2 hover:text-slate-200">
                    {myProject ? "정보 바꾸기" : "내 프로젝트 등록"}
                  </button>
                </div>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value.slice(0, 280))}
                  placeholder="지금 뭘 만들고 있어요?"
                  rows={2}
                  className="w-full resize-none rounded-xl border border-white/10 bg-black/30 p-3 text-base outline-none placeholder:text-slate-500 focus:border-emerald-400"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {MOODS.map((m) => (
                    <button
                      key={m.emoji}
                      disabled={busy}
                      onClick={() => send(m.text, "status", m.emoji)}
                      title="한 번 누르면 바로 올라가요"
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm hover:border-emerald-400 disabled:opacity-50"
                    >
                      {m.emoji} {m.text}
                    </button>
                  ))}
                  <button
                    disabled={busy || !draft.trim()}
                    onClick={() => send(draft.trim(), "post", null)}
                    className="ml-auto rounded-full bg-emerald-400 px-5 py-2 text-sm font-bold text-slate-900 hover:bg-emerald-300 disabled:opacity-40"
                  >
                    올리기
                  </button>
                </div>
                {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
              </>
            )}
          </section>

          <ul className="mt-4 space-y-3">
            {posts.length === 0 && (
              <li className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-slate-400">
                아직 글이 없어요. 첫 글의 주인공이 되어 보세요.
              </li>
            )}
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                project={p.project_id ? projectById.get(p.project_id) : undefined}
                now={now}
                liked={liked.has(p.id)}
                fresh={freshIds.current.has(p.id)}
                onLike={() => like(p)}
                me={me}
                onNeedName={() => setShowJoin(true)}
              />
            ))}
          </ul>
        </main>

        <aside className="space-y-3">
          <button
            onClick={openRandom}
            disabled={!projects.some((p) => p.app_url)}
            className="w-full rounded-xl border border-emerald-400/50 px-4 py-3 text-sm font-bold text-emerald-300 hover:bg-emerald-400/10 disabled:opacity-40"
          >
            🎲 랜덤 프로젝트 열어보기
          </button>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <h2 className="text-sm font-bold text-slate-300">오늘의 프로젝트 {projects.length}</h2>
            <ul className="mt-3 space-y-3">
              {projects.length === 0 && <li className="text-sm text-slate-500">아직 등록된 프로젝트가 없어요.</li>}
              {ranked.map((p) => (
                <li key={p.id} className="text-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-semibold text-slate-100">{p.name}</span>
                    {p.floors > 0 && <span className="shrink-0 text-xs text-amber-300">🧱 커밋 {p.floors}</span>}
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-slate-400">
                    <span>{p.maker}</span>
                    {p.app_url && (
                      <a href={p.app_url} target="_blank" rel="noopener noreferrer" className="text-emerald-300 hover:underline">
                        앱 열기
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
      </div>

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
  now,
  liked,
  fresh,
  onLike,
  me,
  onNeedName,
}: {
  post: Post;
  project?: Project;
  now: number;
  liked: boolean;
  fresh: boolean;
  onLike: () => void;
  me: Me | null;
  onNeedName: () => void;
}) {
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
    <li className={`rounded-2xl border border-white/10 bg-white/5 p-4 ${fresh ? "pop-in" : ""}`}>
      <div className="flex items-baseline gap-2 text-sm">
        <span className="font-bold text-slate-100">{post.author}</span>
        {project && (
          <span className="truncate text-emerald-300">
            {project.app_url ? (
              <a href={project.app_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {project.name}
              </a>
            ) : (
              project.name
            )}
          </span>
        )}
        <span className="ml-auto shrink-0 text-slate-500">{timeAgo(post.created_at, now)}</span>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-lg leading-snug">
        {post.mood ? `${post.mood} ` : ""}
        {post.kind === "join" ? "🎉 " : ""}
        {post.kind === "commit" ? <span className="mr-1 rounded bg-amber-300/15 px-1.5 py-0.5 text-sm text-amber-300">🧱 커밋</span> : ""}
        {post.body}
      </p>
      <div className="mt-3 flex gap-2 text-sm">
        <button
          onClick={onLike}
          className={`rounded-full px-3 py-1.5 ${liked ? "bg-rose-400/20 text-rose-300" : "bg-white/5 text-slate-300 hover:bg-white/10"}`}
        >
          {liked ? "♥" : "♡"} 응원 {post.like_count}
        </button>
        <button
          onClick={() => {
            setOpen(!open);
            if (!open) loadComments();
          }}
          className="rounded-full bg-white/5 px-3 py-1.5 text-slate-300 hover:bg-white/10"
        >
          💬 댓글 {Math.max(post.comment_count, comments.length)}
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
              placeholder="댓글 달기"
              className="min-w-0 flex-1 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-emerald-400"
            />
            <button onClick={addComment} className="rounded-full bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20">
              등록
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
  const [name, setName] = useState(me.name);
  const [projectName, setProjectName] = useState("");
  const [appUrl, setAppUrl] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const nick = name.trim();
    if (!nick) return setError("닉네임을 넣어 주세요.");
    const app = appUrl.trim();
    const repo = repoUrl.trim().replace(/\.git$/, "");
    if (app && !app.startsWith("https://")) return setError("앱 주소는 https:// 로 시작해야 해요.");
    if (repo && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo))
      return setError("저장소 주소는 https://github.com/이름/저장소 형식이어야 해요.");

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
        return setError("프로젝트를 등록하지 못했어요. 주소를 확인해 주세요.");
      }
      projectId = id;
      localStorage.setItem("sbl_project", id);
      await supabase.from("posts").insert({
        author: nick,
        body: `${pname} 프로젝트를 등록했어요!`,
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
        <h2 className="text-xl font-bold">참여하기</h2>
        <p className="mt-1 text-sm text-slate-400">닉네임만 있으면 돼요. 프로젝트는 나중에 넣어도 괜찮아요.</p>
        <label className="mt-4 block text-sm text-slate-300">
          닉네임
          <input className={input} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {project && (
          <p className="mt-3 text-sm text-slate-400">
            등록된 프로젝트: <b className="text-slate-200">{project.name}</b> (아래를 채우면 새 프로젝트로 바뀌어요)
          </p>
        )}
        <label className="mt-3 block text-sm text-slate-300">
          프로젝트 이름 (선택)
          <input className={input} value={projectName} maxLength={40} onChange={(e) => setProjectName(e.target.value)} />
        </label>
        <label className="mt-3 block text-sm text-slate-300">
          앱 주소 (선택)
          <input className={input} value={appUrl} placeholder="https://" onChange={(e) => setAppUrl(e.target.value)} />
        </label>
        <label className="mt-3 block text-sm text-slate-300">
          GitHub 저장소 (선택)
          <input
            className={input}
            value={repoUrl}
            placeholder="https://github.com/이름/저장소"
            onChange={(e) => setRepoUrl(e.target.value)}
          />
        </label>
        {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-full px-4 py-2 text-sm text-slate-300 hover:bg-white/10">
            닫기
          </button>
          <button
            onClick={save}
            disabled={busy}
            className="rounded-full bg-emerald-400 px-5 py-2 text-sm font-bold text-slate-900 hover:bg-emerald-300 disabled:opacity-50"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  );
}
