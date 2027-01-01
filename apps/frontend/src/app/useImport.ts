import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import type { BinaryInfo, Project } from "../lib/types";
import { notify, notifyError } from "../lib/notice";

interface Upload {
  file: File;
  projectId: string;
}

export function useCreateProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api<Project>("/projects", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
}

/** Everything that brings a file into VERA: the toolbar, the menu and a drop. */
export function useImport() {
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const newProjectPicker = useRef<HTMLInputElement>(null);
  const createProject = useCreateProject();

  const upload = useMutation({
    mutationFn: ({ file, projectId }: Upload) => {
      const body = new FormData();
      body.append("file", file);
      return api<{ binary: BinaryInfo }>(`/projects/${projectId}/binaries`, {
        method: "POST",
        body,
      });
    },
    onSuccess: ({ binary }, { projectId }) => {
      const { projectId: open, selectBinary } = useWorkspace.getState();
      if (open === projectId) selectBinary(binary.id);
      for (const queryKey of [["project", projectId], ["projects"], ["jobs"]])
        void client.invalidateQueries({ queryKey });
    },
    onError: (error) => notify(error.message),
  });

  // A file is enough to begin. Without a project, one is created and named
  // after the first file.
  const importFiles = async (files: File[]) => {
    if (!files.length || upload.isPending) return;
    try {
      let { projectId } = useWorkspace.getState();
      if (!projectId) {
        const name = files[0].name.slice(0, 120) || "Untitled";
        projectId = (await createProject.mutateAsync(name)).id;
        useWorkspace.getState().set({ projectId });
      }
      for (const file of files) await upload.mutateAsync({ file, projectId });
    } catch (error) {
      notifyError(error);
    }
  };

  const openPicker = () => {
    const { projectId } = useWorkspace.getState();
    (projectId ? picker : newProjectPicker).current?.click();
  };

  return {
    importing: upload.isPending,
    importFiles,
    openPicker,
    picker,
    newProjectPicker,
  };
}
