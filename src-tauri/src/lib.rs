use std::{
    path::PathBuf,
    process::Command,
    sync::atomic::Ordering,
    time::Duration,
};

use serde_json::json;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use windows::Win32::Foundation::POINT;
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager, WebviewWindow,
};
use std::collections::HashSet;
use tauri::Emitter;

// ukuran jendela (logical px)
const CLOSED_SIZE: (f64, f64) = (560.0, 12.0);
const OPEN_SIZE: (f64, f64) = (560.0, 290.0);
const WIDE_SIZE: (f64, f64) = (560.0, 240.0);
// tinggi tambahan di bawah jendela untuk panel transkripsi (0 = tidak ada); lebar & posisi tidak berubah
static EXTRA_H: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static LAST_SIZE: std::sync::Mutex<(f64, f64)> = std::sync::Mutex::new((560.0, 12.0));

static DODGE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static IS_OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ISLAND_W: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(110);
static ISLAND_H: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(12);
static X_OFF: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);   // geser horizontal (px fisik)

#[tauri::command]
async fn ask_gemini(key: String, model: String, prompt: String, system: String, temp: Option<f64>, image: Option<String>) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;
    let mut parts = vec![json!({ "text": prompt })];
    if let Some(data) = image {
        parts.push(json!({ "inlineData": { "mimeType": "image/jpeg", "data": data } }));
    }        
    let body = json!({
        "systemInstruction": { "parts": [{ "text": system }] },
        "contents": [{ "role": "user", "parts": parts }],
        "generationConfig": {
            "temperature": temp.unwrap_or(0.7),
            "maxOutputTokens": 2048,
            "thinkingConfig": { "thinkingLevel": "low" }
        }
    });
    let resp = client
        .post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
        .header("x-goog-api-key", key)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            let mut msg = format!("Gagal menghubungi Gemini: {e}");
            let mut src = std::error::Error::source(&e);
            while let Some(s) = src {
                msg.push_str(&format!(" -> {s}"));
                src = s.source();
            }
            msg
        })?;

    let status = resp.status();
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = v["error"]["message"].as_str().unwrap_or("tidak diketahui");
        return Err(format!("Gemini error {status}: {msg}"));
    }
    let text: String = v["candidates"][0]["content"]["parts"]
        .as_array()
        .map(|p| p.iter().filter_map(|x| x["text"].as_str()).collect())
        .unwrap_or_default();
    if text.trim().is_empty() {
        return Err("Gemini tidak memberi jawaban.".into());
    }
    Ok(text.trim().to_string())
}

/// Jalankan PowerShell tanpa jendela, kembalikan outputnya
fn ps(script: &str) -> String {
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

/// Screenshot layar utama (JPEG, base64)
#[tauri::command]
async fn screenshot() -> Result<String, String> {
    let script = r#"
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Name D -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[W.D]::SetProcessDPIAware() | Out-Null
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($i)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$m = New-Object System.IO.MemoryStream
$i.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
[Convert]::ToBase64String($m.ToArray())
"#;
    let out = tauri::async_runtime::spawn_blocking(move || ps(script))
        .await
        .map_err(|e| e.to_string())?;
    if out.is_empty() { return Err("Screenshot gagal".into()); }
    Ok(out)
}

/// Tanda tangan dari kunci Windows Hello (memunculkan dialog PIN / sidik jari)
#[tauri::command]
async fn hello_key(buat: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        hello_sign(buat).map_err(|e| format!("Windows Hello gagal: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn hello_sign(buat: bool) -> windows::core::Result<String> {
    use windows::core::{Error, HRESULT, HSTRING};
    use windows::Security::Credentials::{
        KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus,
    };
    use windows::Security::Cryptography::{BinaryStringEncoding, CryptographicBuffer};

    let gagal = |s: KeyCredentialStatus| Error::new(HRESULT(0x80004005u32 as i32), format!("status {}", s.0));

    let nama = HSTRING::from("DynamicIslandVault");
    let hasil = if buat {
        KeyCredentialManager::RequestCreateAsync(&nama, KeyCredentialCreationOption::ReplaceExisting)?.get()?
    } else {
        KeyCredentialManager::OpenAsync(&nama)?.get()?
    };
    if hasil.Status()? != KeyCredentialStatus::Success {
        return Err(gagal(hasil.Status()?));
    }

    let data = CryptographicBuffer::ConvertStringToBinary(
        &HSTRING::from("vault-dynamic-island"),
        BinaryStringEncoding::Utf8,
    )?;
    let tanda = hasil.Credential()?.RequestSignAsync(&data)?.get()?;
    if tanda.Status()? != KeyCredentialStatus::Success {
        return Err(gagal(tanda.Status()?));
    }

    Ok(CryptographicBuffer::EncodeToBase64String(&tanda.Result()?)?.to_string())
}
#[tauri::command]
fn sembunyikan(window: WebviewWindow) {
    let _ = window.hide();
}

// urutan: 0 = jawab soal, 1 = anti kursor, 2 = sembunyikan
static KEYS: std::sync::Mutex<Vec<Shortcut>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
fn set_shortcuts(app: tauri::AppHandle, keys: Vec<String>) -> Result<(), String> {
    let mut new: Vec<Shortcut> = Vec::new();
    for k in &keys {
        let s: Shortcut = k.parse().map_err(|_| format!("Tombol tidak dikenal: {k}"))?;
        if new.contains(&s) { return Err(format!("{k} dipakai dua kali")); }
        new.push(s);
    }
    let gs = app.global_shortcut();
    let old = KEYS.lock().unwrap().clone();
    for s in &old { let _ = gs.unregister(*s); }
    for (i, s) in new.iter().enumerate() {
        if gs.register(*s).is_err() {
            // gagal: kembalikan yang lama
            for n in &new[..i] { let _ = gs.unregister(*n); }
            for o in &old { let _ = gs.register(*o); }
            return Err(format!("{} dipakai aplikasi lain", keys[i]));
        }
    }
    *KEYS.lock().unwrap() = new;
    Ok(())
}

#[tauri::command]
fn shortcut_pause(app: tauri::AppHandle, on: bool) {
    let keys = KEYS.lock().unwrap().clone();
    for s in keys {
        let _ = if on { app.global_shortcut().unregister(s) } else { app.global_shortcut().register(s) };
    }
}

/// Spesifikasi laptop (teks siap dibaca AI): sysinfo + WMI lewat PowerShell
#[tauri::command]
async fn sys_info() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        let mut s = sysinfo::System::new_all();
        s.refresh_all();
        let cpu = s.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
        let disks = sysinfo::Disks::new_with_refreshed_list();
        let total: u64 = disks.iter().map(|d| d.total_space()).sum();
        let free: u64 = disks.iter().map(|d| d.available_space()).sum();
        let gb = |b: u64| b as f64 / 1_073_741_824.0;

        let wmi = ps(r#"
$m = Get-CimInstance Win32_ComputerSystem; $b = Get-CimInstance Win32_BaseBoard
$g = (Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join ', '
"Model: $($m.Manufacturer) $($m.Model)`nKartu grafis (GPU): $g`nMotherboard: $($b.Manufacturer) $($b.Product)`nBIOS: $((Get-CimInstance Win32_BIOS).SMBIOSBIOSVersion)"
"#);

        format!(
            "{}\nProsesor (CPU): {} ({} thread)\nRAM: {:.1} GB\nPenyimpanan: {:.0} GB (sisa {:.0} GB)\nSistem operasi: {} {}",
            wmi, cpu, s.cpus().len(), gb(s.total_memory()), gb(total), gb(free),
            sysinfo::System::name().unwrap_or_default(),
            sysinfo::System::os_version().unwrap_or_default()
        )
    })
    .await
    .unwrap_or_default()
}

// ====== LAUNCHER ======
/// Fitur Windows yang DIIZINKAN (id -> perintah). Selain ini ditolak.
fn tool_cmd(k: &str) -> Option<(&'static str, Vec<&'static str>)> {
    Some(match k {
        "taskmgr" => ("taskmgr", vec![]),
        "msinfo32" => ("msinfo32", vec![]),
        "dxdiag" => ("dxdiag", vec![]),
        "control" => ("control", vec![]),
        "devmgmt" => ("mmc", vec!["devmgmt.msc"]),
        "diskmgmt" => ("mmc", vec!["diskmgmt.msc"]),
        "services" => ("mmc", vec!["services.msc"]),
        "eventvwr" => ("mmc", vec!["eventvwr.msc"]),
        "settings" => ("explorer", vec!["ms-settings:"]),
        "about" => ("explorer", vec!["ms-settings:about"]),
        "network" => ("explorer", vec!["ms-settings:network"]),
        "update" => ("explorer", vec!["ms-settings:windowsupdate"]),
        _ => return None,
    })
}

fn db_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.join("launcher.json"))
}

