"use client";

import { useEffect, useMemo, useState } from "react";
import type { Dict } from "@/lib/i18n";
import { supabase, type Post, type Project } from "@/lib/supabase";

const SHOT_BASE = "https://qucgbvekkyaxqrqzllyl.supabase.co/storage/v1/object/public/shots/";
const VOTE_BASE = "https://supabase.com/builderday/city/seoul/p/";

type Submission = { slug: string; name: string; url: string; repo: string };
let submissionsReq: Promise<Submission[]> | null = null;
let submissionsAt = 0;
function loadSubmissions() {
  if (!submissionsReq || Date.now() - submissionsAt > 60_000) {
    submissionsAt = Date.now();
    submissionsReq = fetch("/api/votes")
      .then((r) => r.json())
      .then((d) => (d.submissions ?? []) as Submission[])
      .catch(() => []);
  }
  return submissionsReq;
}
const normRepo = (u?: string | null) =>
  (u ?? "")
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
const normHost = (u?: string | null) => {
  try {
    return u ? new URL(u).host.toLowerCase() : "";
  } catch {
    return "";
  }
};
const normName = (s?: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9가-힣]/g, "");

// The official Builder Day entry for this project: same GitHub repo, else same demo host, else same name.
function findSubmission(list: Submission[], p: Project) {
  const repo = normRepo(p.repo_url);
  const host = normHost(p.app_url);
  const name = normName(p.name);
  return (
    (repo && list.find((s) => normRepo(s.repo) === repo)) ||
    (host && !host.endsWith("github.com") && list.find((s) => normHost(s.url) === host)) ||
    (name && list.find((s) => normName(s.name) === name)) ||
    null
  );
}

function ago(iso: string, now: number, t: Dict) {
  if (!now) return "";
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return t.now;
  if (s < 60) return t.secAgo(s);
  const m = Math.floor(s / 60);
  if (m < 60) return t.minAgo(m);
  return t.hourAgo(Math.floor(m / 60));
}

