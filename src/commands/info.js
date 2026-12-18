import { nowWib } from "../time.js";

export function infoMenu() {
  return [
    "*PUSAT INFORMASI BOT*",
    "info jadwal — Panduan jadwal mingguan",
    "info tugas — Panduan tugas dan deadline",
    "info tambah — Cara menambahkan data",
    "info ubah — Cara mengubah data",
    "info hapus — Cara menghapus data",
    "",
    "Ketik jadwal atau tugas untuk melihat ID.",
    "Ketik menu untuk melihat semua perintah.",
  ].join("\n");
}

export function handleInfoCommand(input) {
  const command = input.trim().toLowerCase().replace(/\s+/g, " ");

  if (command === "info") {
    return infoMenu();
  }

  if (!/^info (jadwal|tugas|tambah|ubah|hapus)$/.test(command)) {
    return null;
  }

  const date = nowWib().plus({ days: 14 }).toFormat("dd-MM-yyyy");

  const addSchedule =
    "jadwal tambah | praktikum | Praktikum PHP | Kamis | 09:30 | 11:30 | Tambun | J321 | Praktikum Offline/Luring";

  const editSchedule =
    "jadwal ubah 1 | kuliah | Konsep Data Mining | Selasa | 09:30 | 11:30 | Kalimalang | J1416B | Mata Kuliah";

  const addTask = `tugas tambah | Basis Data | Membuat ERD | ${date} 23:59`;

  const editTask = `tugas ubah 1 | Basis Data | Revisi ERD | ${date} 23:59`;

  const idHint = "Ganti angka 1 dengan ID dari daftar jadwal atau tugas.";

  switch (command) {
    case "info jadwal":
      return [
        "*PANDUAN JADWAL*",
        "jadwal",
        "hariini",
        "besok",
        "jadwal senin",
        "jadwal hari minggu",
        "gambar jadwal",
        "",
        "Kategori yang tersedia meliputi kuliah, asisten, praktikum, dan lainnya.",
        "Urutan data setelah perintah",
        "kategori | kegiatan | hari | mulai | selesai | lokasi | ruang | jenis",
        "Ruang dan jenis boleh dikosongkan dengan menghilangkan kolom terakhir yang tidak diperlukan.",
        "",
        addSchedule,
        editSchedule,
        "jadwal hapus 1",
        "",
        idHint,
        "Jadwal berulang setiap minggu. Pengingat dikirim H-1.",
      ].join("\n");

    case "info tugas":
      return [
        "*PANDUAN TUGAS*",
        "tugas",
        "deadline",
        "prioritas",
        "",
        addTask,
        editTask,
        "tugas selesai 1",
        "tugas hapus 1",
        "",
        idHint,
        "Gunakan format DD-MM-YYYY HH:mm dalam WIB.",
        "Pengingat dikirim H-1 selama tugas belum selesai.",
      ].join("\n");

    case "info tambah":
      return [
        "*TAMBAH DATA*",
        addSchedule,
        "",
        addTask,
        "",
        "Pisahkan kolom dengan tanda |.",
      ].join("\n");

    case "info ubah":
      return ["*UBAH DATA*", idHint, "", editSchedule, "", editTask].join("\n");

    case "info hapus":
      return [
        "*HAPUS DATA*",
        idHint,
        "jadwal hapus 1",
        "tugas hapus 1",
        "",
        "Untuk menandai tugas selesai tanpa menghapusnya, ketik",
        "tugas selesai 1",
      ].join("\n");

    default:
      return null;
  }
}