#[tauri::command]
fn db_load(app: tauri::AppHandle) -> Result<String, String> {
    Ok(std::fs::read_to_string(db_path(&app)?).unwrap_or_default())
}

#[tauri::command]
fn db_save(app: tauri::AppHandle, json: String) -> Result<(), String> {
    std::fs::write(db_path(&app)?, json).map_err(|e| e.to_string())
}

/// Pindai aplikasi terpasang (Win32, UWP, PWA di Start Menu) -> JSON [{Name, AppID}]
#[tauri::command]
async fn scan_apps() -> Result<String, String> {
    let out = tauri::async_runtime::spawn_blocking(|| {
        ps("[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress")
    })
    .await
    .map_err(|e| e.to_string())?;
    if out.is_empty() {
        Err("Pemindaian aplikasi gagal.".into())
    } else {
        Ok(out)
    }
}

/// Eksekutor: hanya 3 jenis target (app / web / tool)
#[tauri::command]
fn open_target(kind: String, target: String) -> Result<(), String> {
    let r = match kind.as_str() {
        "wa" => Command::new("explorer.exe").arg("whatsapp://").spawn(),        
        "app" => Command::new("explorer.exe")
            .arg(format!("shell:AppsFolder\\{target}"))
            .spawn(),
        "web" => {
            if !(target.starts_with("https://") || target.starts_with("http://")) {
                return Err("URL harus diawali http:// atau https://".into());
            }
            Command::new("explorer.exe").arg(&target).spawn()
        }
        "tool" => {
            let (exe, args) = tool_cmd(&target).ok_or("Fitur tidak ada di daftar yang diizinkan")?;
            Command::new(exe).args(args).spawn()
        }
        _ => return Err("Jenis target tidak dikenal".into()),
    };
    r.map(|_| ()).map_err(|e| format!("Gagal membuka: {e}"))
}

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOCOPYBITS, SWP_NOZORDER};

static PICKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
fn pick_mode(window: WebviewWindow, on: bool) -> Result<(), String> {
    PICKING.store(on, Ordering::Relaxed);
    let last = LAST_SIZE.lock().map(|l| *l).unwrap_or((560.0, 12.0));
    place_size(&window, last)
}

#[tauri::command]
fn clip_get() -> Option<String> {
    arboard::Clipboard::new().ok()?.get_text().ok()
}

#[tauri::command]
fn clip_set(text: String) -> Result<(), String> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_text(text))
        .map_err(|e| e.to_string())
}

static SYS: std::sync::LazyLock<std::sync::Mutex<sysinfo::System>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(sysinfo::System::new()));

#[tauri::command]
fn sys_stats() -> Result<(f32, u64, u64), String> {
    let mut s = SYS.lock().map_err(|e| e.to_string())?;
    s.refresh_cpu_usage();
    s.refresh_memory();
    Ok((s.global_cpu_usage(), s.used_memory(), s.total_memory()))
}

static NET: std::sync::Mutex<Option<(std::time::Instant, u64, u64)>> = std::sync::Mutex::new(None);

/// (unduh B/s, unggah B/s, daftar drive: (huruf, terpakai, total))
#[tauri::command]
fn sys_extra() -> Result<(f64, f64, Vec<(String, u64, u64)>), String> {
    let nets = sysinfo::Networks::new_with_refreshed_list();
    let (mut rx, mut tx) = (0u64, 0u64);
    for (name, n) in nets.iter() {
        let name = name.to_lowercase();
        if name.starts_with("wi-fi") || name.starts_with("wlan") {
            rx = rx.max(n.total_received());
            tx = tx.max(n.total_transmitted());
        }
    }

    let now = std::time::Instant::now();
    let mut last = NET.lock().map_err(|e| e.to_string())?;
    let (down, up) = match *last {
        Some((t, r, s)) => {
            let dt = now.duration_since(t).as_secs_f64().max(0.1);
            (rx.saturating_sub(r) as f64 / dt, tx.saturating_sub(s) as f64 / dt)
        }
        None => (0.0, 0.0),
    };
    *last = Some((now, rx, tx));

    let disks = sysinfo::Disks::new_with_refreshed_list()
        .iter()
        .map(|d| (
            d.mount_point().to_string_lossy().trim_end_matches('\\').to_string(),
            d.total_space().saturating_sub(d.available_space()),
            d.total_space(),
        ))
        .collect();

    Ok((down, up, disks))
}

#[tauri::command]
async fn cpu_temp() -> Option<f64> {
    let out = tauri::async_runtime::spawn_blocking(|| {
        ps("(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | Measure-Object Temperature -Maximum).Maximum")
    })
    .await
    .ok()?;
    let kelvin: f64 = out.parse().ok()?;
    (kelvin > 273.0).then(|| kelvin - 273.15)
}

#[tauri::command]
async fn note_save_as(name: String, text: String) -> Result<bool, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .add_filter("Teks", &["txt"])
        .set_file_name(format!("{name}.txt"));
    let Some(file) = dialog.save_file().await else { return Ok(false) };
    std::fs::write(file.path(), text).map_err(|e| e.to_string())?;
    Ok(true)
}

fn place_size(win: &WebviewWindow, (w, h): (f64, f64)) -> Result<(), String> {
    if let Ok(mut l) = LAST_SIZE.lock() { *l = (w, h); }
    let h = h + EXTRA_H.load(std::sync::atomic::Ordering::Relaxed) as f64;
    let (w, h) = if PICKING.load(Ordering::Relaxed) { (720.0, 600.0) } else { (w, h) };
    let mon = win
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("Monitor tidak ditemukan")?;
    let scale = mon.scale_factor();   
    let pw = ((w * scale).round() as i32) & !1;
    let ph = (h * scale).round() as i32;
    let x = mon.position().x + (mon.size().width as i32 - pw) / 2 + X_OFF.load(Ordering::Relaxed);
    let y = mon.position().y;

    let hwnd = win.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        SetWindowPos(HWND(hwnd.0 as _), None, x, y, pw, ph, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOCOPYBITS)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn place(win: &WebviewWindow, open: bool, wide: bool) -> Result<(), String> {
    IS_OPEN.store(open, Ordering::Relaxed);
    let size = if !open { CLOSED_SIZE } else if wide { WIDE_SIZE } else { OPEN_SIZE };
    place_size(win, size)
}

/// Ukuran jendela bebas (dipakai pop notifikasi supaya tidak menutupi aplikasi lain)
#[tauri::command]
fn fit_window(window: WebviewWindow, w: f64, h: f64) -> Result<(), String> {
    IS_OPEN.store(true, Ordering::Relaxed);
    place_size(&window, (w, h))
}

/// Tambah tinggi jendela untuk panel transkripsi (h = 0 untuk melepas)
#[tauri::command]
fn set_extra(window: WebviewWindow, h: f64) -> Result<(), String> {
    EXTRA_H.store(h.max(0.0).round() as u32, std::sync::atomic::Ordering::Relaxed);
    let last = LAST_SIZE.lock().map(|l| *l).unwrap_or((560.0, 12.0));
    place_size(&window, last)
}

#[tauri::command]
fn save_media(app: tauri::AppHandle, request: tauri::ipc::Request) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Data tidak valid".into());
    };
    let (dir, ext) = match request.headers().get("kind").and_then(|v| v.to_str().ok()) {
        Some("photo") => (app.path().picture_dir(), "jpg"),
        Some("video") => (app.path().video_dir(), "webm"),
        _ => (app.path().download_dir(), "webm"),
    };
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis();
    let path = dir.map_err(|e| e.to_string())?.join(format!("island_{t}.{ext}"));
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// Ubah ukuran jendela: kecil (island tertutup) / besar (terbuka), selalu di tengah atas layar.
#[tauri::command]
fn set_window(window: WebviewWindow, open: bool, wide: Option<bool>) -> Result<(), String> {
    place(&window, open, wide.unwrap_or(false))?;
    if open {
        let _ = window.set_focus();
    }
    Ok(())
}

