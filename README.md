# Dynamic Island

Aplikasi desktop Windows berbasis Tauri, Vite, dan Rust. Fitur asisten menggunakan Gemini; model embedding kecil tetap dipakai untuk pencocokan perintah lokal.

## Persiapan

1. Pasang Node.js LTS, Rust melalui rustup, dan Visual Studio Build Tools dengan workload **Desktop development with C++**.
2. Pasang Git LFS (`git lfs install`) sebelum clone agar model embedding diambil dengan benar.
3. Jalankan `npm ci`.
4. Jalankan `npm run tauri dev` untuk pengembangan.
5. Jalankan `npm run tauri build` untuk membuat installer Windows di `src-tauri/target/release/bundle`.
6. Buka Pengaturan aplikasi dan masukkan API key Gemini untuk memakai asisten dan pembaca layar.

File embedding berada di `other/models/multilingual-e5-small` dan dikelola melalui Git LFS. Jangan masukkan model percakapan, arsip Wikipedia, file build, atau sertifikat privat ke repository.

Keluar dari aplikasi melalui ikon system tray.
