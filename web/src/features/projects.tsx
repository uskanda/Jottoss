"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useApp } from "@/components/app/app-provider";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { StatusBadge } from "@/components/app/task-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useForegroundRefresh } from "@/hooks/use-foreground-refresh";
import { api } from "@/lib/api";
import { tagText } from "@/lib/tags";
import type { Project } from "@/lib/types";

export function ProjectsView() {
  const { projects, loadProjects, showError } = useApp();
  const [loaded, setLoaded] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState("");
  const id = useId();

  const load = useCallback(() => loadProjects().then(() => setLoaded(true)), [loadProjects]);

  useEffect(() => {
    load().catch(showError);
  }, [load, showError]);
  useForegroundRefresh(load, showError);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const text = name.trim();
    if (!text) return;
    setName("");
    try {
      await api.createProject(text);
      await load();
    } catch (e) {
      setName((now) => now || text); // 入れた文字を失わない
      showError(e);
    }
  };

  const setStatus = async (project: Project, status: Project["status"]) => {
    await api.setProjectStatus(project.id, status);
    if (status === "archived") {
      toast(`「${project.name}」をアーカイブしました。タスクは残ります`, {
        action: { label: "元に戻す", onClick: () => setStatus(project, "active").catch(showError) },
      });
    }
    await load();
  };

  const shown = showArchived ? projects : projects.filter((p) => p.status === "active");

  return (
    <section aria-labelledby="projects-title">
      <PageTitle>
        <span id="projects-title">プロジェクト</span>
      </PageTitle>
      <form onSubmit={create} autoComplete="off" className="my-3 flex gap-2">
        <label htmlFor={`${id}-name`} className="sr-only">
          新しいプロジェクトの名前
        </label>
        <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="done" placeholder="新しいプロジェクトの名前" maxLength={100} required />
        <Button type="submit">作る</Button>
      </form>
      <StatusText>
        {!loaded
          ? "読み込み中…"
          : shown.length
            ? "名前を押すと、そのプロジェクトの今やるものを見られます。"
            : "プロジェクトはまだありません。まとまりのある用事ができたら作ってください。"}
      </StatusText>
      <ul aria-label="プロジェクト">
        {shown.map((project) => (
          <ProjectRow key={project.id} project={project} onToggle={(status) => setStatus(project, status)} />
        ))}
      </ul>
      <div className="mt-2 flex min-h-tap items-center gap-3">
        <Checkbox id={`${id}-archived`} checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} className="size-5" />
        <Label htmlFor={`${id}-archived`} className="min-h-tap font-normal">
          アーカイブしたものも見る
        </Label>
      </div>
    </section>
  );
}

function ProjectRow({ project, onToggle }: { project: Project; onToggle: (status: Project["status"]) => Promise<void> }) {
  const { showError } = useApp();
  const [busy, setBusy] = useState(false);
  const archived = project.status === "archived";
  const details = [`今やる ${project.active_count}件`];
  if (project.tags.length) details.push(tagText(project.tags));
  const toggle = async () => {
    setBusy(true);
    try {
      await onToggle(archived ? "active" : "archived");
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex items-center gap-1 border-b border-border last:border-b-0">
      {/* 名前を押すと、今やるの画面をそのプロジェクトで絞り込む。 */}
      <Link
        href={`/?project=${encodeURIComponent(project.id)}`}
        className="flex min-h-tap min-w-0 flex-1 flex-col rounded-lg px-2 py-2 text-foreground no-underline hover:bg-accent/50"
      >
        <span className="[overflow-wrap:anywhere]">
          {archived && <StatusBadge>アーカイブ</StatusBadge>}
          {project.name}
          <span className="sr-only"> のタスクを見る</span>
        </span>
        <span className="text-sm text-muted-foreground">{details.join("・")}</span>
      </Link>
      <Button variant="outline" className="shrink-0" disabled={busy} onClick={toggle}>
        {archived ? "戻す" : "アーカイブ"}
      </Button>
    </li>
  );
}
