import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { getActiveProjectContext } from "@/lib/api";

/** خطأ مركزي يُرفع عند محاولة تنفيذ عملية (Submit) بنموذج انتهى سياقه */
export class StaleProjectFormError extends Error {
  constructor() {
    super("STALE_PROJECT_FORM");
    this.name = "StaleProjectFormError";
  }
}

export interface ProjectFormContextValue {
  /** المشروع الملتقط عند فتح النموذج */
  formProjectId: number | null;
  /** الـ Epoch الملتقط مع المشروع عند فتح النموذج */
  formEpoch: number;
  /** هل النموذج قديم نسبيًا (مشروع أو epoch تغيرا)؟ */
  isStale: boolean;
  /** تنفيذ العملية مع حماية سياق النموذج */
  submit: (fn: () => Promise<unknown>) => () => Promise<unknown>;
  /** إعادة تحديد سياق النموذج (مثلاً عند إعادة فتح النموذج) */
  reset: () => void;
}

/**
 * useProjectForm — Phase B Form Context Safety.
 * يلتقط المشروع والـ Epoch عند تشغيل النموذج (mount/open) ويعتمد عليها عند Submit.
 */
export function useProjectForm(): ProjectFormContextValue {
  const { activeProjectId } = useAuth();
  const capturedRef = useRef<{ projectId: number | null; epoch: number }>({
    projectId: activeProjectId,
    epoch: getActiveProjectContext().epoch,
  });
  const [formContext, setFormContext] = useState<{ projectId: number | null; epoch: number }>({
    projectId: activeProjectId,
    epoch: getActiveProjectContext().epoch,
  });

  useEffect(() => {
    const next = { projectId: activeProjectId, epoch: getActiveProjectContext().epoch };
    capturedRef.current = next;
    setFormContext(next);
  }, [activeProjectId]);

  const isStale =
    formContext.projectId != null && (formContext.projectId !== activeProjectId || formContext.epoch !== getActiveProjectContext().epoch);

  const submit = useCallback(
    (fn: () => Promise<unknown>) => {
      return async () => {
        if (isStale) {
          throw new StaleProjectFormError();
        }
        return fn();
      };
    },
    [isStale]
  );

  const reset = useCallback(() => {
    const next = { projectId: activeProjectId, epoch: getActiveProjectContext().epoch };
    capturedRef.current = next;
    setFormContext(next);
  }, [activeProjectId]);

  return { formProjectId: formContext.projectId, formEpoch: formContext.epoch, isStale, submit, reset };
}