// ====== KECILKAN SUARA APLIKASI LAIN SAAT ALARM ======
static DUCKED: std::sync::Mutex<Vec<(u32, f32)>> = std::sync::Mutex::new(Vec::new());

#[cfg(windows)]
fn duck(on: bool) -> windows::core::Result<()> {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::{eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

    let mut saved = DUCKED.lock().unwrap();
    if on && !saved.is_empty() { return Ok(()); }
    let sys = sysinfo::System::new_all();
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let mgr: IAudioSessionManager2 = en.GetDefaultAudioEndpoint(eRender, eMultimedia)?.Activate(CLSCTX_ALL, None)?;
        let list = mgr.GetSessionEnumerator()?;
        for i in 0..list.GetCount()? {
            let ctl: IAudioSessionControl2 = list.GetSession(i)?.cast()?;
            let pid = ctl.GetProcessId().unwrap_or(0);
            let vol: ISimpleAudioVolume = ctl.cast()?;
            if on {
                // lewati WebView2 (tempat alarm kita berbunyi)
                let own = sys.process(sysinfo::Pid::from_u32(pid))
                    .map_or(false, |p| format!("{:?}", p.name()).to_lowercase().contains("msedgewebview2"));
                if own { continue; }
                let v = vol.GetMasterVolume()?;
                saved.push((pid, v));
                vol.SetMasterVolume(v * 0.2, std::ptr::null())?;
            } else if let Some(&(_, v)) = saved.iter().find(|s| s.0 == pid) {
                vol.SetMasterVolume(v, std::ptr::null())?;
            }
        }
    }
    if !on { saved.clear(); }
    Ok(())
}

#[tauri::command]
async fn duck_audio(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    duck(on).map_err(|e| e.to_string())?;
    Ok(())
}

// ====== LISTENER NOTIFIKASI WHATSAPP ======
#[cfg(windows)]
fn toast_texts(n: &windows::UI::Notifications::UserNotification) -> windows::core::Result<Vec<String>> {
    use windows::UI::Notifications::KnownNotificationBindings;
    let b = n.Notification()?.Visual()?.GetBinding(&KnownNotificationBindings::ToastGeneric()?)?;
    let mut v = vec![];
    for t in b.GetTextElements()? {
        v.push(t.Text()?.to_string());
    }
    Ok(v)
}

#[cfg(windows)]
fn start_wa_listener(app: tauri::AppHandle) {
    use windows::UI::Notifications::{
        Management::{UserNotificationListener, UserNotificationListenerAccessStatus},
        NotificationKinds,
    };
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));   // tunggu halaman JS siap menerima event        
        let Ok(l) = UserNotificationListener::Current() else { return };
        let ok = l
            .RequestAccessAsync()
            .and_then(|o| o.get())
            .map(|s| s == UserNotificationListenerAccessStatus::Allowed)
            .unwrap_or(false);
        if !ok {
            let _ = app.emit("wa:error", "Akses notifikasi ditolak");
            return;
        }     
        let mut seen: HashSet<u32> = HashSet::new();
        let mut first = true;
        loop {
            let res = l.GetNotificationsAsync(NotificationKinds::Toast).and_then(|o| o.get());
            if let Ok(list) = res {
                let mut now: HashSet<u32> = HashSet::new();
                for n in list {
                    let name = n
                        .AppInfo()
                        .and_then(|a| a.DisplayInfo())
                        .and_then(|d| d.DisplayName())
                        .map(|s| s.to_string())
                        .unwrap_or_default();                    
                    if !name.to_lowercase().contains("whatsapp") {
                        continue;
                    }
                    let id = n.Id().unwrap_or(0);
                    now.insert(id);
                    if seen.contains(&id) {
                        continue;
                    }
                    let t = toast_texts(&n).unwrap_or_default();
                    if t.is_empty() {
                        continue;
                    }
                    let title = t[0].clone();
                    let body = t[1..].join("\n");
                    let group = body.contains(": "); // tebakan: pesan grup berformat "Pengirim: isi"
                    let _ = app.emit(
                        "wa:notif",
                        json!({ "id": id, "title": title, "body": body, "group": group, "initial": first }),
                    );
                }
                for id in seen.difference(&now) {
                    let _ = app.emit("wa:removed", *id);
                }
                let _ = app.emit("wa:sync", now.iter().copied().collect::<Vec<u32>>());
                seen = now;
                first = false;
            }
            std::thread::sleep(Duration::from_millis(1500));
        }
    });
}

// ====== YOUTUBE (RSS, tanpa API key) ======
mod youtube {
    use serde_json::{json, Value};
    use std::{
        path::PathBuf,
        sync::{
            atomic::{AtomicBool, Ordering},
            Mutex,
        },
        time::Duration,
    };
    use tauri::{AppHandle, Emitter, Manager, State};

    const INTERVAL: Duration = Duration::from_secs(300);
    const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DynamicIsland/1.0";

    #[derive(Default)]
    pub struct Yt {
        io: Mutex<()>,       // mengunci baca-tulis youtube.json
        on: AtomicBool,
    }

    fn path(app: &AppHandle) -> Result<PathBuf, String> {
        let d = app.path().app_config_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
        Ok(d.join("youtube.json"))
    }

    fn load(app: &AppHandle) -> Value {
        let v = path(app)
            .ok()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(Value::Null);
        if v.get("channels").map_or(false, |c| c.is_array()) {
            v
        } else {
            json!({ "enabled": true, "channels": [] })
        }
    }

    fn save(app: &AppHandle, v: &Value) -> Result<(), String> {
        std::fs::write(path(app)?, v.to_string()).map_err(|e| e.to_string())
    }

