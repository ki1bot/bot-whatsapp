import cron from "node-cron";
import { settings } from "./config.js";
import { nowWib, nextOccurrence, dateLabel, days } from "./time.js";
import { schedules } from "./repositories/schedules.js";
import { tasks } from "./repositories/tasks.js";
import { delivery } from "./repositories/delivery.js";
import { summaryText } from "./commands/index.js";

const hourMs = 3600000;
const hours = settings.reminderHours;

function inWindow(now, target) {
  return now >= target && now < target + hourMs;
}

function timeOnDay(now, clock) {
  const [hour, minute] = clock.split(":").map(Number);

  return now.startOf("day").set({ hour, minute }).toMillis();
}

export function createScheduler(sendToNumber) {
  let busy = false;

  async function sendReminder(baseKey, text) {
    for (const number of settings.allowed) {
      const key = `v3:${baseKey}:${number}`;

      if (delivery.sent(key)) {
        continue;
      }

      try {
        await sendToNumber(number, text);

        delivery.mark(key);

        console.log(`[NOTIFIKASI] ${baseKey} -> ${number.slice(0, 4)}****`);
      } catch (error) {
        console.error(
          `[NOTIFIKASI] Gagal ke ${number.slice(0, 4)}****: ${error.message}`,
        );
      }
    }
  }

  async function tick() {
    if (busy) {
      return;
    }

    busy = true;

    try {
      const now = nowWib();
      const current = now.toMillis();

      for (const item of schedules.all()) {
        const start = nextOccurrence(item, now);
        const startMs = start.toMillis();

        if (!inWindow(current, startMs - hours * hourMs)) {
          continue;
        }

        await sendReminder(
          `schedule:${item.id}:${item.updated_at}:${start.toISODate()}:${hours}`,
          [
            "PENGINGAT JADWAL H-1",
            "",
            `Kegiatan: ${item.title}`,
            `Hari: ${days[item.weekday - 1]}`,
            `Jam: ${item.start_time}–${item.end_time} WIB`,
            `Lokasi: ${item.location}`,
            `Ruang: ${item.room}`,
            `Jenis: ${item.activity_type}`,
            `Mulai: ${dateLabel(startMs)}`,
            "",
            "Jangan lupa persiapkan kegiatanmu, ya.",
          ].join("\n"),
        );
      }

      for (const task of tasks.active()) {
        if (!inWindow(current, task.due_at - hours * hourMs)) {
          continue;
        }

        await sendReminder(
          `task:${task.id}:${task.due_at}:${hours}`,
          [
            "PENGINGAT DEADLINE H-1",
            "",
            `Mata kuliah: ${task.course}`,
            `Tugas: ${task.title}`,
            `Deadline: ${dateLabel(task.due_at)}`,
            "",
            "Kalau sudah dikumpulkan, kirim",
            `tugas selesai ${task.id}`,
          ].join("\n"),
        );
      }

      if (inWindow(current, timeOnDay(now, settings.dailySummaryTime))) {
        await sendReminder(`summary:${now.toISODate()}`, summaryText());
      }

      if (inWindow(current, timeOnDay(now, settings.tiktokStreakTime))) {
        await sendReminder(
          `tiktok-streak:${now.toISODate()}`,
          [
            "PENGINGAT STREAK TIKTOK",
            "",
            `Halo! Sudah pukul ${settings.tiktokStreakTime} WIB.`,
            "Jangan lupa cek streak api TikTok dan lakukan interaksi yang diperlukan supaya tetap menyala.",
            "",
            "Kalau sudah, aman! Sampai jumpa besok.",
          ].join("\n"),
        );
      }

      delivery.cleanup();
    } catch (error) {
      console.error("[SCHEDULER]", error.message);
    } finally {
      busy = false;
    }
  }

  const job = cron.schedule("* * * * *", () => void tick(), {
    timezone: settings.timezone,
  });

  return {
    tick,
    stop: () => job.stop(),
  };
}
