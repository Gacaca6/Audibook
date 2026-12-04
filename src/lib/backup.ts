import JSZip from "jszip";
import { Book } from "../types";
import { getAllBooks, saveBook, getBookFile, saveBookFile, getCover, saveCover } from "./db";

// One-file backup of the whole library: every book record, the original book
// files and covers, and everything kept in localStorage (highlights, notes,
// bookmarks, positions, saved words and lines, the habit record, XP and
// settings). Downloaded LibriVox audio is left out on purpose — it can be
// downloaded again and would make the backup hundreds of megabytes.

const FORMAT = "audibook-backup";
const VERSION = 1;

export interface BackupSummary {
  books: number;
  files: number;
  bytes: number;
}

const safeName = (s: string) => s.replace(/[^\w.-]+/g, "_").slice(0, 80);

export async function createBackup(onProgress: (pct: number) => void = () => {}): Promise<{ file: File; summary: BackupSummary }> {
  const zip = new JSZip();
  const books = await getAllBooks();
  const storage: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith("aubi_")) storage[k] = localStorage.getItem(k) || "";
  }
  zip.file("manifest.json", JSON.stringify({ format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), books: books.length }, null, 2));
  zip.file("books.json", JSON.stringify(books));
  zip.file("storage.json", JSON.stringify(storage));

  let files = 0;
  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    onProgress(Math.round((i / Math.max(1, books.length)) * 80));
    const original = await getBookFile(b.id).catch(() => null);
    if (original) {
      zip.file(`files/${b.id}/${safeName(original.name || b.fileName)}`, original);
      files++;
    }
    const cover = await getCover(b.id).catch(() => null);
    if (cover) zip.file(`covers/${b.id}`, cover);
  }
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 3 } }, (m) =>
    onProgress(80 + Math.round(m.percent / 5))
  );
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return {
    file: new File([blob], `audibook-backup-${stamp}.zip`, { type: "application/zip" }),
    summary: { books: books.length, files, bytes: blob.size },
  };
}

/** Hand the backup to the share sheet (iPhone: "Save to Files") or download it. */
export async function deliverBackup(file: File): Promise<void> {
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: "Audibook backup" });
    return;
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Restore a backup made by createBackup. Books already on the shelf are kept;
 * books in the backup are added or replaced. Returns how many were restored.
 */
export async function restoreBackup(zipFile: File, onProgress: (pct: number) => void = () => {}): Promise<number> {
  const zip = await JSZip.loadAsync(zipFile).catch(() => {
    throw new Error("That file isn't an Audibook backup.");
  });
  const manifest = JSON.parse((await zip.file("manifest.json")?.async("string")) || "null");
  if (manifest?.format !== FORMAT) throw new Error("That file isn't an Audibook backup.");
  const books: Book[] = JSON.parse((await zip.file("books.json")?.async("string")) || "[]");
  const storage: Record<string, string> = JSON.parse((await zip.file("storage.json")?.async("string")) || "{}");

  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    onProgress(Math.round((i / Math.max(1, books.length)) * 90));
    await saveBook(b);
    const entry = zip.file(new RegExp(`^files/${b.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`))[0];
    if (entry) {
      const data = await entry.async("blob");
      await saveBookFile(b.id, new File([data], entry.name.split("/").pop() || b.fileName));
    }
    const cover = zip.file(`covers/${b.id}`);
    if (cover) await saveCover(b.id, await cover.async("blob"));
  }
  for (const [k, v] of Object.entries(storage)) {
    if (!k.startsWith("aubi_")) continue;
    try {
      localStorage.setItem(k, v);
    } catch {
      // storage full: the books are restored, some settings may not be
    }
  }
  onProgress(100);
  return books.length;
}

export const formatBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
