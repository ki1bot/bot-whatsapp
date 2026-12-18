import { nowWib, dateLabel } from "../time.js";
import { settings } from "../config.js";
import { tasks } from "../repositories/tasks.js";
import { listTasks, handleTasks } from "./tasks.js";
import { listSchedules, handleSchedules } from "./schedules.js";
import { handleInfoCommand } from "./info.js";
import { handleMateriCommand } from "./materi.js";
import { handleGambarCommand } from "./gambar.js";

export function helpText() {
  const date = nowWib().plus({ days: 14 }).toFormat("dd-MM-yyyy");

  return [
    "*MENU BOT*",
    "Ketik langsung salah satu perintah di bawah ini.",
    "",
    "*Panduan*",
    "info",
    "info jadwal",
    "info tugas",
    "info tambah",
    "info ubah",
    "info hapus",
    "",
    "*Jadwal*",
    "jadwal",
    "hariini",
    "besok",
    "jadwal senin",
    "jadwal hari minggu",
    "gambar jadwal",
    "jadwal tambah | asisten | Jaga Lab | Senin | 07:30 | 09:30 | Tambun | J322 | Asisten Jaga/Penilaian",
    "jadwal ubah 1 | kuliah | Konsep Data Mining | Selasa | 09:30 | 11:30 | Kalimalang | J1416B | Mata Kuliah",
    "jadwal hapus 1",
    "",
    "*Materi kuliah*",
    "materi",
    "",
    "*Tugas*",
    "tugas",
    "deadline",
    `tugas tambah | Basis Data | Membuat ERD | ${date} 23:59`,
    `tugas ubah 1 | Basis Data | Revisi ERD | ${date} 23:59`,
    "tugas selesai 1",
    "tugas hapus 1",
    "",
    "*Lainnya*",
    "ringkasan",
    "ping",
    "bantuan",
    "",
    "*Pengingat otomatis*",
    "Jadwal dan tugas hanya diingatkan pada H-1 (24 jam sebelumnya).",
    `Ringkasan harian pukul ${settings.dailySummaryTime} WIB.`,
    `Streak TikTok pukul ${settings.tiktokStreakTime} WIB.`,
  ].join("\n");
}

export function summaryText() {
  const now = nowWib();
  const active = tasks.active();

  const overdue = active.filter((item) => item.due_at < now.toMillis()).length;

  const deadlinesToday = active.filter(
    (item) =>
      item.due_at >= now.toMillis() &&
      item.due_at <= now.endOf("day").toMillis(),
  ).length;

  const nearest = active[0];

  return [
    `RINGKASAN ${now.setLocale("id").toFormat("dd LLLL yyyy")}`,
    `Tugas belum selesai: ${active.length}`,
    `Tugas terlambat: ${overdue}`,
    `Deadline hari ini: ${deadlinesToday}`,
    nearest
      ? `Deadline terdekat: ${nearest.title} (${dateLabel(nearest.due_at)})`
      : "Tidak ada deadline aktif.",
    "",
    listSchedules(now.weekday),
    "",
    listTasks(),
  ].join("\n");
}

export function routeCommand(text) {
  const input = text.trim();
  const lower = input.toLowerCase().replace(/\s+/g, " ");

  switch (lower) {
    case "halo":
    case "hai":
    case "hi":
    case "menu":
    case "start":
    case "help":
    case "bantuan":
      return helpText();

    case "ping":
      return `Halo! Aku aktif dan siap membantu. Sekarang ${nowWib().toFormat("dd-MM-yyyy HH:mm")} WIB.`;

    case "ringkasan":
      return summaryText();

    default:
      return (
        handleGambarCommand(input) ??
        handleMateriCommand(input) ??
        handleInfoCommand(input) ??
        handleSchedules(input) ??
        handleTasks(input)
      );
  }
}