    async fn get_text(url: &str) -> Result<String, String> {
        let c = reqwest::Client::builder()
            .user_agent(UA)
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())?;
        let r = c
            .get(url)
            .header("Accept-Language", "en-US,en;q=0.9")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("HTTP {}", r.status()));
        }
        r.text().await.map_err(|e| e.to_string())
    }

    fn is_cid(s: &str) -> bool {
        s.len() == 24
            && s.starts_with("UC")
            && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    }

    // cari `key` yang diikuti Channel ID (24 karakter)
    fn find_cid(s: &str, key: &str) -> Option<String> {
        let mut rest = s;
        while let Some(i) = rest.find(key) {
            rest = &rest[i + key.len()..];
            if rest.len() >= 24 && rest.is_char_boundary(24) && is_cid(&rest[..24]) {
                return Some(rest[..24].to_string());
            }
        }
        None
    }

    // terima Channel ID, URL /channel/UC..., atau @handle / URL handle
    async fn resolve(input: &str) -> Result<String, String> {
        let s = input.trim();
        if is_cid(s) {
            return Ok(s.to_string());
        }
        if let Some(id) = find_cid(s, "/channel/") {
            return Ok(id);
        }
        let url = if s.starts_with('@') {
            format!("https://www.youtube.com/{s}")
        } else if s.starts_with("https://") {
            s.to_string()
        } else if s.starts_with("www.youtube.com/") || s.starts_with("youtube.com/") {
            format!("https://{s}")
        } else {
            return Err("Masukkan URL channel, @handle, atau Channel ID".into());
        };
        let ok = ["https://www.youtube.com/", "https://youtube.com/", "https://m.youtube.com/"]
            .iter()
            .any(|p| url.starts_with(p));
        if !ok {
            return Err("URL harus dari youtube.com".into());
        }
        let html = get_text(&url).await?;
        // penanda yang pasti milik halaman ini dulu; "channelId" paling akhir
        // karena juga muncul untuk channel lain (unggulan/rekomendasi)
        find_cid(&html, "\"rssUrl\":\"https://www.youtube.com/feeds/videos.xml?channel_id=")
            .or_else(|| find_cid(&html, "feeds/videos.xml?channel_id="))
            .or_else(|| find_cid(&html, "<link rel=\"canonical\" href=\"https://www.youtube.com/channel/"))
            .or_else(|| find_cid(&html, "itemprop=\"channelId\" content=\""))
            .or_else(|| find_cid(&html, "\"externalId\":\""))
            .or_else(|| find_cid(&html, "\"channelId\":\""))
            .ok_or_else(|| "Channel tidak ditemukan. Coba pakai Channel ID (UC...)".to_string())
    }

    fn unescape(s: &str) -> String {
        s.replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&amp;", "&")
    }

    // -> (nama channel, ID video terbaru -> lama)
    fn parse(xml: &str) -> Option<(String, Vec<String>)> {
        let head = xml.split("<entry>").next()?;
        let a = head.find("<title>")? + 7;
        let b = head[a..].find("</title>")? + a;
        let name = unescape(head[a..b].trim());
        let mut ids = vec![];
        let mut rest = xml;
        while let Some(i) = rest.find("<yt:videoId>") {
            rest = &rest[i + 12..];
            match rest.find("</yt:videoId>") {
                Some(j) => {
                    ids.push(rest[..j].trim().to_string());
                    rest = &rest[j..];
                }
                None => break,
            }
        }
        Some((name, ids))
    }

    async fn fetch(id: &str) -> Result<(String, Vec<String>), String> {
        let xml = get_text(&format!("https://www.youtube.com/feeds/videos.xml?channel_id={id}")).await?;
        parse(&xml).ok_or_else(|| "Format feed tidak dikenal".to_string())
    }

    #[tauri::command]
    pub fn yt_state(app: AppHandle, st: State<'_, Yt>) -> String {
        let _g = st.io.lock();
        load(&app).to_string()
    }

    #[tauri::command]
    pub async fn yt_add(app: AppHandle, st: State<'_, Yt>, input: String) -> Result<String, String> {
        let id = resolve(&input).await?;
        let (name, ids) = fetch(&id).await?;          // video yang sudah ada = "sudah dilihat" (tidak memicu notif)
        let _g = st.io.lock().map_err(|e| e.to_string())?;
        let mut v = load(&app);
        let chans = v["channels"].as_array_mut().ok_or("Data rusak")?;
        if chans.iter().any(|c| c["id"] == id) {
            return Err("Channel sudah ada".into());
        }
        chans.push(json!({ "id": id, "name": name, "seen": ids }));
        save(&app, &v)?;
        Ok(json!({ "id": id, "name": name }).to_string())
    }

    #[tauri::command]
    pub fn yt_remove(app: AppHandle, st: State<'_, Yt>, id: String) -> Result<(), String> {
        let _g = st.io.lock().map_err(|e| e.to_string())?;
        let mut v = load(&app);
        if let Some(a) = v["channels"].as_array_mut() {
            a.retain(|c| c["id"] != id);
        }
        save(&app, &v)
    }

    #[tauri::command]
    pub fn yt_enable(app: AppHandle, st: State<'_, Yt>, on: bool) -> Result<(), String> {
        let _g = st.io.lock().map_err(|e| e.to_string())?;
        let mut v = load(&app);
        v["enabled"] = json!(on);
        st.on.store(on, Ordering::Relaxed);
        save(&app, &v)
    }

    async fn check(app: &AppHandle) {
        let ids: Vec<String> = {
            let st = app.state::<Yt>();
            let _g = st.io.lock();
            let v = load(app);
            let out = v["channels"]
                .as_array()
                .map(|a| a.iter().filter_map(|c| c["id"].as_str().map(String::from)).collect())
                .unwrap_or_default();
            out
        };
        if ids.is_empty() {
            return;                                    // tanpa channel: tidak ada akses jaringan
        }
        let mut got: Vec<(String, String, Vec<String>)> = vec![];
        for id in ids {
            let mut res = fetch(&id).await;
            for secs in [3u64, 10] {
                let retry = matches!(&res, Err(e) if e.starts_with("HTTP 5") || e.starts_with("HTTP 429"));
                if !retry { break; }
                tokio::time::sleep(Duration::from_secs(secs)).await;
                res = fetch(&id).await;
            }
            match res {
                Ok((name, vids)) => got.push((id, name, vids)),
                Err(e) => eprintln!("youtube {id}: {e}"),
            }
            tokio::time::sleep(Duration::from_millis(1500)).await;   // sebelumnya 400
        }
        let mut fresh: Vec<Value> = vec![];
        {
            let st = app.state::<Yt>();
            let Ok(_g) = st.io.lock() else { return };
            let mut v = load(app);                     // baca ulang: channel mungkin baru dihapus/ditambah
            if let Some(chans) = v["channels"].as_array_mut() {
                for (id, name, vids) in &got {
                    let Some(c) = chans.iter_mut().find(|c| c["id"] == *id) else { continue };
                    let old: Vec<String> = c["seen"]
                        .as_array()
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    if vids.iter().any(|x| !old.contains(x)) {
                        fresh.push(json!({ "id": id, "name": name }));
                    }
                    let mut seen = vids.clone();
                    seen.extend(old.into_iter().filter(|x| !vids.contains(x)));
                    seen.truncate(50);
                    c["seen"] = json!(seen);
                    c["name"] = json!(name);
                }
            }
            let _ = save(app, &v);
        }
        if !fresh.is_empty() {
            // beberapa channel dalam satu pemeriksaan -> satu event
            let _ = app.emit("yt:upload", json!({ "channels": fresh }));
        }
    }

    pub fn start(app: AppHandle) {
        let on = load(&app)["enabled"].as_bool().unwrap_or(true);
        app.state::<Yt>().on.store(on, Ordering::Relaxed);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(5)).await;      // tunggu JS siap menerima event
            loop {
                if app.state::<Yt>().on.load(Ordering::Relaxed) {
                    check(&app).await;
                }
                tokio::time::sleep(INTERVAL).await;
            }
        });
    }
}

