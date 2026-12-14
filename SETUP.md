# Panduan Setup (Cuma 10 Langkah!)

Semua kode, mesin pemantau 24/7, downloader 10 paralel, anti-duplikasi, dan web dashboard sudah siap pakai. Kamu tinggal melakukan **10 langkah** berikut sekali saja:

---

### Tahap A: Ambil Token Google Drive (1x Saja)
1. **Download `rclone`** di PC/laptop: buka [rclone.org/downloads](https://rclone.org/downloads/), ekstrak, lalu buka terminal/CMD di folder tersebut.
2. **Login Google Drive lewat rclone:**
   - Jalankan perintah: `rclone config`
   - Ketik `n` (New remote) → beri nama **`gdrive`** (harus persis `gdrive`) → pilih nomor untuk **Google Drive** → tekan Enter terus sampai muncul browser untuk login akun Google kamu → izinkan akses → selesai (`y`, lalu `q`).
3. **Salin isi konfigurasi rclone:**
   - Jalankan: `rclone config show`
   - Copy seluruh teks yang muncul (mulai dari `[gdrive]` sampai baris `token = {...}`).

---

### Tahap B: Pasang Mesin di GitHub
4. **Buat Repository Baru di GitHub:**
   - Login ke [github.com](https://github.com) → klik **New repository** (nama bebas, misal `tiktok-gdrive-sync`).
   - Pilih **Public** (gratis **unlimited** menit/bulan) atau **Private** (gratis 2.000 menit/bulan). *Catatan: Jangan pernah taruh token/password di file kode jika memilih Public.*
5. **Upload Semua File Project Ini** ke branch `main` di repo tersebut (bisa lewat tombol **Add file → Upload files** di GitHub, pastikan folder `.github/workflows/sync.yml`, `src/sync_tiktok.py`, `web/index.html`, `accounts.json`, dan `requirements.txt` ikut ter-upload).
6. **Tambahkan Secret Google Drive:**
   - Di repo GitHub kamu, buka **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `RCLONE_CONF`
   - Secret: paste teks `[gdrive] ...` dari Langkah 3 → klik **Add secret**.
   - *(Opsional untuk TikTok Story)*: Jika ingin mengambil Story yang butuh login, buat secret kedua bernama `TIKTOK_COOKIES` berisi isi file `cookies.txt` akun TikTok kamu.
7. **Aktifkan GitHub Actions:**
   - Buka tab **Actions** di repo GitHub kamu → jika muncul tombol *"I understand my workflows, go ahead and enable them"*, klik tombol tersebut.
   - *(Penting untuk web dashboard)*: Buka **Settings → Actions → General → Workflow permissions**, pilih **Read and write permissions**, lalu Save.

---

### Tahap C: Buat Token & Pasang Web di Cloudflare Pages
8. **Buat GitHub Personal Access Token (untuk Web Dashboard):**
   - Buka [github.com/settings/tokens](https://github.com/settings/tokens) → **Generate new token (classic)**.
   - Centang **`repo`** dan **`workflow`** → klik **Generate token** → **copy tokennya** (`ghp_...`).
9. **Deploy Web ke Cloudflare Pages:**
   - Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → menu **Workers & Pages → Create → Pages**.
   - Pilih **Connect to Git** (pilih repo GitHub kamu tadi), atur **Build output directory** menjadi `web` (Build command kosongkan saja) → klik **Save and Deploy**.
   - *(Cara lebih cepat: pilih **Upload assets**, beri nama project, lalu drag-and-drop folder `web` dari komputer kamu!)*
10. **Buka Web & Mulai Pakai:**
    - Buka link Cloudflare Pages yang muncul (misal `https://tiktok-sync.pages.dev`).
    - Di bagian **1. Koneksi GitHub**, masukkan `username-github-kamu/nama-repo` dan token `ghp_...` dari Langkah 8 → klik **Simpan & Hubungkan**.
    - Masukkan username TikTok di bagian **2**, dan mesin akan langsung mendownload semua video secara paralel (10 sekaligus) ke Google Drive kamu folder `TikTokSync/` dan terus memantau otomatis setiap 15 menit!