// Slide-in panel introducing one project: who made it, how tall its building is,
// its screenshots and everything posted about it tonight.
export default function ProjectPanel({
  project,
  picture,
  livePosts,
  now,
  t,
  onClose,
  onComment,
}: {
  project: Project;
  picture?: string;
  livePosts: Post[];
  now: number;
  t: Dict;
  onClose: () => void;
  onComment: (body: string) => Promise<boolean>;
}) {
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [fetched, setFetched] = useState<Post[]>([]);
  const [copied, setCopied] = useState(false);
  const [voteSlug, setVoteSlug] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setVoteSlug(null);
    loadSubmissions().then((list) => {
      if (alive) setVoteSlug(findSubmission(list, project)?.slug ?? null);
    });
    return () => {
      alive = false;
    };
  }, [project]);

  useEffect(() => {
    let alive = true;
    supabase
      .from("posts")
      .select("*")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(100)
      .then(({ data }) => {
        if (alive && data) setFetched(data as Post[]);
      });
    return () => {
      alive = false;
    };
  }, [project.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  // Fetched history + whatever arrived live since (live copy wins: it has fresh like counts).
  const posts = useMemo(() => {
    const byId = new Map<string, Post>();
    for (const p of fetched) byId.set(p.id, p);
    for (const p of livePosts) if (p.project_id === project.id) byId.set(p.id, p);
    return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [fetched, livePosts, project.id]);

  const shots = posts.filter((p) => p.image_url?.startsWith(SHOT_BASE));
  const cheers = posts.reduce((a, p) => a + p.like_count, 0);
  const buildingPx = Math.min(64, 10 + project.floors * 4);

  async function copyLink() {
    const url = `${location.origin}${location.pathname}#p=${project.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={project.name}
        onClick={(e) => e.stopPropagation()}
        className="panel-in h-full w-full max-w-lg overflow-y-auto border-l border-white/10 bg-[#0f1630] p-5 shadow-2xl"
      >
        <div className="flex items-start gap-4">
          {picture ? (
            <a
              href={project.app_url ?? picture}
              target="_blank"
              rel="noopener noreferrer"
              className="w-28 shrink-0 overflow-hidden rounded-xl border border-white/10 hover:border-emerald-400"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picture} alt={project.name} className="aspect-[16/10] w-full object-cover object-top" />
            </a>
          ) : (
            <div className="skyline flex h-20 w-14 shrink-0 items-end justify-center rounded-xl border border-white/10 px-2">
              <span
                className={`building w-full rounded-t-sm ${project.discovered ? "building-found" : ""}`}
                style={{ height: buildingPx }}
              />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-widest text-emerald-400">{t.projectLabel}</p>
            <h2 className="mt-1 break-words text-2xl font-black leading-tight">{project.name}</h2>
            <p className="mt-1 text-sm text-slate-400">
              {t.madeBy(project.maker)} · {t.registered(ago(project.created_at, now, t))}
            </p>
            {project.discovered && <p className="mt-1 text-xs text-slate-500">🗳️ {t.discoveredHint}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label={t.close}
            className="h-9 w-9 shrink-0 rounded-full bg-white/5 text-slate-300 hover:bg-white/15"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          {voteSlug && (
            <a
              href={VOTE_BASE + voteSlug}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full bg-amber-300 px-4 py-2 font-bold text-slate-900 hover:bg-amber-200"
            >
              🗳 {t.vote} ↗
            </a>
          )}
          {project.app_url && (
            <a
              href={project.app_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full bg-emerald-400 px-4 py-2 font-bold text-slate-900 hover:bg-emerald-300"
            >
              {t.openApp} ↗
            </a>
          )}
          {project.repo_url && (
            <a
              href={project.repo_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border border-white/15 px-4 py-2 font-semibold text-slate-200 hover:bg-white/10"
            >
              GitHub ↗
            </a>
          )}
          <button
            onClick={copyLink}
            className="rounded-full border border-white/15 px-4 py-2 text-slate-300 hover:bg-white/10"
          >
            {copied ? t.copied : t.copyLink}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 text-center">
          <PanelStat value={posts.length} label={`📝 ${t.posts}`} tone="text-slate-100" />
          <PanelStat value={cheers} label={`♥ ${t.cheers}`} tone="text-rose-300" />
        </div>

        {shots.length > 0 && (
          <section className="mt-5">
            <h3 className="text-sm font-bold text-slate-300">
              {t.screenshots} {shots.length}
            </h3>
            <a href={shots[0].image_url!} target="_blank" rel="noopener noreferrer" className="mt-2 block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={shots[0].image_url!}
                alt=""
                className="max-h-72 w-full rounded-xl border border-white/10 object-cover"
              />
            </a>
            {shots.length > 1 && (
              <div className="mt-2 grid grid-cols-4 gap-2">
                {shots.slice(1, 9).map((s) => (
                  <a key={s.id} href={s.image_url!} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={s.image_url!}
                      alt=""
                      loading="lazy"
                      className="aspect-square w-full rounded-lg border border-white/10 object-cover hover:border-emerald-400"
                    />
                  </a>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="mt-5">
          <h3 className="text-sm font-bold text-slate-300">{t.timeline}</h3>
          <form
            className="mt-2 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const body = comment.trim();
              if (!body || sending) return;
              setSending(true);
              if (await onComment(body)) setComment("");
              setSending(false);
            }}
          >
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={280}
              placeholder={t.commentPlaceholder}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-emerald-400/60"
            />
            <button
              disabled={sending || !comment.trim()}
              className="shrink-0 rounded-xl bg-emerald-400 px-3 py-2 text-sm font-bold text-slate-900 disabled:opacity-40"
            >
              {t.commentSend}
            </button>
          </form>
          {posts.length === 0 ? (
            <p className="mt-2 rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-slate-500">
              {t.noActivity}
            </p>
          ) : (
            <ol className="mt-2 space-y-2 border-l border-white/10 pl-4">
              {posts.map((p) => (
                <li key={p.id} className="relative">
                  <span
                    className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${
                      p.kind === "commit" ? "bg-amber-300" : p.kind === "join" || p.kind === "deploy" ? "bg-emerald-400" : "bg-slate-500"
                    }`}
                  />
                  <div className="flex items-baseline gap-2 text-xs text-slate-500">
                    <span>{ago(p.created_at, now, t)}</span>
                    {p.author !== project.maker && <span className="text-slate-400">{p.author}</span>}
                    {p.like_count > 0 && <span className="text-rose-300">♥ {p.like_count}</span>}
                  </div>
                  <p className="break-words text-sm leading-snug text-slate-200">
                    {p.kind === "commit" && (
                      <span className="mr-1 rounded bg-amber-300/15 px-1.5 py-0.5 text-xs text-amber-300">
                        🧱 {t.commit}
                      </span>
                    )}
                    {p.mood ? `${p.mood} ` : ""}
                    {p.kind === "join" ? "🎉 " : ""}
                    {p.kind === "status" && p.mood && t.moods[p.mood]
                      ? t.moods[p.mood]
                      : p.kind === "join"
                        ? t.joined(project.name)
                        : p.kind === "deploy"
                          ? `🚀 ${t.deployed(project.name)}`
                          : p.body}
                    {p.image_url?.startsWith(SHOT_BASE) ? " 📷" : ""}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </aside>
    </div>
  );
}

function PanelStat({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className="rounded-xl bg-white/5 px-2 py-3">
      <div className={`text-2xl font-black ${tone}`}>{value}</div>
      <div className="mt-0.5 text-xs text-slate-400">{label}</div>
    </div>
  );
}
