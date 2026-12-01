"use client";
import { useCallback, useRef, useState } from "react";

/** Thông báo nhỏ góc dưới, tự tắt (không đẩy trang khi người dùng đang ở giữa danh sách). */
export function useToast() {
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((text: string, bad = false) => {
    setToast({ text, bad });
    clearTimeout(t.current);
    t.current = setTimeout(() => setToast(null), bad ? 6000 : 2500);
  }, []);
  const view = toast && (
    <div className={toast.bad ? "toast bad" : "toast"} role="status">
      {toast.text}
    </div>
  );
  return { show, view };
}