// ====== GMAIL (OAuth desktop, baca-saja, metadata saja) ======
mod gmail {
    use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};
    use std::{
        path::PathBuf,
        process::Command,
        sync::{
            atomic::{AtomicBool, Ordering},
            Mutex,
        },
        time::{Duration, SystemTime, UNIX_EPOCH},
    };
    use tauri::{AppHandle, Emitter, Manager, State};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    const SCOPE: &str = "https://www.googleapis.com/auth/gmail.readonly";
    const INTERVAL: Duration = Duration::from_secs(120);
    const TTL_MS: i64 = 10 * 60 * 1000;
    const SERVICE: &str = "DynamicIslandAI";
    const ACCOUNT: &str = "gmail-refresh-token";

    #[derive(Default)]
    pub struct Gm {
        io: Mutex<()>,               // mengunci gmail.json
        on: AtomicBool,
        connecting: AtomicBool,
        tok: Mutex<(String, i64)>,   // access token + waktu kedaluwarsa (ms), hanya di memori
    }

    fn now_ms() -> i64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
    }

    fn dir(app: &AppHandle) -> Result<PathBuf, String> {
        let d = app.path().app_config_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
        Ok(d)
    }

    fn load(app: &AppHandle) -> Value {
        dir(app)
            .ok()
            .and_then(|d| std::fs::read_to_string(d.join("gmail.json")).ok())
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .filter(|v| v.is_object())
            .unwrap_or_else(|| json!({ "enabled": true, "email": "", "since": 0, "seen": [] }))
    }

    fn save(app: &AppHandle, v: &Value) -> Result<(), String> {
        std::fs::write(dir(app)?.join("gmail.json"), v.to_string()).map_err(|e| e.to_string())
    }

    // client id & secret dibaca dari file lokal, tidak pernah lewat JavaScript
    fn client(app: &AppHandle) -> Result<(String, String), String> {
        let mut s = crate::secret_get("gmail-client".into())?;
        if s.is_empty() {   // file lama masih bisa dipakai
            s = std::fs::read_to_string(dir(app)?.join("gmail_client.json"))
                .map_err(|_| "Client Gmail belum diisi".to_string())?;
        }
        let v: Value = serde_json::from_str(&s).map_err(|e| e.to_string())?;
        let c = if v["installed"].is_object() { &v["installed"] } else { &v["web"] };
        let id = c["client_id"].as_str().ok_or("client_id tidak ada")?;
        let sec = c["client_secret"].as_str().ok_or("client_secret tidak ada")?;
        Ok((id.to_string(), sec.to_string()))
    }

    // refresh token disimpan di Windows Credential Manager
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
    }
    fn get_rt() -> Option<String> {
        entry().ok()?.get_password().ok()
    }
    fn set_rt(t: &str) -> Result<(), String> {
        entry()?.set_password(t).map_err(|e| e.to_string())
    }
    fn del_rt() {
        if let Ok(e) = entry() {
            let _ = e.delete_credential();
        }
    }

    fn http() -> Result<reqwest::Client, String> {
        reqwest::Client::builder().timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())
    }

    async fn token_req(params: &[(&str, &str)]) -> Result<Value, String> {
        let r = http()?
            .post("https://oauth2.googleapis.com/token")
            .form(params)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let v: Value = r.json().await.map_err(|e| e.to_string())?;
        if let Some(e) = v["error"].as_str() {
            return Err(e.to_string());
        }
        Ok(v)
    }

    async fn access(app: &AppHandle) -> Result<String, String> {
        {
            let st = app.state::<Gm>();
            let t = st.tok.lock().map_err(|e| e.to_string())?;
            if !t.0.is_empty() && t.1 > now_ms() + 60_000 {
                return Ok(t.0.clone());
            }
        }
        let rt = get_rt().ok_or_else(|| "NOAUTH".to_string())?;
        let (cid, sec) = client(app)?;
        let v = token_req(&[
            ("client_id", cid.as_str()),
            ("client_secret", sec.as_str()),
            ("refresh_token", rt.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .await?;
        let at = v["access_token"].as_str().ok_or("Token kosong")?.to_string();
        let ex = v["expires_in"].as_i64().unwrap_or(3600);
        let st = app.state::<Gm>();
        if let Ok(mut t) = st.tok.lock() {
            *t = (at.clone(), now_ms() + ex * 1000);
        }
        Ok(at)
    }

    async fn api(app: &AppHandle, url: &str) -> Result<Value, String> {
        let at = access(app).await?;
        let r = http()?.get(url).bearer_auth(at).send().await.map_err(|e| e.to_string())?;
        let status = r.status();
        let v: Value = r.json().await.map_err(|e| e.to_string())?;
        if !status.is_success() {
            if status.as_u16() == 401 {
                let st = app.state::<Gm>();
                if let Ok(mut t) = st.tok.lock() {
                    *t = (String::new(), 0);       // paksa refresh di putaran berikutnya
                };
            }
            return Err(format!("HTTP {}: {}", status.as_u16(), v["error"]["message"].as_str().unwrap_or("")));
        }
        Ok(v)
    }

    // ---------- login (OAuth loopback + PKCE) ----------
    async fn connect(app: &AppHandle) -> Result<String, String> {
        let (cid, sec) = client(app)?;
        let mut rnd = [0u8; 48];
        getrandom::getrandom(&mut rnd).map_err(|e| e.to_string())?;
        let verifier = URL_SAFE_NO_PAD.encode(&rnd[..32]);
        let state = URL_SAFE_NO_PAD.encode(&rnd[32..]);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));

        let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect = format!("http://127.0.0.1:{port}");
        let url = reqwest::Url::parse_with_params(
            "https://accounts.google.com/o/oauth2/v2/auth",
            &[
                ("client_id", cid.as_str()),
                ("redirect_uri", redirect.as_str()),
                ("response_type", "code"),
                ("scope", SCOPE),
                ("code_challenge", challenge.as_str()),
                ("code_challenge_method", "S256"),
                ("state", state.as_str()),
                ("access_type", "offline"),
                ("prompt", "consent"),
            ],
        )
        .map_err(|e| e.to_string())?;
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url.as_str()])
            .spawn()
            .map_err(|e| format!("Gagal membuka browser: {e}"))?;
            
        let code = tokio::time::timeout(Duration::from_secs(180), async {
            loop {
                let (mut s, _) = listener.accept().await.map_err(|e| e.to_string())?;
                let mut buf = vec![0u8; 4096];
                let n = s.read(&mut buf).await.map_err(|e| e.to_string())?;
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = req.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("").to_string();
                let Ok(u) = reqwest::Url::parse(&format!("http://127.0.0.1{path}")) else { continue };
                let (mut code, mut st, mut err) = (None, None, None);
                for (k, v) in u.query_pairs() {
                    match k.as_ref() {
                        "code" => code = Some(v.to_string()),
                        "state" => st = Some(v.to_string()),
                        "error" => err = Some(v.to_string()),
                        _ => {}
                    }
                }
                if code.is_none() && err.is_none() {       // mis. permintaan favicon: abaikan
                    let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    continue;
                }
                let ok = err.is_none() && st.as_deref() == Some(state.as_str());
                let msg = if ok {
                    "Berhasil. Kembali ke Dynamic Island, jendela ini boleh ditutup."
                } else {
                    "Gagal. Kembali ke Dynamic Island dan coba lagi."
                };
                let html = format!("<!doctype html><meta charset=utf-8><title>Dynamic Island</title><body style='font-family:sans-serif;padding:2em'>{msg}");
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = s.write_all(resp.as_bytes()).await;
                let _ = s.shutdown().await;
                if let Some(e) = err {
                    return Err(format!("Ditolak: {e}"));
                }
                if !ok {
                    return Err("State tidak cocok".to_string());
                }
                return Ok::<String, String>(code.unwrap_or_default());
            }
        })
        .await
        .map_err(|_| "Waktu login habis".to_string())??;

        let v = token_req(&[
            ("code", code.as_str()),
            ("client_id", cid.as_str()),
            ("client_secret", sec.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier.as_str()),
        ])
        .await?;
        let rt = v["refresh_token"]
            .as_str()
            .ok_or("Google tidak memberi refresh token. Cabut akses aplikasi di akun Google, lalu coba lagi.")?;
        set_rt(rt)?;
        let at = v["access_token"].as_str().ok_or("Token kosong")?.to_string();
        {
            let st = app.state::<Gm>();
            if let Ok(mut t) = st.tok.lock() {
                *t = (at, now_ms() + v["expires_in"].as_i64().unwrap_or(3600) * 1000);
            };
        }
        let p = api(app, "https://gmail.googleapis.com/gmail/v1/users/me/profile").await?;
        let email = p["emailAddress"].as_str().unwrap_or("").to_string();
        {
            let st = app.state::<Gm>();
            let _g = st.io.lock().map_err(|e| e.to_string())?;
            let mut j = load(app);
            j["email"] = json!(email);
            j["since"] = json!(now_ms());      // email lama sebelum login tidak ikut dimasukkan
            j["seen"] = json!([]);
            save(app, &j)?;
        }
        Ok(email)
    }

    // ---------- pembersih header email ----------
    fn decode_word(cs: &str, enc: &str, text: &str) -> Option<String> {
        let bytes: Vec<u8> = match enc {
            "B" | "b" => STANDARD.decode(text).ok()?,
            "Q" | "q" => {
                let b = text.as_bytes();
                let mut v = Vec::new();
                let mut i = 0;
                while i < b.len() {
                    match b[i] {
                        b'_' => { v.push(b' '); i += 1; }
                        b'=' => {
                            let h = text.get(i + 1..i + 3)?;
                            v.push(u8::from_str_radix(h, 16).ok()?);
                            i += 3;
                        }
                        c => { v.push(c); i += 1; }
                    }
                }
                v
            }
            _ => return None,
        };
        if cs.eq_ignore_ascii_case("iso-8859-1") || cs.eq_ignore_ascii_case("windows-1252") {
            Some(bytes.iter().map(|&c| c as char).collect())
        } else {
            Some(String::from_utf8_lossy(&bytes).to_string())
        }
    }

    // "=?UTF-8?B?...?=" -> teks asli
    fn mime_words(s: &str) -> String {
        let mut out = String::new();
        let mut rest = s;
        let mut prev_enc = false;
        while let Some(i) = rest.find("=?") {
            let pre = &rest[..i];
            let tail = &rest[i + 2..];
            let parts: Vec<&str> = tail.splitn(4, '?').collect();
            let decoded = if parts.len() == 4 && parts[3].starts_with('=') {
                decode_word(parts[0], parts[1], parts[2])
            } else {
                None
            };
            match decoded {
                Some(d) => {
                    if !(prev_enc && pre.trim().is_empty()) {
                        out.push_str(pre);
                    }
                    out.push_str(&d);
                    let t3: &str = parts[3];
                    rest = &t3[1..];
                    prev_enc = true;
                }
                None => {
                    out.push_str(pre);
                    out.push_str("=?");
                    rest = tail;
                    prev_enc = false;
                }
            }
        }
        out.push_str(rest);
        out
    }

    fn from_name(raw: &str) -> String {
        let s = mime_words(raw);
        let s = s.trim();
        if let Some(i) = s.find('<') {
            let n = s[..i].trim().trim_matches('"').trim();
            if !n.is_empty() {
                return n.to_string();
            }
            return s[i + 1..].trim_end_matches('>').trim().to_string();
        }
        s.to_string()
    }

    // ---------- pemeriksaan email baru ----------
    async fn check(app: &AppHandle) -> Result<(), String> {
        let j = {
            let st = app.state::<Gm>();
            let _g = st.io.lock();
            load(app)
        };
        if j["email"].as_str().unwrap_or("").is_empty() {
            return Ok(());                                  // belum terhubung: tidak ada akses jaringan
        }
        let since = j["since"].as_i64().unwrap_or(0);
        let seen: Vec<String> = j["seen"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let t0 = now_ms();
        let after = (since.max(t0 - TTL_MS) / 1000 - 60).max(0);

        let list = api(
            app,
            &format!("https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=15&q=after:{after}"),
        )
        .await?;

        let mut seen2 = seen.clone();
        let mut fresh: Vec<Value> = vec![];
        if let Some(a) = list["messages"].as_array() {
            for m in a {
                let Some(id) = m["id"].as_str() else { continue };
                if seen.iter().any(|s| s == id) {
                    continue;                               // ID sama tidak diproses dua kali
                }
                // hanya header From & Subject; isi email tidak diambil
                let msg = api(
                    app,
                    &format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject"),
                )
                .await?;
                seen2.insert(0, id.to_string());
                let at = msg["internalDate"].as_str().and_then(|s| s.parse::<i64>().ok()).unwrap_or(t0);
                if at < t0 - TTL_MS {
                    continue;                               // sudah lewat masa tampil 10 menit
                }
                let hdr = |name: &str| -> String {
                    msg["payload"]["headers"]
                        .as_array()
                        .and_then(|h| h.iter().find(|x| x["name"].as_str().map_or(false, |n| n.eq_ignore_ascii_case(name))))
                        .and_then(|x| x["value"].as_str())
                        .unwrap_or("")
                        .to_string()
                };
                let subject = mime_words(&hdr("Subject")).trim().to_string();
                fresh.push(json!({
                    "id": id,
                    "threadId": msg["threadId"],
                    "from": from_name(&hdr("From")),
                    "subject": if subject.is_empty() { "(tanpa subjek)".to_string() } else { subject },
                    "at": at,
                }));
            }
        }

        if seen2.len() != seen.len() {
            seen2.truncate(200);
            let st = app.state::<Gm>();
            if let Ok(_g) = st.io.lock() {
                let mut j = load(app);
                j["since"] = json!(t0);
                j["seen"] = json!(seen2);
                let _ = save(app, &j);
            };
        }
        if !fresh.is_empty() {
            let _ = app.emit("gmail:new", json!({ "items": fresh }));
        }
        Ok(())
    }

    fn expire(app: &AppHandle) {
        del_rt();
        let st = app.state::<Gm>();
        if let Ok(mut t) = st.tok.lock() {
            *t = (String::new(), 0);
        }
        if let Ok(_g) = st.io.lock() {
            let mut j = load(app);
            j["email"] = json!("");
            let _ = save(app, &j);
        }
        let _ = app.emit("gmail:auth", json!({ "state": "expired" }));
    }

    pub fn start(app: AppHandle) {
        let on = load(&app)["enabled"].as_bool().unwrap_or(true);
        app.state::<Gm>().on.store(on, Ordering::Relaxed);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(7)).await;      // tunggu JS siap
            loop {
                let (on, busy) = {
                    let st = app.state::<Gm>();
                    (st.on.load(Ordering::Relaxed), st.connecting.load(Ordering::Relaxed))
                };
                if on && !busy {
                    match check(&app).await {
                        Ok(()) => {}
                        Err(e) if e == "NOAUTH" || e == "invalid_grant" => expire(&app),   // sesi Google habis
                        Err(e) => eprintln!("gmail: {e}"),                                  // offline dll: coba lagi nanti
                    }
                }
                tokio::time::sleep(INTERVAL).await;
            }
        });
    }

    // ---------- command untuk JS ----------
    #[tauri::command]
    pub fn gmail_status(app: AppHandle, st: State<'_, Gm>) -> String {
        let _g = st.io.lock();
        let j = load(&app);
        json!({
            "configured": client(&app).is_ok(),
            "connected": !j["email"].as_str().unwrap_or("").is_empty(),
            "email": j["email"],
            "enabled": j["enabled"].as_bool().unwrap_or(true),
        })
        .to_string()
    }

    #[tauri::command]
    pub fn gmail_set_client(app: AppHandle, id: String, secret: String) -> Result<(), String> {
        let (id, secret) = (id.trim(), secret.trim());
        if id.is_empty() || secret.is_empty() {
            return Err("Client ID dan Secret wajib diisi".into());
        }
        let v = json!({ "installed": { "client_id": id, "client_secret": secret } });
        crate::secret_set("gmail-client".into(), v.to_string())?;
        let _ = std::fs::remove_file(dir(&app)?.join("gmail_client.json"));
        Ok(())
    }

    #[tauri::command]
    pub async fn gmail_connect(app: AppHandle, st: State<'_, Gm>) -> Result<String, String> {
        if st.connecting.swap(true, Ordering::SeqCst) {
            return Err("Proses login sedang berjalan".into());
        }
        let r = connect(&app).await;
        st.connecting.store(false, Ordering::SeqCst);
        r
    }

    #[tauri::command]
    pub fn gmail_disconnect(app: AppHandle, st: State<'_, Gm>) -> Result<(), String> {
        del_rt();
        if let Ok(mut t) = st.tok.lock() {
            *t = (String::new(), 0);
        }
        let _g = st.io.lock().map_err(|e| e.to_string())?;
        let mut j = load(&app);
        j["email"] = json!("");
        j["seen"] = json!([]);
        save(&app, &j)
    }

    #[tauri::command]
    pub fn gmail_enable(app: AppHandle, st: State<'_, Gm>, on: bool) -> Result<(), String> {
        let _g = st.io.lock().map_err(|e| e.to_string())?;
        let mut j = load(&app);
        j["enabled"] = json!(on);
        st.on.store(on, Ordering::Relaxed);
        save(&app, &j)
    }
}

