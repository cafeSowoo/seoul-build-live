import { createClient } from "@supabase/supabase-js";

// Publishable (public) key: safe to ship to the browser. Access is limited by RLS.
const url =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://qucgbvekkyaxqrqzllyl.supabase.co";
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  "sb_publishable_r1vGdNLQ8JOjWeL-S_MJ7A_8Q1tXsy4";

export const supabase = createClient(url, key, {
  auth: { persistSession: false },
  realtime: { params: { eventsPerSecond: 5 } },
});

export type Project = {
  id: string;
  name: string;
  maker: string;
  repo_url: string | null;
  app_url: string | null;
  picture_url: string | null;
  floors: number;
  discovered: boolean;
  created_at: string;
};

export type Post = {
  id: string;
  project_id: string | null;
  author: string;
  body: string;
  kind: "post" | "status" | "commit" | "join" | "deploy";
  mood: string | null;
  image_url: string | null;
  like_count: number;
  comment_count: number;
  created_at: string;
};

export type Comment = {
  id: string;
  post_id: string;
  author: string;
  body: string;
  created_at: string;
};
