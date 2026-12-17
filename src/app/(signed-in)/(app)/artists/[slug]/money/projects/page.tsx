"use client";
import { useState } from "react";
import { Button, PageHeader, PlusIcon } from "@/components/ui";
import { useProfile } from "@/lib/auth";
import { Projects } from "@/components/money/Projects";

export default function ProjectsPage() {
  const p = useProfile();
  const admin = p.role === "admin";
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-6">
      <PageHeader title="Projects"
        primary={admin && !adding ? <Button variant="primary" icon={<PlusIcon />} testid="new-project" onClick={() => setAdding(true)}>New project</Button> : undefined} />
      <Projects admin={admin} adding={adding} onDoneAdding={() => setAdding(false)} />
    </div>
  );
}