// ====== MEDIA (Spotify/YouTube/pemutar lain via Windows SMTC) + LIRIK (LRCLIB) ======
mod media {
    use serde_json::{json, Value};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tauri::{AppHandle, Emitter};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    fn manager() -> Option<Manager> {
        Manager::RequestAsync().ok()?.get().ok()
    }

    fn current(m: &Manager) -> Option<Session> {
        m.GetCurrentSession().ok()
    }

    fn snapshot(s: &Session) -> Value {
        let (title, artist, album) = match s.TryGetMediaPropertiesAsync().and_then(|o| o.get()) {
            Ok(p) => (
                p.Title().map(|x| x.to_string()).unwrap_or_default(),
                p.Artist().map(|x| x.to_string()).unwrap_or_default(),
                p.AlbumTitle().map(|x| x.to_string()).unwrap_or_default(),
            ),
            Err(_) => Default::default(),
        };
        let (mut playing, mut can_prev, mut can_next) = (false, false, false);
        if let Ok(i) = s.GetPlaybackInfo() {
            playing = i.PlaybackStatus().map(|x| x == Status::Playing).unwrap_or(false);
            if let Ok(c) = i.Controls() {
                can_prev = c.IsPreviousEnabled().unwrap_or(false);
                can_next = c.IsNextEnabled().unwrap_or(false);
            }
        }
        let (mut pos, mut dur) = (0i64, 0i64);
        if let Ok(t) = s.GetTimelineProperties() {
            let start = t.StartTime().map(|d| d.Duration).unwrap_or(0);
            let end = t.EndTime().map(|d| d.Duration).unwrap_or(0);
            let p = t.Position().map(|d| d.Duration).unwrap_or(0);
            let upd = t.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
            dur = ((end - start) / 10_000).max(0);              // 100ns -> ms
            let mut cur = p - start;
            if playing && upd > 0 {                              // posisi dilaporkan saat "upd": majukan sampai sekarang
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| (d.as_nanos() / 100) as i64)
                    .unwrap_or(0)
                    + 116_444_736_000_000_000;                   // 1601 -> 1970
                let el = now - upd;
                if el > 0 && el < 6 * 3600 * 10_000_000 {
                    cur += el;
                }
            }
            pos = (cur / 10_000).max(0);
            if dur > 0 {
                pos = pos.min(dur);
            }
        }
        json!({
            "has": !title.is_empty(),
            "title": title, "artist": artist, "album": album,
            "playing": playing, "can_prev": can_prev, "can_next": can_next,
            "pos": pos, "dur": dur,
            "app": s.SourceAppUserModelId().map(|x| x.to_string()).unwrap_or_default(),
        })
    }

    pub fn start(app: AppHandle) {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            let mut mgr = manager();
            loop {
                if mgr.is_none() {
                    mgr = manager();
                }
                let v = match mgr.as_ref().and_then(|m| current(m)) {
                    Some(s) => snapshot(&s),
                    None => json!({ "has": false }),
                };
                let _ = app.emit("media:state", v);
                std::thread::sleep(Duration::from_millis(600));
            }
        });
    }

    /// action: toggle | play | pause | next | prev | seek (ms = posisi tujuan dalam milidetik)
    #[tauri::command]
    pub async fn media_cmd(action: String, ms: Option<i64>) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || {
            let m = manager().ok_or("Pemutar media tidak tersedia")?;
            let s = current(&m).ok_or("Tidak ada pemutar aktif")?;
            let op = match action.as_str() {
                "toggle" => s.TryTogglePlayPauseAsync(),
                "play" => s.TryPlayAsync(),
                "pause" => s.TryPauseAsync(),
                "next" => s.TrySkipNextAsync(),
                "prev" => s.TrySkipPreviousAsync(),
                "seek" => s.TryChangePlaybackPositionAsync(ms.unwrap_or(0) * 10_000),
                _ => return Err("Perintah tidak dikenal".to_string()),
            }
            .map_err(|e| e.to_string())?;
            op.get().map(|_| ()).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    // ---------- LIRIK (LRCLIB) ----------
    fn clean(t: &str) -> String {                                // buang (...) dan [...] mis. "(Official Video)"
        let mut out = String::new();
        let mut depth = 0i32;
        for c in t.chars() {
            match c {
                '(' | '[' => depth += 1,
                ')' | ']' => depth = (depth - 1).max(0),
                _ if depth == 0 => out.push(c),
                _ => {}
            }
        }
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    async fn fetch(c: &reqwest::Client, path: &str, q: &[(&str, String)]) -> Option<Value> {
        let r = c.get(format!("https://lrclib.net/api/{}", path)).query(q).send().await.ok()?;
        if !r.status().is_success() {
            return None;
        }
        r.json::<Value>().await.ok()
    }

    fn best(arr: &Value, dur: f64) -> Option<Value> {
        let mut best: Option<(f64, &Value)> = None;
        for it in arr.as_array()? {
            let synced = it["syncedLyrics"].as_str().map_or(false, |s| !s.trim().is_empty());
            let plain = it["plainLyrics"].as_str().map_or(false, |s| !s.trim().is_empty());
            if (!synced && !plain) || it["instrumental"].as_bool() == Some(true) {
                continue;
            }
            let d = it["duration"].as_f64().unwrap_or(0.0);
            let known = dur > 0.0 && d > 0.0;
            if known && (d - dur).abs() > 6.0 {
                continue;                                        // durasi beda jauh = lagu lain
            }
            let mut score = if known { (d - dur).abs() } else { 3.0 };
            if !synced {
                score += 2.5;                                    // utamakan lirik bertimestamp
            }
            if best.map_or(true, |(b, _)| score < b) {
                best = Some((score, it));
            }
        }
        best.map(|(_, v)| v.clone())
    }

    /// Mengembalikan JSON {"synced": "...", "plain": "..."} atau string kosong jika tidak ada di LRCLIB
    #[tauri::command]
    pub async fn lyrics_get(title: String, artist: String, album: String, duration: f64) -> Result<String, String> {
        let c = reqwest::Client::builder()
            .user_agent("DynamicIslandAI/0.1 (personal project)")
            .timeout(Duration::from_secs(8))
            .build()
            .map_err(|e| e.to_string())?;

        let ct = clean(&title);
        let ca = clean(&artist.replace(" - Topic", ""));
        let mut cands = vec![(ct.clone(), ca.clone())];
        if let Some((l, r)) = ct.split_once(" - ") {             // judul YouTube: "Artis - Lagu"
            cands.push((r.trim().to_string(), l.trim().to_string()));
        }

        for (t, a) in cands {
            if t.is_empty() {
                continue;
            }
            let mut found: Option<Value> = None;

            if !album.is_empty() && duration > 0.0 {             // pencocokan tepat
                if let Some(v) = fetch(&c, "get", &[
                    ("track_name", t.clone()),
                    ("artist_name", a.clone()),
                    ("album_name", album.clone()),
                    ("duration", (duration.round() as i64).to_string()),
                ]).await {
                    found = best(&json!([v]), duration);
                }
            }
            if found.is_none() {
                if let Some(v) = fetch(&c, "search", &[("track_name", t.clone()), ("artist_name", a.clone())]).await {
                    found = best(&v, duration);
                }
            }
            if found.is_none() {
                if let Some(v) = fetch(&c, "search", &[("q", format!("{} {}", a, t).trim().to_string())]).await {
                    found = best(&v, duration);
                }
            }
            if let Some(r) = found {
                return Ok(json!({
                    "synced": r["syncedLyrics"].as_str().unwrap_or(""),
                    "plain": r["plainLyrics"].as_str().unwrap_or(""),
                }).to_string());
            }
        }
        Ok(String::new())
    }
}

#[tauri::command]
fn island_box(w: f64, h: f64) {
    ISLAND_W.store(w.max(0.0).round() as u32, Ordering::Relaxed);
    ISLAND_H.store(h.max(0.0).round() as u32, Ordering::Relaxed);
}

fn start_dodge(win: WebviewWindow) {
    std::thread::spawn(move || {
        let mut cur = 0.0f64;
        loop {
            std::thread::sleep(Duration::from_millis(16));
            let mut target = 0.0f64;
            if DODGE.load(Ordering::Relaxed) && !IS_OPEN.load(Ordering::Relaxed) {
                if let Ok(Some(mon)) = win.primary_monitor() {
                    let sc = mon.scale_factor();
                    let mut p = POINT::default();
                    if unsafe { GetCursorPos(&mut p) }.is_ok() {
                        let (mx, my) = (mon.position().x as f64, mon.position().y as f64);
                        let mw = mon.size().width as f64;
                        let half = ISLAND_W.load(Ordering::Relaxed) as f64 * sc / 2.0 + 16.0 * sc;
                        let margin = 28.0 * sc;
                        let h = LAST_SIZE.lock().map(|l| l.1).unwrap_or(12.0)
                            + EXTRA_H.load(Ordering::Relaxed) as f64;
                        let home = mx + mw / 2.0;
                        let (cx, cy) = (p.x as f64, p.y as f64);
                        if cy < my + h * sc + margin && (cx - home).abs() < half + margin {
                            let want = if cx >= home { cx - margin - half } else { cx + margin + half };
                            let lim = mw / 2.0 - half - 8.0 * sc;          // batas aman tepi layar
                            target = (want - home).clamp(-lim, lim);
                        }
                    }
                }
            }
            if PICKING.load(Ordering::Relaxed) { target = 0.0; }               
            cur += (target - cur) * 0.25;
            if (target - cur).abs() < 0.5 { cur = target; }
            let n = cur.round() as i32;
            if n != X_OFF.load(Ordering::Relaxed) {
                X_OFF.store(n, Ordering::Relaxed);
                let last = LAST_SIZE.lock().map(|l| *l).unwrap_or((560.0, 12.0));
                let _ = place_size(&win, last);
            }
        }
    });
}

fn start_hittest(win: WebviewWindow) {
    std::thread::spawn(move || {
        let mut pass = false;                       // true = klik diteruskan ke aplikasi di bawah
        loop {
            std::thread::sleep(Duration::from_millis(16));
            let mut p = POINT::default();
            if unsafe { GetCursorPos(&mut p) }.is_err() { continue; }
            let (Ok(pos), Ok(size), Ok(sc)) = (win.outer_position(), win.outer_size(), win.scale_factor()) else { continue };
            let half = ISLAND_W.load(Ordering::Relaxed) as f64 * sc / 2.0 + 24.0 * sc;   // + cekungan kiri/kanan
            let h = ISLAND_H.load(Ordering::Relaxed) as f64 * sc + 6.0 * sc;
            let cx = pos.x as f64 + size.width as f64 / 2.0;
            let (x, y) = (p.x as f64, p.y as f64);
            let inside = PICKING.load(Ordering::Relaxed)
                || ((x - cx).abs() <= half && y >= pos.y as f64 - 2.0 && y <= pos.y as f64 + h);
            if inside == pass {                     // kondisi tidak sesuai: perbarui
                pass = !inside;
                let _ = win.set_ignore_cursor_events(pass);
            }
        }
    });
}

#[tauri::command]
async fn bmkg_get(url: String) -> Result<String, String> {
    let ok = [
        "https://api.bmkg.go.id/",
        "https://data.bmkg.go.id/",
        "https://www.bmkg.go.id/",
        "https://nominatim.openstreetmap.org/",
        "https://raw.githubusercontent.com/kodewilayah/",
        "https://www.antaranews.com/rss/",        
    ]
    .iter()
    .any(|p| url.starts_with(p));
    if !ok { return Err("URL tidak diizinkan".into()); }
    let c = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("DynamicIsland/1.0")
        .build()
        .map_err(|e| e.to_string())?;
    let r = c.get(&url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("BMKG HTTP {}", r.status())); }
    r.text().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn tavily_search(key: String, query: String, topic: String) -> Result<String, String> {
    let resp = reqwest::Client::builder()
        .no_proxy()
        .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
        .timeout(Duration::from_secs(20))
        .build().map_err(|e| e.to_string())?
        .post("https://api.tavily.com/search")
        .bearer_auth(key)
        .json(&if topic == "news" {
            json!({ "query": query, "topic": topic, "search_depth": "basic", "max_results": 6, "time_range": "month",
                "include_domains": ["antaranews.com", "kompas.com", "detik.com", "tempo.co", "cnnindonesia.com"] })
        } else {
            json!({ "query": query, "topic": topic, "search_depth": "basic", "max_results": 5 })
        })
        .send().await
        .map_err(|e| format!("Gagal menghubungi Tavily: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("Tavily error {}", status.as_u16()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

fn brankas(name: &str) -> Result<keyring::Entry, String> {
    if !["gemini", "tavily", "password", "gmail-client"].contains(&name) {
        return Err("Nama rahasia tidak dikenal".into());
    }
    keyring::Entry::new("ARN Dynamic Island", name).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_get(name: String) -> Result<String, String> {
    match brankas(&name)?.get_password() {
        Ok(v) => Ok(v),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_set(name: String, value: String) -> Result<(), String> {
    let e = brankas(&name)?;
    if value.is_empty() {
        let _ = e.delete_credential();
        return Ok(());
    }
    e.set_password(&value).map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))   
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())         
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed { return; }
                    let keys = KEYS.lock().unwrap().clone();
                    let Some(i) = keys.iter().position(|s| s == shortcut) else { return };
                    let Some(win) = app.get_webview_window("main") else { return };
                    match i {
                        0 => {
                            let tersembunyi = !win.is_visible().unwrap_or(true);
                            let _ = win.show();
                            let _ = app.emit("soal:shot", tersembunyi);
                        }
                        1 => {
                            let on = !DODGE.fetch_xor(true, Ordering::Relaxed);
                            let _ = app.emit("dodge:state", on);
                        }
                        _ => {
                            if win.is_visible().unwrap_or(true) { let _ = win.hide(); }
                            else { let _ = win.show(); let _ = app.emit("island:tampil", ()); }
                        }
                    }
                })
                .build(),
        )    
        .manage(youtube::Yt::default())
        .manage(gmail::Gm::default())
        .invoke_handler(tauri::generate_handler![
            ask_gemini, set_window, fit_window, set_extra, island_box, sys_info, scan_apps, open_target, db_load, db_save, tavily_search,
            youtube::yt_state, youtube::yt_add, youtube::yt_remove, youtube::yt_enable,
            gmail::gmail_status, gmail::gmail_connect, gmail::gmail_disconnect, gmail::gmail_enable, gmail::gmail_set_client,
            media::media_cmd, media::lyrics_get, bmkg_get, duck_audio, screenshot, set_shortcuts, shortcut_pause, save_media, pick_mode, clip_get, clip_set, sys_stats, note_save_as,
            sembunyikan, sys_extra, cpu_temp, hello_key, secret_get, secret_set
        ])
        .setup(|app| {
            let win = app.get_webview_window("main").ok_or("Jendela utama tidak ada")?;
            place(&win, false, false)?;
            start_dodge(win.clone());    
            start_hittest(win.clone());                
            #[cfg(windows)]
            start_wa_listener(app.handle().clone());
            media::start(app.handle().clone());
            youtube::start(app.handle().clone());                                  
            gmail::start(app.handle().clone());

            // Tray icon: satu-satunya cara keluar dari aplikasi (jendela tanpa taskbar)
            let quit = MenuItem::with_id(app, "quit", "Keluar", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit])?;
            let icon = app.default_window_icon().cloned().ok_or("Icon tidak ada")?;
            TrayIconBuilder::new()
                .icon(icon)
                .tooltip("Dynamic Island AI")
                .menu(&menu)
                .on_menu_event(|app, event| {
                    if event.id.as_ref() == "quit" {
                        app.exit(0);
                    }
                })
                .build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("gagal membangun aplikasi Tauri")
        .run(|_, _| {});
}