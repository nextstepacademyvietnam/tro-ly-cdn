/**
 * Chữ AI viết hay kèm dấu markdown (**đậm**, ## tiêu đề). Zalo không hiểu các dấu này nên hiện nguyên dấu sao:
 * bỏ đi trước khi gửi. Trong app thì chữ đậm được vẽ thật (web/src/ui.tsx, RichText).
 */
export function stripMarks(text: string): string {
  return text.replace(/\*\*(?=\S)([^\n]+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "");
}
